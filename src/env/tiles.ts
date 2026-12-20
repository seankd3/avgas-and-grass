import { worldOrder } from './drawOrder'
import * as T from 'three'
import { lowStage } from '../wilderness/seasons'
import { altitude, approach, watersheds } from '../land'
import { worldWorker } from '../worldsim'
import { reflectLayer } from '../render/reflection'
import { rootSize as root } from './alpine/horizon'
import { needsTransition, transition, transitionWeight } from './alpine/morph'
import { crestIndices, followCrests, recoverSummits, splitCrests } from './alpine/crest'
import { fixedTilePool, mergedGeometryPool, type FixedTileHandle, type MergedChunk } from './geometryPool'
import { terrainPatch, exteriorTile } from './perimeter'
import { groundBatch } from './groundBatch'
import { canopyLift, cells, count as patchVerts, patchIndices, row } from './patch'
import {
  applyRaisedStitch,
  mixedShore,
  raisedWaterEdges,
  refineShore,
  shoreRange,
  type RaisedEdgeVertex,
} from './water/shoreline'
import type { WaterHandle, WaterPool } from './river'
import { expandGroveQuads, grovePrefetchRange, groveVisibleRange, tileGroves, treelineMaterial } from './treeline'
import { getSceneWeather } from '../tsl/atmosphere'
import type { FinishedTile, Packed, TileRequest } from './tiles.worker'
export { terrainPatch as patch } from './perimeter'

const patchIndicesCount = (cells * cells + cells * 4) * 6
const closeBucketSize = 512
const fineBucketSize = 2048
const coarseBucketSize = 8192
const terrainAttrs = [
  ['position', 3],
  ['normal', 3],
  ['biome', 4],
  ['grove', 4],
  ['airfield', 4],
] as const

type TerrainPool = ReturnType<typeof fixedTilePool>
type TerrainBucket = {
  pool: TerrainPool
  depth?: T.Mesh
  sphere: T.Sphere
  span: number
  minY: number
  maxY: number
  cx: number
  cz: number
}

// A nearby patch only spans a few metres of relief on the valley floor.
// Including the whole mountain height there would defeat frustum culling.
// Expand monotonically so old and new LODs are safe during transitions.
function includeHeights(bucket: TerrainBucket, positions: Float32Array) {
  let low = bucket.minY, high = bucket.maxY
  for (let i = 1; i < positions.length; i += 3) {
    const y = positions[i]
    if (y < low) low = y
    if (y > high) high = y
  }
  if (low === bucket.minY && high === bucket.maxY) return
  bucket.minY = low
  bucket.maxY = high
  // Allow the vertex shader to raise forested ground at a distance.
  high += canopyLift
  bucket.sphere.center.y = (low + high) * 0.5
  // A centimetre covers float rounding at the corners of the outermost tiles.
  bucket.sphere.radius = Math.hypot(bucket.span, bucket.span, high - low) * 0.5 + 0.01
}
type TerrainEntry = {
  bucketKey: number
  pool: TerrainPool
  handle: FixedTileHandle
}
const noopMorph = () => {}

function unpackArrays(data: Packed) {
  const arrays: Record<string, Float32Array> = {}
  for (const [key, array] of data.attributes) arrays[key] = array as Float32Array
  return arrays
}

type Tile = {
  x: number
  z: number
  size: number
  built?: boolean
  land?: TerrainEntry | null
  water?: WaterHandle | null
  points?: MergedChunk | null
  brush?: T.Mesh | null
  headwater?: boolean
  shoreline?: boolean
  alpine?: boolean
  raisedEdges?: RaisedEdgeVertex[] | null
  stitchKey?: string
  children?: Tile[]
  morph?: (amount: number) => void
}
const horizon = 24000
const tileWorkerSlots = 8
export function stream(
  scene: T.Scene,
  material: T.Material,
  waterPool: WaterPool,
  brushMaterial: T.Material,
  recordRoot: (geometry: T.BufferGeometry) => void,
  depthMaterial?: T.Material,
) {
  const terrainBuckets = new Map<number, TerrainBucket>()
  const dirtyTerrainBuckets = new Set<number>()
  function terrainBucket(x: number, z: number, size: number, positions: Float32Array) {
    const tier = size <= 128 ? 0 : size <= 1024 ? 1 : 2
    const span = tier === 0 ? closeBucketSize : tier === 1 ? fineBucketSize : coarseBucketSize
    const bx = Math.floor(x / span)
    const bz = Math.floor(z / span)
    const key = (bx * 4096 + bz) * 3 + tier
    let bucket = terrainBuckets.get(key)
    if (!bucket) {
      const cx = (bx + 0.5) * span
      const cz = (bz + 0.5) * span
      const sphere = new T.Sphere(new T.Vector3(cx, 0, cz))
      const pool = fixedTilePool(material, patchVerts, patchIndicesCount, terrainAttrs, 16, sphere)
      pool.mesh.receiveShadow = true
      pool.mesh.renderOrder = worldOrder.terrain
      pool.mesh.layers.enable(reflectLayer)
      const depth = depthMaterial ? new T.Mesh(pool.mesh.geometry, depthMaterial) : undefined
      if (depth) {
        depth.matrixAutoUpdate = depth.matrixWorldAutoUpdate = false
        depth.renderOrder = worldOrder.terrainDepth
        pool.mesh.add(depth)
      }
      scene.add(pool.mesh)
      bucket = { pool, cx, cz, depth, sphere, span, minY: Infinity, maxY: -Infinity }
      terrainBuckets.set(key, bucket)
    }
    includeHeights(bucket, positions)
    return { key, pool: bucket.pool }
  }

  // Each 128 m brush plot is immutable. Give it a separate bound, so
  // looking across the river need not draw the bank behind the pilot.
  // The worker's arrays become its GPU buffers without a second slab copy.
  const brushPlots = new T.Group()
  brushPlots.matrixAutoUpdate = brushPlots.matrixWorldAutoUpdate = false
  scene.add(brushPlots)
  // Keep one actual draw across gaps. Three discards the shared shader
  // when the last plot leaves, even if the next valley uses it immediately.
  let reusable: T.Mesh | undefined
  const remember: T.Mesh['onAfterRender'] = function (this: T.Mesh, _renderer, _scene, _camera, _geometry, rendered) {
    // A shadow-only plot does not own the ground-cover shader.
    if (rendered !== brushMaterial) return
    reusable ??= this
    this.onAfterRender = T.Mesh.prototype.onAfterRender
  }

  const treelinePool = mergedGeometryPool(
    [
      ['position', 3],
      ['tree', 2],
      ['corner', 2],
    ],
    true,
    65536,
    98304,
  )
  const treelineMat = treelineMaterial(getSceneWeather(scene))
  const treelinePoints = new T.Mesh(treelinePool.geometry, treelineMat)
  treelinePoints.renderOrder = worldOrder.vegetation
  treelinePoints.layers.enable(reflectLayer)
  treelinePoints.frustumCulled = false
  treelinePoints.matrixAutoUpdate = false
  treelinePoints.matrixWorldAutoUpdate = false
  treelinePoints.visible = false
  scene.add(treelinePoints)

  const roots = new Map<number, Tile>()
  const visibleRaised = new Set<Tile>()
  const unstitchedKey = '1,1,1,1,1,1,1,1'
  // A stitch depends only on visible water touching the tile. Include
  // flat water too: a coarser neighbour can have no raised edges itself.
  let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
  function waterChanged(t: Tile) {
    west = Math.min(west, t.x)
    east = Math.max(east, t.x + t.size)
    north = Math.min(north, t.z)
    south = Math.max(south, t.z + t.size)
  }
  const last = new T.Vector3(Infinity, 0, 0)
  let worker = typeof Worker === 'undefined' ? undefined :
    worldWorker(name => new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module', name }))
  let sequence = 0
  const jobs = new Map<number, Tile>()
  const requested = new Map<Tile, number>()
  const results = new Map<Tile, FinishedTile>()
  const detailJobs = new Map<number, Tile>()
  const detailRequested = new Map<Tile, number>()
  const detailResults = new Map<Tile, FinishedTile>()
  // A prebuilt tile can enter the detail radius later. Each tile size
  // owns only one of these layers, so share the same bounded queue.
  function requestDetail(t: Tile, detail: 'brush' | 'crowns') {
    if (detailRequested.has(t)) return true
    if (!worker || jobs.size + detailJobs.size >= tileWorkerSlots + 2) return false
    const id = ++sequence
    detailJobs.set(id, t)
    detailRequested.set(t, id)
    worker.postMessage({ id, x: t.x, z: t.z, size: t.size, detail } satisfies TileRequest)
    return true
  }
  function stop() {
    worker?.terminate()
    worker = undefined
    jobs.clear()
    requested.clear()
    results.clear()
    detailJobs.clear()
    detailRequested.clear()
    detailResults.clear()
    visibleRaised.clear()
    for (const { pool } of terrainBuckets.values()) pool.dispose()
    terrainBuckets.clear()
    dirtyTerrainBuckets.clear()
    for (const mesh of brushPlots.children) (mesh as T.Mesh).geometry.dispose()
    reusable?.dispose()
    reusable = undefined
    brushPlots.removeFromParent()
    treelinePool.dispose(treelinePoints)
    treelineMat.dispose()
    material.removeEventListener('dispose', stop)
  }
  material.addEventListener('dispose', stop)
  if (worker) {
    worker.onerror = () => {
      worker?.terminate()
      worker = undefined
      jobs.clear()
      requested.clear()
      results.clear()
      detailJobs.clear()
      detailRequested.clear()
      detailResults.clear()
    }
    worker.onmessage = ({ data }: MessageEvent<FinishedTile>) => {
      const detailTile = detailJobs.get(data.id)
      if (detailTile) {
        detailJobs.delete(data.id)
        detailRequested.delete(detailTile)
        detailResults.set(detailTile, data)
        return
      }
      const tile = jobs.get(data.id)
      if (!tile) return
      jobs.delete(data.id)
      requested.delete(tile)
      results.set(tile, data)
    }
  }
  function attachCrowns(t: Tile, crowns: ReturnType<typeof tileGroves>, visible: boolean) {
    if (!crowns.roots.length) {
      t.points = null
      return
    }
    const q = expandGroveQuads(crowns.roots, crowns.trees)
    t.points = treelinePool.add({ position: q.position, tree: q.tree, corner: q.corner }, q.index, visible)
  }
  function attachBrushGeometry(t: Tile, geometry?: T.BufferGeometry) {
    if (!geometry) {
      t.brush = null
      return
    }
    const mesh = reusable?.parent === null ? reusable : new T.Mesh(geometry, brushMaterial)
    if (mesh === reusable) mesh.geometry = geometry
    if (!reusable) mesh.onAfterRender = remember
    mesh.name = 'Ground cover plot'
    mesh.castShadow = true
    mesh.renderOrder = worldOrder.vegetation
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
    mesh.visible = false
    brushPlots.add(mesh)
    t.brush = mesh
  }
  function attachBrushPacked(t: Tile, data: Packed | null) {
    if (!data) return attachBrushGeometry(t)
    const geometry = new T.BufferGeometry()
    for (const [name, array, size] of data.attributes) geometry.setAttribute(name, new T.BufferAttribute(array, size))
    geometry.setIndex(new T.BufferAttribute(data.index!, 1))
    geometry.boundingSphere = new T.Sphere(new T.Vector3().fromArray(data.center!), data.radius)
    attachBrushGeometry(t, geometry)
  }
  function setTileVisible(t: Tile, visible: boolean) {
    if (t.land && t.land.handle.visible !== visible) {
      t.land.pool.setVisible(t.land.handle, visible)
      dirtyTerrainBuckets.add(t.land.bucketKey)
    }
    if (t.water && t.water.chunk.visible !== visible) {
      waterPool.setVisible(t.water, visible)
      waterChanged(t)
      if (t.raisedEdges) {
        if (visible) visibleRaised.add(t)
        else visibleRaised.delete(t)
      }
    }
  }
  function createMorph(parent: TerrainEntry, child: TerrainEntry) {
    const parentPos = parent.pool.readAttr(parent.handle, 'position')
    const childPos = child.pool.readAttr(child.handle, 'position')
    if (!needsTransition(childPos, parentPos, childPos[3] - childPos[0])) return noopMorph
    const parentGeo = new T.BufferGeometry()
    parentGeo.setAttribute('position', new T.BufferAttribute(parentPos, 3))
    parentGeo.setAttribute('normal', new T.BufferAttribute(parent.pool.readAttr(parent.handle, 'normal'), 3))
    parentGeo.setIndex(new T.BufferAttribute(parent.handle.localIndices, 1))
    const posBuf = childPos.slice()
    const normBuf = child.pool.readAttr(child.handle, 'normal').slice()
    const posAttr = new T.BufferAttribute(posBuf, 3)
    const normAttr = new T.BufferAttribute(normBuf, 3)
    const childGeo = new T.BufferGeometry()
    childGeo.setAttribute('position', posAttr)
    childGeo.setAttribute('normal', normAttr)
    const step = transition(parentGeo, childGeo)
    return (amount: number) => {
      const before = posAttr.version
      step(amount)
      if (posAttr.version !== before) {
        includeHeights(terrainBuckets.get(child.bucketKey)!, posBuf)
        child.pool.writeAttr(child.handle, 'position', posBuf)
        child.pool.writeAttr(child.handle, 'normal', normBuf)
      }
    }
  }
  function build(t: Tile, result?: FinishedTile, parent?: Tile) {
    const visible = !parent
    let landArrays: Record<string, Float32Array>
    let localIndices: Uint16Array
    let syncTile: T.BufferGeometry | undefined
    if (result?.land) {
      landArrays = unpackArrays(result.land)
      // Worker already ran crestIndices when size <= 1024 and only sends an
      // index buffer if diagonals changed; otherwise share patchIndices.
      localIndices = (result.land.index as Uint16Array | undefined) ?? patchIndices
    } else {
      syncTile = terrainPatch(t.x, t.z, t.size)
      landArrays = {
        position: syncTile.getAttribute('position').array as Float32Array,
        normal: syncTile.getAttribute('normal').array as Float32Array,
        biome: syncTile.getAttribute('biome').array as Float32Array,
        grove: syncTile.getAttribute('grove').array as Float32Array,
        airfield: syncTile.getAttribute('airfield').array as Float32Array,
      }
      const baseIndices = syncTile.getIndex()!.array as Uint16Array
      localIndices =
        t.size <= 1024 || t.size === root
          ? (crestIndices(landArrays.position, landArrays.airfield, baseIndices, t.size) ?? baseIndices)
          : baseIndices
    }
    if (t.size === root) {
      if (syncTile) recordRoot(syncTile)
      else {
        const rootGeo = new T.BufferGeometry()
        rootGeo.setAttribute('position', new T.BufferAttribute(landArrays.position, 3))
        recordRoot(rootGeo)
      }
    }
    t.shoreline = result?.shoreline ?? mixedShore(landArrays.position, t.size)
    if (t.size === 4096 && !exteriorTile(t.x, t.z, t.size)) {
      const pos = landArrays.position
      let minY = Infinity
      let maxY = -Infinity
      for (let k = 0; k < row * row; k++) {
        const y = pos[k * 3 + 1]
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      t.alpine = maxY > 900 && maxY - minY > 500
    }
    // A coarse tile can bridge both banks of a narrow creek. Keep at
    // least two samples across the meltwater threads on approach.
    if (
      (t.size >= 256 || (t.size === 128 && t.shoreline)) &&
      t.size <= 2048 &&
      watersheds.some(
        (w) =>
          t.z < w.join &&
          t.z + t.size > Math.min(w.main.z, w.fork.z) - 350 &&
          Math.abs(t.x + t.size / 2 - w.center) < t.size / 2 + 1320,
      )
    ) {
      const b = landArrays.biome
      for (let k = 0; k < row * row; k++)
        if (Math.abs(b[k * 4]) < t.size * 0.14) {
          t.headwater = true
          break
        }
    }
    if (t.size === 2048 && !exteriorTile(t.x, t.z, t.size)) {
      const d = distance(t, last)
      if (result?.crowns) attachCrowns(t, result.crowns, d < groveVisibleRange)
      else if (!result && d < grovePrefetchRange) attachCrowns(t, tileGroves(t.x, t.z), d < groveVisibleRange)
    }
    if (result) {
      if (result.water) {
        const w = unpackArrays(result.water)
        t.water = waterPool.add(
          {
            position: w.position,
            flow: w.flow,
            lane: w.lane,
            response: w.response,
            index: result.water.index!,
            sphere: new T.Sphere(new T.Vector3().fromArray(result.water.center!), result.water.radius),
          },
          visible,
        )
      } else {
        t.water = null
      }
    } else {
      t.water = waterPool.addFromTerrain(syncTile!, visible)
    }
    if (t.water) {
      const { position, flow, lane } = t.water.chunk.arrays
      t.raisedEdges = raisedWaterEdges(t.x, t.z, t.size, position, flow, lane)
      t.stitchKey = unstitchedKey
      if (visible) {
        waterChanged(t)
        if (t.raisedEdges) visibleRaised.add(t)
      }
    } else {
      t.raisedEdges = null
      t.stitchKey = unstitchedKey
    }
    // A fully submerged tile has an opaque water patch covering every
    // triangle. Omit its land slot while keeping the water and LOD owner active.
    let submerged = false
    if (t.water) {
      const pos = landArrays.position
      submerged = true
      for (let k = 0; k < row * row; k++)
        if (pos[k * 3 + 1] >= lowStage - 0.24) {
          submerged = false
          break
        }
    }
    if (submerged) {
      t.land = null
    } else {
      // Only the draw mesh, after the horizon map, water and split decisions.
      if (t.size === root) recoverSummits(landArrays.position, root, altitude)
      if (parent?.land && parent.size >= 256 && !parent.headwater && !t.headwater && !landArrays.airfield[2]) {
        localIndices = followCrests(parent.land.handle.localIndices, localIndices, t.x > parent.x, t.z > parent.z)
      }
      if (t.size === 2048 && !t.headwater && !t.shoreline && !exteriorTile(t.x, t.z, t.size) &&
          !approach(t.x + t.size / 2, t.z + t.size / 2, t.size * Math.SQRT1_2)) {
        localIndices = splitCrests(landArrays, localIndices, altitude)
      }
      const { key, pool } = terrainBucket(t.x, t.z, t.size, landArrays.position)
      t.land = { bucketKey: key, pool, handle: pool.add(landArrays, localIndices, visible) }
      dirtyTerrainBuckets.add(key)
    }
    syncTile?.dispose()
    if (result?.brush !== undefined) attachBrushPacked(t, result.brush)
    t.built = true
  }
  function release(t: Tile) {
    const id = requested.get(t)
    if (id !== undefined) jobs.delete(id)
    requested.delete(t)
    results.delete(t)
    const cid = detailRequested.get(t)
    if (cid !== undefined) detailJobs.delete(cid)
    detailRequested.delete(t)
    detailResults.delete(t)
    t.children?.forEach(release)
    if (t.brush) {
      t.brush.removeFromParent()
      t.brush.geometry.dispose()
      if (t.brush === reusable) {
        // The GPU buffers are gone. Three still references this plot's
        // attributes until the mesh draws again. Release their CPU arrays too.
        const geometry = t.brush.geometry
        geometry.setIndex(null)
        for (const a of Object.values(geometry.attributes)) {
          if (a instanceof T.BufferAttribute) a.copy(new T.Float32BufferAttribute([], a.itemSize))
        }
      } else t.brush.dispose()
      t.brush = null
    }
    if (t.points) {
      treelinePool.remove(t.points)
      t.points = undefined
    }
    if (t.water) {
      if (t.water.chunk.visible) waterChanged(t)
      visibleRaised.delete(t)
      waterPool.remove(t.water)
      t.water = null
    }
    t.raisedEdges = null
    if (t.land) {
      const { bucketKey, pool, handle } = t.land
      pool.remove(handle)
      dirtyTerrainBuckets.add(bucketKey)
      t.land = null
    }
    t.morph = undefined
    t.built = false
  }
  function visibleLeaf(px: number, pz: number): Tile | undefined {
    let t = roots.get(Math.floor(px / root) * 128 + Math.floor(pz / root))
    while (t && t.children && t.children.every((c) => c.built)) {
      const half = t.size / 2
      t = t.children[(px >= t.x + half ? 1 : 0) + (pz >= t.z + half ? 2 : 0)]
    }
    return t?.built ? t : undefined
  }
  function neighborStep(t: Tile, px: number, pz: number) {
    const n = visibleLeaf(px, pz)
    return n && n.water && n.size > t.size ? Math.min(cells, n.size / t.size) : 1
  }
  function cornerStep(t: Tile, cx: number, cz: number) {
    return Math.max(
      neighborStep(t, cx - 1, cz - 1),
      neighborStep(t, cx + 1, cz - 1),
      neighborStep(t, cx - 1, cz + 1),
      neighborStep(t, cx + 1, cz + 1),
    )
  }
  function stitchRaisedWater() {
    if (west === Infinity) return
    for (const t of visibleRaised) {
      if (!t.water || !t.raisedEdges) continue
      // The one-metre probes reach only adjacent tiles on the 32 m grid.
      // Include boundaries and corners, even if the interiors don't overlap.
      if (t.x > east || t.z > south || t.x + t.size < west || t.z + t.size < north) continue
      const half = t.size / 2
      const sW = neighborStep(t, t.x - 1, t.z + half)
      const sE = neighborStep(t, t.x + t.size + 1, t.z + half)
      const sN = neighborStep(t, t.x + half, t.z - 1)
      const sS = neighborStep(t, t.x + half, t.z + t.size + 1)
      const cNW = t.size <= 128 ? cornerStep(t, t.x, t.z) : Math.max(sW, sN)
      const cNE = t.size <= 128 ? cornerStep(t, t.x + t.size, t.z) : Math.max(sE, sN)
      const cSW = t.size <= 128 ? cornerStep(t, t.x, t.z + t.size) : Math.max(sW, sS)
      const cSE = t.size <= 128 ? cornerStep(t, t.x + t.size, t.z + t.size) : Math.max(sE, sS)
      const key = `${sW},${sE},${sN},${sS},${cNW},${cNE},${cSW},${cSE}`
      if (key === t.stitchKey) continue
      t.stitchKey = key
      const { position, flow, lane } = t.water.chunk.arrays
      applyRaisedStitch(t.raisedEdges, t.x, t.z, t.size, sW, sE, sN, sS, position, flow, lane, cNW, cNE, cSW, cSE)
      waterPool.update?.(t.water)
    }
    west = north = Infinity
    east = south = -Infinity
  }
  function distance(t: Tile, p: T.Vector3) {
    const dx = Math.max(0, t.x - p.x, p.x - t.x - t.size)
    const dz = Math.max(0, t.z - p.z, p.z - t.z - t.size)
    return Math.sqrt(dx * dx + dz * dz)
  }
  // Keep parents resident until all four replacements are ready. A turn or
  // a cancelled split never exposes a hole. Hysteresis avoids rebuilding on
  // every frame when orbiting close to a boundary.
  // Count outstanding demand, including work beyond the worker limit and
  // finished results not yet attached. Cached off-camera crowns need no work.
  let pendingTiles = 0, pendingGroves = 0
  let checkUploads = true
  // Take at most one current mesh per idle frame. Never queue references to
  // tiles that might be hidden or replaced while the worker is catching up.
  function prepare(upload: (geometry: T.BufferGeometry) => boolean) {
    if (!checkUploads) return
    for (const { pool: { mesh } } of terrainBuckets.values()) {
      if (mesh.visible && upload(mesh.geometry)) return
    }
    for (const plot of brushPlots.children) {
      if (plot.visible && upload((plot as T.Mesh).geometry)) return
    }
    checkUploads = false
  }
  function update(p: T.Vector3) {
    if (!pendingTiles && !pendingGroves && last.distanceToSquared(p) < 36) return
    checkUploads = true
    const initial = !Number.isFinite(last.x)
    last.copy(p)
    const budget = performance.now() + (worker ? 0.8 : 1.6)
    const height = Math.max(0, p.y - altitude(p.x, p.z))
    pendingTiles = pendingGroves = 0
    let crownsCommitted = 0, brushCommitted = 0
    const queue: { tile: Tile; distance: number }[] = []
    let sorted = true
    function visit(t: Tile) {
      const d = distance(t, p)
      if (t.size === 128 && d < 345 && t.brush === undefined && height < 340 && !exteriorTile(t.x, t.z, t.size)) {
        // A slow traversal must still drain stationary brush work.
        const ready = detailResults.get(t)
        if (!initial && brushCommitted && performance.now() > budget) pendingTiles++
        else if (ready?.brush !== undefined) {
          detailResults.delete(t)
          attachBrushPacked(t, ready.brush)
          brushCommitted++
        } else if (worker && !initial) {
          if (!requestDetail(t, 'brush')) pendingTiles++
        } else {
          attachBrushGeometry(t, groundBatch(t.x, t.z, t.size))
          brushCommitted++
        }
      }
      if (t.brush) t.brush.visible = d < 295 && height < 520
      if (t.size === 2048 && !exteriorTile(t.x, t.z, t.size)) {
        if (t.points === undefined && d < grovePrefetchRange) {
          const readyCrowns = detailResults.get(t)?.crowns
          if (readyCrowns) {
            detailResults.delete(t)
            attachCrowns(t, readyCrowns, d < groveVisibleRange)
          } else if (worker && !initial) {
            if (!requestDetail(t, 'crowns')) pendingGroves++
          } else if (crownsCommitted && !initial && performance.now() > budget) {
            pendingGroves++
          } else {
            attachCrowns(t, tileGroves(t.x, t.z), d < groveVisibleRange)
            crownsCommitted++
          }
        }
        if (t.points) treelinePool.setVisible(t.points, d < groveVisibleRange)
      }
      const alpineRange = 2.9
      const refine = (t.headwater && t.size >= 256 && d < (t.children ? 2350 : 2100)) ||
        (t.shoreline && refineShore(t.size, d, height, !!t.children, !!t.headwater)) ||
        (t.alpine && Math.max(d, height * 0.5) <= t.size * (t.children ? alpineRange * 1.12 : alpineRange))
      if (
        t.size <= 32 || (t.size <= 128 && exteriorTile(t.x, t.z, t.size)) ||
        (!refine && Math.max(d, height * 0.5) > t.size * (t.children ? 1.48 : 1.28))
      ) {
        t.children?.forEach(release)
        t.children = undefined
        setTileVisible(t, true)
        return
      }
      const size = t.size / 2
      t.children ??= [0, 1, 2, 3].map((i) => ({
        x: t.x + (i % 2) * size,
        z: t.z + (i >> 1) * size,
        size,
      }))
      const ready = t.children.every((c) => c.built)
      setTileVisible(t, !ready)
      if (!ready) {
        for (const child of t.children) if (!child.built) pendingTiles++
        queue.push({ tile: t, distance: d })
        sorted = false
        return
      }
      // Converge on the actual parent triangles before the handoff. The
      // inner threshold lies outside the next split, so transitions never
      // nest. Leave the specially refined meltwater channels untouched.
      const morphRange = Math.max(1.28, t.shoreline ? shoreRange : 1.28, t.alpine ? alpineRange : 1.28)
      const morphSize = t.size * (morphRange / 1.28)
      const amount = !t.headwater && t.size >= 256 ? transitionWeight(d, height, morphSize) : 0
      for (const child of t.children) {
        if (
          amount > 0 &&
          t.land &&
          child.land &&
          !child.headwater &&
          !child.land.pool.readAttr(child.land.handle, 'airfield')[2]
        ) {
          child.morph ??= createMorph(t.land, child.land)
        }
        child.morph?.(amount)
        if (amount === 0) child.morph = undefined
        visit(child)
      }
    }
    try {
      for (const [id, t] of roots)
        if (distance(t, p) > horizon + 500) {
          release(t)
          roots.delete(id)
        }
      let rootsCommitted = 0
      const a = Math.floor(p.x / root),
        b = Math.floor(p.z / root)
      for (let i = a - 6; i <= a + 6; i++)
        for (let j = b - 6; j <= b + 6; j++) {
          const id = i * 128 + j
          const t: Tile = { x: i * root, z: j * root, size: root }
          if (roots.has(id) || distance(t, p) > horizon) continue
          if (!initial && rootsCommitted && performance.now() > budget) {
            pendingTiles++
            continue
          }
          rootsCommitted++
          roots.set(id, t)
          build(t)
        }
      roots.forEach(visit)
      // Always make progress even if traversal consumed this frame's budget.
      let committed = 0
      while (queue.length) {
        // Results arrive between frames. Once all worker slots are busy,
        // walking more unbuilt tiles cannot advance this frame.
        if (worker && !initial && jobs.size >= tileWorkerSlots && !results.size) break
        // Only a newly visited split can change the remaining priorities.
        if (!sorted) {
          queue.sort((a, b) => b.distance - a.distance)
          sorted = true
        }
        const { tile: t, distance: d } = queue.pop()!
        for (const child of t.children!) {
          if (child.built) continue
          // The title screen renders once. Finish its foreground immediately.
          if (committed && (!initial || d > 160) && performance.now() > budget) return
          const result = results.get(child)
          if (worker && !initial && !result) {
            if (!requested.has(child) && jobs.size < tileWorkerSlots) {
              const id = ++sequence
              jobs.set(id, child)
              requested.set(child, id)
              const { x, z, size } = child
              const brush = size === 128 && distance(child, p) < 430 && height < 420 && !exteriorTile(x, z, size)
              const crowns = size === 2048 && distance(child, p) < grovePrefetchRange && !exteriorTile(x, z, size)
              worker.postMessage({ id, x, z, size, brush, crowns } satisfies TileRequest)
            }
            continue
          }
          results.delete(child)
          build(child, result, t)
          pendingTiles--
          committed++
        }
        if (t.children!.every((child) => child.built)) visit(t)
      }
    } finally {
      // Count in-flight detail once. A stationary player still needs
      // the next traversal to attach a completed (or empty) batch.
      for (const tile of detailJobs.values()) {
        if (tile.size === 128) pendingTiles++
        else pendingGroves++
      }
      if (dirtyTerrainBuckets.size) {
        for (const key of dirtyTerrainBuckets) {
          const bucket = terrainBuckets.get(key)
          if (!bucket) continue
          if (bucket.pool.resident === 0) {
            bucket.pool.dispose()
            // Geometry disposal frees vertex buffers. Three also keeps a
            // render object per pass until the mesh or shared material retires.
            bucket.pool.mesh.dispose()
            bucket.depth?.dispose()
            terrainBuckets.delete(key)
          } else {
            bucket.pool.flush()
            // Growing a pool replaces its geometry. Rebind the depth
            // draw to the very same immutable attributes and draw range.
            if (bucket.depth) bucket.depth.geometry = bucket.pool.mesh.geometry
          }
        }
        dirtyTerrainBuckets.clear()
      }
      // All world-space terrain pools share identity matrices (z=0 in Three's opaque sort).
      // Band renderOrder inside [1.0, 1.95] by distance so near valleys write depth before far ridges.
      for (const { pool, cx, cz } of terrainBuckets.values()) {
        if (!pool.mesh.visible) continue
        const band = Math.min(19, Math.floor(Math.hypot(cx - p.x, cz - p.z) / 1000))
        pool.mesh.renderOrder = worldOrder.terrain + band * 0.05
      }
      treelinePool.flush(treelinePoints)
      stitchRaisedWater()
      waterPool.flush()
    }
  }
  return Object.assign(update, {
    prepare,
    pendingTiles: () => pendingTiles,
    pendingGroves: () => pendingGroves,
  })
}
