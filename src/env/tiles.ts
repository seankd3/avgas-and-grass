import * as T from 'three'
import { lowStage } from '../wilderness/seasons'
import { altitude, watersheds, worldReady } from '../land'
import { reflectLayer } from '../render/reflection'
import { setSurfaceMaterial } from '../weather/sky'
import { rootSize as root } from './alpine/horizon'
import { needsTransition, transition, transitionWeight } from './alpine/morph'
import { crestIndices } from './alpine/crest'
import { fixedTilePool, mergedGeometryPool, type FixedTileHandle, type MergedChunk } from './geometryPool'
import { terrainPatch, exteriorTile } from './perimeter'
import { groundBatch } from './groundBatch'
import { cells, count as patchVerts, patchIndices, row } from './patch'
import {
  applyRaisedStitch,
  mixedShore,
  raisedWaterEdges,
  refineShore,
  shoreRange,
  type RaisedEdgeVertex,
} from './water/shoreline'
import type { WaterHandle, WaterPool } from './river'
import { bindGroveViewport, grovePrefetchRange, groveVisibleRange, tileGroves, treelineMaterial } from './treeline'
import type { FinishedTile, Packed } from './tiles.worker'
export { terrainPatch as patch } from './perimeter'

const patchIndicesCount = (cells * cells + cells * 4) * 6
const parallaxBucketSize = 128
const nearBucketSize = 512
const midBucketSize = 2048
const coarseBucketSize = 8192
const horizonBucketSize = 16384
const terrainAttrs = [
  ['position', 3],
  ['normal', 3],
  ['biome', 4],
  ['grove', 4],
  ['airfield', 4],
] as const

export type TerrainVariantSelector = (
  tier: 0 | 1 | 2 | 3 | 4,
  glacier: boolean,
  airfield: boolean,
  shore: boolean,
) => T.Material

type TerrainPool = ReturnType<typeof fixedTilePool>
type TerrainBucket = {
  pool: TerrainPool
  cx: number
  cz: number
  half: number
  activeMinDist: number
  activeGlacier: boolean
  activeAirfield: boolean
  activeShore: boolean
  activeShadow: boolean
}
type TerrainEntry = {
  bucketKey: number
  pool: TerrainPool
  handle: FixedTileHandle
  maxY: number
  hasGlacier: boolean
  hasAirfield: boolean
  hasShore: boolean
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
  brush?: MergedChunk | null
  headwater?: boolean
  shoreline?: boolean
  alpine?: boolean
  raisedEdges?: RaisedEdgeVertex[] | null
  stitchKey?: string
  children?: Tile[]
  morph?: (amount: number) => void
}
const horizon = 24000
export type TerrainStreamOptions = {
  readonly selectVariant?: TerrainVariantSelector
  readonly hasGlacier?: (minX: number, minZ: number, maxX: number, maxZ: number) => boolean
}

export function stream(
  scene: T.Scene,
  material: T.Material,
  waterPool: WaterPool,
  brushMaterial: T.Material,
  recordRoot: (geometry: T.BufferGeometry) => void,
  options?: TerrainStreamOptions,
) {
  const selectVariant = options?.selectVariant ?? null
  const hasSurveyGlacier = options?.hasGlacier
  const defaultMaterial = material
  const terrainBuckets = new Map<number, TerrainBucket>()
  const dirtyTerrainBuckets = new Set<number>()
  function terrainBucket(x: number, z: number, size: number) {
    const tier = size <= 32 ? 0 : size <= 128 ? 1 : size <= 1024 ? 2 : size <= 2048 ? 3 : 4
    const span =
      tier === 0
        ? parallaxBucketSize
        : tier === 1
          ? nearBucketSize
          : tier === 2
            ? midBucketSize
            : tier === 3
              ? coarseBucketSize
              : horizonBucketSize
    const bx = Math.floor(x / span)
    const bz = Math.floor(z / span)
    const key = ((bx * 8192 + bz) * 5) + tier
    let bucket = terrainBuckets.get(key)
    if (!bucket) {
      const half = span * 0.5
      const cx = (bx + 0.5) * span
      const cz = (bz + 0.5) * span
      const sphere = new T.Sphere(
        new T.Vector3(cx, 800, cz),
        Math.hypot(half, half, 2600),
      )
      const surveyGlacier = hasSurveyGlacier?.(cx - half, cz - half, cx + half, cz + half) ?? false
      const initialTier: 0 | 1 | 2 | 3 | 4 = tier === 0 ? 4 : tier === 1 ? 3 : tier === 2 ? 2 : 0
      const initialMaterial = selectVariant ? selectVariant(initialTier, surveyGlacier, false, false) : defaultMaterial
      const cap = tier === 0 ? 16 : tier === 2 ? 32 : 16
      const pool = fixedTilePool(initialMaterial, patchVerts, patchIndicesCount, terrainAttrs, cap, sphere)
      pool.mesh.receiveShadow = true
      pool.mesh.renderOrder = 1
      pool.mesh.layers.enable(reflectLayer)
      scene.add(pool.mesh)
      bucket = {
        pool,
        cx,
        cz,
        half,
        activeMinDist: Infinity,
        activeGlacier: false,
        activeAirfield: false,
        activeShore: false,
        activeShadow: false,
      }
      terrainBuckets.set(key, bucket)
    }
    return { key, bucket }
  }

  const brushPool = mergedGeometryPool(
    [
      ['position', 3],
      ['color', 3],
      ['uv', 2],
    ],
    true,
    65536,
    131072,
  )
  const brushMesh = new T.Mesh(brushPool.geometry, brushMaterial)
  brushMesh.renderOrder = 2
  brushMesh.frustumCulled = false
  brushMesh.matrixAutoUpdate = false
  brushMesh.matrixWorldAutoUpdate = false
  brushMesh.visible = false
  scene.add(brushMesh)

  const treelinePool = mergedGeometryPool(
    [
      ['position', 3],
      ['tree', 2],
    ],
    false,
    32768,
  )
  const treelineMat = treelineMaterial()
  const treelinePoints = new T.Points(treelinePool.geometry, treelineMat)
  treelinePoints.renderOrder = 2.8
  treelinePoints.layers.enable(reflectLayer)
  treelinePoints.frustumCulled = false
  treelinePoints.matrixAutoUpdate = false
  treelinePoints.matrixWorldAutoUpdate = false
  treelinePoints.visible = false
  bindGroveViewport(treelinePoints, treelineMat)
  scene.add(treelinePoints)

  const roots = new Map<number, Tile>()
  const visibleRaised = new Set<Tile>()
  const unstitchedKey = '1,1,1,1,1,1,1,1'
  const last = new T.Vector3(Infinity, 0, 0)
  const lastFocus = new T.Vector3(Infinity, 0, 0)
  let worker = typeof Worker === 'undefined' ? undefined :
    new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module', name: worldReady ? 'world-sim' : '' })
  let sequence = 0
  const jobs = new Map<number, Tile>()
  const requested = new Map<Tile, number>()
  const results = new Map<Tile, FinishedTile>()
  const crownJobs = new Map<number, Tile>()
  const crownRequested = new Map<Tile, number>()
  const crownResults = new Map<Tile, ReturnType<typeof tileGroves>>()
  function stop() {
    worker?.terminate()
    worker = undefined
    jobs.clear()
    requested.clear()
    results.clear()
    crownJobs.clear()
    crownRequested.clear()
    crownResults.clear()
    visibleRaised.clear()
    for (const { pool } of terrainBuckets.values()) pool.dispose()
    terrainBuckets.clear()
    dirtyTerrainBuckets.clear()
    brushPool.dispose(brushMesh)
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
      crownJobs.clear()
      crownRequested.clear()
      crownResults.clear()
    }
    worker.onmessage = ({ data }: MessageEvent<FinishedTile>) => {
      const crownTile = crownJobs.get(data.id)
      if (crownTile) {
        crownJobs.delete(data.id)
        crownRequested.delete(crownTile)
        if (data.crowns) crownResults.set(crownTile, data.crowns)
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
    t.points = treelinePool.add({ position: crowns.roots, tree: crowns.trees }, undefined, visible)
  }
  function attachBrushGeometry(t: Tile, geometry?: T.BufferGeometry) {
    if (!geometry) {
      t.brush = null
      return
    }
    t.brush = brushPool.add(
      {
        position: geometry.getAttribute('position').array as Float32Array,
        color: geometry.getAttribute('color').array as Float32Array,
        uv: geometry.getAttribute('uv').array as Float32Array,
      },
      geometry.getIndex()!.array,
      false,
    )
    geometry.dispose()
  }
  function attachBrushPacked(t: Tile, data: Packed | null) {
    if (!data) {
      t.brush = null
      return
    }
    t.brush = brushPool.add(unpackArrays(data), data.index!, false)
  }
  function setTileVisible(t: Tile, visible: boolean, p?: T.Vector3, focus?: T.Vector3) {
    if (t.land) {
      if (t.land.handle.visible !== visible) {
        t.land.pool.setVisible(t.land.handle, visible)
        dirtyTerrainBuckets.add(t.land.bucketKey)
      }
      if (visible && p) {
        const bucket = terrainBuckets.get(t.land.bucketKey)
        if (bucket) {
          if (selectVariant) {
            const tx = Math.max(t.x - p.x, 0, p.x - (t.x + t.size))
            const tz = Math.max(t.z - p.z, 0, p.z - (t.z + t.size))
            const ty = Math.max(0, p.y - t.land.maxY)
            const td = Math.hypot(tx, ty, tz)
            if (td < bucket.activeMinDist) bucket.activeMinDist = td
            if (t.land.hasGlacier) bucket.activeGlacier = true
            if (t.land.hasAirfield) bucket.activeAirfield = true
            if (t.land.hasShore) bucket.activeShore = true
          }
          if (focus && !bucket.activeShadow) {
            const sx = Math.max(t.x - focus.x, 0, focus.x - (t.x + t.size))
            const sz = Math.max(t.z - focus.z, 0, focus.z - (t.z + t.size))
            const sy = Math.max(0, focus.y - t.land.maxY)
            // World shadow camera extends 115 m along -sunDir from focus (36 m half-width).
            if (sx * sx + sz * sz < 120 * 120 && sy < 120) bucket.activeShadow = true
          }
        }
      }
    }
    if (t.water) {
      waterPool.setVisible(t.water, visible)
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
        child.pool.writeAttr(child.handle, 'position', posBuf)
        child.pool.writeAttr(child.handle, 'normal', normBuf)
      }
    }
  }
  function build(t: Tile, result?: FinishedTile, visible = true) {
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
        t.size <= 1024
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
      if (visible && t.raisedEdges) visibleRaised.add(t)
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
      const { key, bucket } = terrainBucket(t.x, t.z, t.size)
      const pos = landArrays.position
      const bio = landArrays.biome
      const af = landArrays.airfield
      let tileMaxY = -Infinity
      let tileMinY = Infinity
      let hasGlacier = hasSurveyGlacier?.(t.x, t.z, t.x + t.size, t.z + t.size) ?? false
      let hasAirfield = false
      for (let k = 0; k < row * row; k++) {
        const y = pos[k * 3 + 1]
        if (y > tileMaxY) tileMaxY = y
        if (y < tileMinY) tileMinY = y
        if (!hasGlacier && bio[k * 4 + 3] > 0.05) hasGlacier = true
        if (!hasAirfield && (af[k * 4 + 2] !== 0 || af[k * 4 + 3] !== 0 || bio[k * 4 + 1] < 25)) hasAirfield = true
      }
      t.land = {
        bucketKey: key,
        pool: bucket.pool,
        handle: bucket.pool.add(landArrays, localIndices, visible),
        maxY: tileMaxY + 15,
        hasGlacier,
        hasAirfield,
        hasShore: tileMinY < 16,
      }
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
    const cid = crownRequested.get(t)
    if (cid !== undefined) crownJobs.delete(cid)
    crownRequested.delete(t)
    crownResults.delete(t)
    t.children?.forEach(release)
    if (t.brush) {
      brushPool.remove(t.brush)
      t.brush = null
    }
    if (t.points) {
      treelinePool.remove(t.points)
      t.points = undefined
    }
    if (t.water) {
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
    for (const t of visibleRaised) {
      if (!t.water || !t.raisedEdges) continue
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
  function update(p: T.Vector3, shadowFocus?: T.Vector3) {
    const focus = shadowFocus ?? p
    if (!pendingTiles && !pendingGroves && last.distanceToSquared(p) < 36 && lastFocus.distanceToSquared(focus) < 4) {
      return
    }
    const initial = !Number.isFinite(last.x)
    last.copy(p)
    lastFocus.copy(focus)
    const budget = performance.now() + (worker ? 0.8 : 1.6)
    const height = Math.max(0, p.y - altitude(p.x, p.z))
    pendingTiles = pendingGroves = 0
    let crownsCommitted = 0, brushCommitted = 0
    const queue: Tile[] = []
    function visit(t: Tile) {
      const d = distance(t, p)
      if (t.size === 128 && d < 345 && t.brush === undefined && height < 340 && !exteriorTile(t.x, t.z, t.size)) {
        // A slow traversal must still drain stationary brush work.
        if (!initial && brushCommitted && performance.now() > budget) pendingTiles++
        else {
          attachBrushGeometry(t, groundBatch(t.x, t.z, t.size))
          brushCommitted++
        }
      }
      if (t.brush) brushPool.setVisible(t.brush, d < 295 && height < 520)
      if (t.size === 2048 && !exteriorTile(t.x, t.z, t.size)) {
        if (t.points === undefined && d < grovePrefetchRange) {
          const readyCrowns = crownResults.get(t)
          if (readyCrowns) {
            crownResults.delete(t)
            attachCrowns(t, readyCrowns, d < groveVisibleRange)
          } else if (worker && !initial) {
            if (!crownRequested.has(t)) {
              if (jobs.size + crownJobs.size < 10) {
                const id = ++sequence
                crownJobs.set(id, t)
                crownRequested.set(t, id)
                worker.postMessage({ id, x: t.x, z: t.z, size: t.size, crownsOnly: true })
              } else pendingGroves++
            }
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
        setTileVisible(t, true, p, focus)
        return
      }
      const size = t.size / 2
      t.children ??= [0, 1, 2, 3].map((i) => ({
        x: t.x + (i % 2) * size,
        z: t.z + (i >> 1) * size,
        size,
      }))
      const ready = t.children.every((c) => c.built)
      setTileVisible(t, !ready, p, focus)
      if (!ready) {
        for (const child of t.children) if (!child.built) pendingTiles++
        queue.push(t)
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
          build(t, undefined, true)
        }
      for (const bucket of terrainBuckets.values()) {
        bucket.activeMinDist = Infinity
        bucket.activeGlacier = false
        bucket.activeAirfield = false
        bucket.activeShore = false
        bucket.activeShadow = false
      }
      roots.forEach(visit)
      // Always make progress even if traversal consumed this frame's budget.
      let committed = 0
      while (queue.length) {
        queue.sort((a, b) => distance(b, p) - distance(a, p))
        const t = queue.pop()!
        for (const child of t.children!) {
          if (child.built) continue
          // The title screen renders once. Finish its foreground immediately.
          if (committed && (!initial || distance(t, p) > 160) && performance.now() > budget) return
          const result = results.get(child)
          if (worker && !initial && !result) {
            if (!requested.has(child) && jobs.size < 8) {
              const id = ++sequence
              jobs.set(id, child)
              requested.set(child, id)
              const { x, z, size } = child
              const brush = size === 128 && distance(child, p) < 430 && height < 420 && !exteriorTile(x, z, size)
              const crowns = size === 2048 && distance(child, p) < grovePrefetchRange && !exteriorTile(x, z, size)
              worker.postMessage({ id, x, z, size, brush, crowns })
            }
            continue
          }
          results.delete(child)
          build(child, result, false)
          pendingTiles--
          committed++
        }
        if (t.children!.every((child) => child.built)) visit(t)
      }
    } finally {
      // Count in-flight crown work once, including jobs that just moved
      // outside the prefetch range. Completion still needs a traversal.
      pendingGroves += crownJobs.size
      if (dirtyTerrainBuckets.size) {
        for (const key of dirtyTerrainBuckets) {
          const bucket = terrainBuckets.get(key)
          if (!bucket) continue
          if (bucket.pool.resident === 0) {
            bucket.pool.dispose()
            terrainBuckets.delete(key)
          } else {
            bucket.pool.flush()
          }
        }
        dirtyTerrainBuckets.clear()
      }
      // All world-space terrain pools share identity matrices (z=0 in Three's opaque sort).
      // Use 4 coarse distance bands inside [1.0, 1.75] so near valleys write depth before
      // far ridges while Three batches same-variant terrain buckets back-to-back with minimal
      // program switches. Pick the exact distance/feature shader variant per bucket.
      for (const bucket of terrainBuckets.values()) {
        const { pool, cx, cz, activeMinDist, activeGlacier, activeAirfield, activeShore, activeShadow } = bucket
        if (!pool.mesh.visible) continue
        const dist = Math.hypot(cx - p.x, cz - p.z)
        const band = dist < 1200 ? 0 : dist < 3500 ? 1 : dist < 9000 ? 2 : 3
        pool.mesh.renderOrder = 1 + band * 0.25
        if (selectVariant && Number.isFinite(activeMinDist)) {
          const tier: 0 | 1 | 2 | 3 | 4 =
            activeMinDist < 36 ? 4 : activeMinDist < 105 ? 3 : activeMinDist < 2000 ? 2 : activeMinDist < 3250 ? 1 : 0
          pool.mesh.receiveShadow = activeShadow && tier >= 2
          const next = selectVariant(tier, activeGlacier, activeAirfield, activeShore)
          if (pool.mesh.material !== next) setSurfaceMaterial(pool.mesh, next)
        } else {
          pool.mesh.receiveShadow = activeShadow
        }
      }
      brushPool.flush(brushMesh)
      treelinePool.flush(treelinePoints)
      stitchRaisedWater()
      waterPool.flush()
    }
  }
  return Object.assign(update, {
    pendingTiles: () => pendingTiles,
    pendingGroves: () => pendingGroves,
  })
}
