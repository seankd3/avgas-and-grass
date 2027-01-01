import * as T from 'three'
import { lowStage } from '../wilderness/seasons'
import { altitude, detail } from '../land'
import { discharge, enlist, landMoved } from '../roam'
import { region, workerName } from '../worldsim'
import { reflectLayer } from '../render/reflection'
import { rootSize as root } from './alpine/horizon'
import { dressing, needsTransition, transition, transitionWeight, type Dress } from './alpine/morph'
import { crestIndices } from './alpine/crest'
import { fixedTilePool, mergedGeometryPool, type FixedTileHandle, type MergedChunk } from './geometryPool'
import { ridgesOf } from './ridges'
import { viewOrder } from './viewOrder'
import type { StandCover } from './flora/standCover'
import { terrainPatch, exteriorTile } from './perimeter'
import { groundBatch } from './groundBatch'
import { seat } from './close/seat'
import { bury } from './snowCover'
import { brushDrop } from './understory'
import { cells, count as patchVerts, edgeNodes, patchIndices, row } from './patch'
import { cliffTile } from './alpine/cliff'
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
import { lanes } from './lanes'
import { trenches } from '../fx/tracks/shader'
import type { FinishedTile, Packed } from './tiles.worker'
import { type Beside, pin, sides } from './alpine/pins'
export { terrainPatch as patch } from './perimeter'

const patchIndicesCount = (cells * cells + cells * 4) * 6
const fineBucketSize = 2048
const coarseBucketSize = 8192
const terrainAttrs = [
  ['position', 3],
  ['normal', 3],
  ['biome', 4],
  ['grove', 4],
  ['airfield', 4],
  ['lie', 4, true],
] as const

type TerrainPool = ReturnType<typeof fixedTilePool>
type TerrainBucket = {
  pool: TerrainPool
  cx: number
  /** Metres from its middle to each side. */
  half: number
  cz: number
}
// The far canopy lifts the land by up to 11 m in the shader, and the simulated
// ground nearby moves it a little either way.
const landReach = { up: 14, down: 8, out: 1 }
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
  brush?: MergedChunk | null
  shoreline?: boolean
  /** Split priority only. Distances for geometry and transitions stay physical. */
  order?: number
  alpine?: boolean
  // Rock steep enough to be drawn standing out from the slope.
  cliff?: boolean
  // Greatest height missed between this tile's samples, in metres.
  coarse?: number
  // How far out its parent splits, in metres.
  above?: number
  raisedEdges?: RaisedEdgeVertex[] | null
  stitchKey?: string
  children?: Tile[]
  parent?: Tile
  /** How many of 25 of its points lay on detailed land when it was asked for or made. */
  surveyed?: number
  // What the ridge test knows: nothing, this mesh, or this mesh and its parent.
  ridge?: 'own' | 'blending'
  morph?: (amount: number) => void
  /** Where the eye was when this and all under it were last looked through, if nothing was owed. */
  rested?: T.Vector3
  /** On show now, over land or water. */
  shown?: boolean
  /** Its mesh as made and blended, kept while its edges lie on those of the tiles beside it. */
  plain?: { position: Float32Array; normal: Float32Array }
  /** Metres its edges may have dropped, as far as the ridge test knows. */
  drop?: number
  /** The same for what grows and lies on it. */
  dress?: (amount: number) => void
}
// The ground costs the most to shade, so whatever grows on it (2) is drawn
// first and hides its share. Water (3) looks into the finished ground.
const landOrder = 2.1
// High ranges stand clear of the haze from much farther than the foothills.
export const horizon = 60000
const reachRoots = Math.ceil(horizon / root)
/** One number per root tile, for storing and for finding it again. */
const rootId = (i: number, j: number) => i * 1024 + j
// Split a tile while its lost relief would still span a few pixels. Gentle
// ground stays at the base density, and cost goes to ribs and gullies.
const reliefAngle = 0.0031
const baseRange = 1.28, ruggedRange = 5
// Beyond this, in metres, neither brush, groves nor close ground hang on a tile, so it may rest between visits.
const restful = (size: number) => size > 1024 ? 6000 : 600
// Far ranges make the skyline, where straight edges show against the sky, so their large tiles split sooner.
const skylineAngle = 0.0023, skylineRange = 6.5
function lostRelief(grove: Float32Array, step: number) {
  let sum = 0
  for (let j = 1; j < cells; j++)
    for (let i = 1; i < cells; i++) sum += grove[(j * row + i) * 4 + 2] ** 2
  // A quarter of the four-neighbour rise is the sag at the middle node.
  return (2 * Math.sqrt(sum / (cells - 1) ** 2) * step) / 4
}
// The ground nearby is simulated at 25 cm, and the mesh follows it down.
const closeUp = (d: number, height: number) => Math.max(d, height) < 48
// A square with a deep track in it is cut down to 6 cm, so wheels and boots stand in real holes.
const trod = new Set<number>()
const squareId = (x: number, z: number, size: number) => ((Math.floor(x / size) + 0x10000) * 0x20000 + Math.floor(z / size) + 0x10000) * 64 + size
const trodden = ({ x, z, size }: Tile) => trod.size > 0 && size <= 32 && trod.has(squareId(x, z, size))
/** Names every square, 2 to 32 m, that holds a deep track, so a tile need not look through them all. */
function tread() {
  trod.clear()
  for (const [x, z] of trenches.cells) for (let size = 2; size <= 32; size *= 2) trod.add(squareId(x, z, size))
}
// A face past 45 degrees over a few samples earns another level up close.
function steepRock(normal: Float32Array) {
  let steep = 0
  for (let k = 0; k < row * row; k++) if (normal[k * 3 + 1] < 0.68) steep++
  return steep > 24
}
export function stream(
  scene: T.Scene,
  material: T.Material,
  waterPool: WaterPool,
  brushMaterial: T.Material,
  recordRoot: (geometry: T.BufferGeometry) => void,
  stands?: StandCover,
) {
  const terrainBuckets = new Map<number, TerrainBucket>()
  const dirtyTerrainBuckets = new Set<number>()
  /** Rock pushed out from its wall can fold over itself, and from below shows the back of its triangles. */
  const folds = (t: Tile, position: Float32Array) => {
    if (t.size > cliffTile) return false
    for (let k = 0; k < row * row; k++)
      if (Math.abs(position[3 * k] - t.x - (k % row) * t.size / cells) > 0.02 || Math.abs(position[3 * k + 2] - t.z - Math.floor(k / row) * t.size / cells) > 0.02) return true
    return false
  }
  function terrainBucket(x: number, z: number, size: number, folded: boolean) {
    const fine = size <= 1024
    const span = fine ? fineBucketSize : coarseBucketSize
    const bx = Math.floor(x / span)
    const bz = Math.floor(z / span)
    const key = (bx * 4096 + bz) * 4 + (folded ? 2 : 0) + (fine ? 1 : 0)
    let bucket = terrainBuckets.get(key)
    if (!bucket) {
      const cx = (bx + 0.5) * span
      const cz = (bz + 0.5) * span
      const pool = fixedTilePool(material, patchVerts, patchIndicesCount, terrainAttrs, fine ? 32 : 16, landReach)
      pool.mesh.receiveShadow = true
      pool.mesh.renderOrder = landOrder
      pool.mesh.layers.enable(reflectLayer)
      if (folded) {
        // Both sides, for these few tiles only. Everywhere else the back would be shaded for nothing.
        // three.js reads this between the two calls, and the program stays the same.
        const { onBeforeRender, onAfterRender } = pool.mesh
        pool.mesh.onBeforeRender = (...args) => {
          onBeforeRender.apply(pool.mesh, args)
          material.side = T.DoubleSide
        }
        pool.mesh.onAfterRender = (...args) => {
          onAfterRender.apply(pool.mesh, args)
          material.side = T.FrontSide
        }
      }
      scene.add(pool.mesh)
      bucket = { pool, cx, cz, half: span / 2 }
      terrainBuckets.set(key, bucket)
    }
    return { key, pool: bucket.pool }
  }

  const brushPool = mergedGeometryPool(
    [
      ['position', 3],
      ['normal', 3],
      ['color', 3],
      ['uv', 2],
    ],
    true,
    1572864,
    5242880,
    { up: 1, down: 1, out: 1 },
  )
  const brushMesh = new T.Mesh(brushPool.geometry, brushMaterial)
  // Solids share the brush draw. Clip the foliage planes together in
  // light space and never alpha-test a log against the leaf atlas.
  const solids = bury(seat(new T.MeshDepthMaterial(), 'transformed'), 'transformed', brushDrop)
  const sink = solids.onBeforeCompile
  solids.onBeforeCompile = (shader, renderer) => {
    sink.call(solids, shader, renderer)
    shader.vertexShader = shader.vertexShader.replace('#include <clipping_planes_vertex>', `
      #include <clipping_planes_vertex>
      // After the pieces have been set on the ground and let down in the snow, which both place the point anew.
      if(uv.x>0.) gl_Position = vec4(2.,2.,2.,1.);
    `)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', '')
      .replace('#include <alphatest_fragment>', '')
  }
  brushMesh.castShadow = true
  brushMesh.customDepthMaterial = solids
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
    131072,
    0,
    // A point stands for a whole grove, raised onto the canopy.
    { up: 48, down: 8, out: 40 },
  )
  const treelineMat = treelineMaterial(stands)
  const treelinePoints = new T.Points(treelinePool.geometry, treelineMat)
  treelinePoints.renderOrder = 2
  treelinePoints.layers.enable(reflectLayer)
  treelinePoints.frustumCulled = false
  treelinePoints.matrixAutoUpdate = false
  treelinePoints.matrixWorldAutoUpdate = false
  treelinePoints.visible = false
  bindGroveViewport(treelinePoints, treelineMat)
  scene.add(treelinePoints)

  const roots = new Map<number, Tile>()
  const ridges = ridgesOf(scene)
  ridges.clear = (x, y, z) => {
    // The sea swells near zero, and hides the land beneath it.
    if (y < 2) return false
    const t = visibleLeaf(x, z)
    if (!t) return false
    if (!t.land) return true
    const p = t.land.pool.readAttr(t.land.handle, 'position'), step = t.size / cells
    const k = Math.min(cells - 1, Math.floor((z - t.z) / step)) * row + Math.min(cells - 1, Math.floor((x - t.x) / step))
    return y > 0.5 + Math.max(p[k * 3 + 1], p[k * 3 + 4], p[(k + row) * 3 + 1], p[(k + row) * 3 + 4])
  }
  const visibleRaised = new Set<Tile>()
  const unstitchedKey = '1,1,1,1,1,1,1,1'
  const last = new T.Vector3(Infinity, 0, 0)
  let worker = typeof Worker === 'undefined' ? undefined :
    enlist(new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module', name: workerName() }))
  const jobs = worker && lanes<Tile>(worker, 8)
  const crownJobs = worker && lanes<Tile>(worker, 10)
  const results = new Map<Tile, FinishedTile>()
  const crownResults = new Map<Tile, ReturnType<typeof tileGroves>>()
  const brushResults = new Map<Tile, Packed | null>()
  // Far land is drawn from the chart. Where detailed land has since come in, a
  // new tile is worked out beside the old one, and takes its place when done.
  const renewed = new Map<Tile, Tile>()
  /** How many of 25 points of a tile lie on detailed land. The page also holds the land about home, the worker does not. */
  const surveyed = (t: Tile, page: boolean) => {
    let n = 0
    for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++)
{
      const x = t.x + (i * t.size) / 4, z = t.z + (j * t.size) / 4
      if ((page ? detail(x, z) : region?.within(x, z) ?? 0) >= 300) n++
    }
    return n
  }
  /** Whether more of a tile, or of any below it, is known in detail now than when it was made. */
  const outdone = (t: Tile): boolean => t.built && t.surveyed! < 25 && surveyed(t, !worker) > t.surveyed! || !!t.children?.some(outdone)
  /** The worker answers with the land it holds as it takes the order, which is the land about the player now. */
  function ask(t: Tile, order: object) {
    const n = surveyed(t, false)
    if (jobs!.send(t, order)) t.surveyed = n
  }
  let moved = false
  const recheck = () => { moved = true }
  landMoved.add(recheck)
  function renew() {
    if (moved) {
      moved = false
      // A tile keeps what it has when its land goes. Only more is worth the work.
      for (const t of roots.values()) if (outdone(t)) {
        const old = renewed.get(t)
        if (old) {
          jobs?.drop(old)
          results.delete(old)
        }
        renewed.set(t, { x: t.x, z: t.z, size: root })
      }
    }
    for (const [old, t] of renewed) {
      const id = rootId(old.x / root, old.z / root)
      if (roots.get(id) !== old || (worker && jobs!.hopeless(t))) {
        jobs?.drop(t)
        renewed.delete(old)
        continue
      }
      const result = results.get(t)
      if (worker && !result) {
        if (!jobs!.has(t)) ask(t, { x: t.x, z: t.z, size: root })
        continue
      }
      results.delete(t)
      renewed.delete(old)
      release(old)
      ridges.hide(old.x, old.z, old.size)
      plantRoot(id, t, result)
    }
  }
  function plantRoot(id: number, t: Tile, result?: FinishedTile) {
    roots.set(id, t)
    build(t, result, true)
  }
  function stop() {
    landMoved.delete(recheck)
    discharge(worker)?.terminate()
    worker = undefined
    results.clear()
    crownResults.clear()
    brushResults.clear()
    visibleRaised.clear()
    for (const { pool } of terrainBuckets.values()) pool.dispose()
    terrainBuckets.clear()
    dirtyTerrainBuckets.clear()
    brushPool.dispose(brushMesh)
    solids.dispose()
    treelinePool.dispose(treelinePoints)
    treelineMat.dispose()
    material.removeEventListener('dispose', stop)
  }
  material.addEventListener('dispose', stop)
  if (worker) {
    worker.onerror = () => {
      discharge(worker)?.terminate()
      worker = undefined
      results.clear()
      crownResults.clear()
    brushResults.clear()
    }
    worker.onmessage = ({ data }: MessageEvent<FinishedTile>) => {
      const crownTile = crownJobs!.settle(data)
      if (crownTile && data.crowns) crownResults.set(crownTile, data.crowns)
      if (crownTile && data.brush !== undefined) brushResults.set(crownTile, data.brush)
      const tile = jobs!.settle(data)
      if (tile) results.set(tile, data)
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
        normal: geometry.getAttribute('normal').array as Float32Array,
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
  const heights = (t: Tile) => t.land ? t.land.pool.readAttr(t.land.handle, 'position') : null
  function shade(t: Tile, visible: boolean) {
    if (!visible) {
      // Below 128 m a square keeps the lowest mesh seen until its tile returns.
      if (t.ridge && t.size > 128) ridges.hide(t.x, t.z, t.size)
      t.ridge = undefined
      return
    }
    const next = t.morph ? 'blending' : 'own'
    if (t.ridge === next) return
    t.ridge = next
    t.drop = 0
    const positions = t.morph && t.parent && heights(t.parent)
    ridges.show(t.x, t.z, t.size, heights(t), positions ? { x: t.parent!.x, z: t.parent!.z, size: t.parent!.size, positions } : undefined)
  }
  // Tiles that came into sight or changed shape since the edges were last matched.
  const stirred = new Set<Tile>()
  /** Puts back the mesh as it was made, before anything takes its measure. */
  function unpin(t: Tile) {
    if (!t.plain || !t.land) return
    const { pool, handle, bucketKey } = t.land
    pool.writeAttr(handle, 'position', t.plain.position)
    pool.writeAttr(handle, 'normal', t.plain.normal)
    dirtyTerrainBuckets.add(bucketKey)
    t.plain = undefined
  }
  const whole = (t: Tile) => !t.children || !t.children.every(c => c.built)
  /** The tile on show across a side: as fine as this one or coarser. Finer ones lay their own edges on this. */
  function across(t: Tile, [ax, az]: readonly [number, number]) {
    const n = visibleLeaf(t.x + t.size / 2 + ax * (t.size / 2 + 1), t.z + t.size / 2 + az * (t.size / 2 + 1))
    return n && n.size >= t.size && n.land ? n : undefined
  }
  /** Every tile on show along the sides that is no coarser than this one. */
  function along(t: Tile, visit: (n: Tile) => void) {
    for (const [ax, az] of sides) {
      const px = t.x + t.size / 2 + ax * (t.size / 2 + 1), pz = t.z + t.size / 2 + az * (t.size / 2 + 1)
      let n = roots.get(rootId(Math.floor(px / root), Math.floor(pz / root)))
      while (n && n.size > t.size && !whole(n)) n = n.children![(px >= n.x + n.size / 2 ? 1 : 0) + (pz >= n.z + n.size / 2 ? 2 : 0)]
      if (!n || n.size > t.size) continue
      const down = (n: Tile) => {
        if (whole(n)) return visit(n)
        // Only the two that touch the side.
        for (const c of n.children!) if (ax ? (c.x > n.x) === ax < 0 : (c.z > n.z) === az < 0) down(c)
      }
      down(n)
    }
  }
  const pinned = { position: new Float32Array(3 * patchVerts), normal: new Float32Array(3 * patchVerts), drop: 0 }
  const sagging = new Float32Array(3 * patchVerts)
  /** Tiles whose edges are still to be matched, by size. */
  const unmatched = new Map<number, Set<Tile>>()
  for (let size = root; size >= 1; size /= 2) unmatched.set(size, new Set())
  const want = (t: Tile) => { if (t.land && t.shown) unmatched.get(t.size)!.add(t) }
  let matching = false
  /**
   * Matches the edges of whatever has stirred, coarse tiles first, for the finer ones lie on them.
   * What does not fit in the time goes on in the next frame.
   */
  function pinEdges(eye: T.Vector3, until: number) {
    for (const t of stirred) if (t.shown) {
      want(t)
      along(t, want)
    }
    stirred.clear()
    matching = true
    for (const level of unmatched.values()) for (const t of level) {
      if (performance.now() > until) return
      level.delete(t)
      if (!t.land || !t.shown) continue
      const { pool, handle, bucketKey } = t.land!
      const now = { position: pool.readAttr(handle, 'position'), normal: pool.readAttr(handle, 'normal') }
      const beside: (Beside | undefined)[] = sides.map(side => {
        const n = across(t, side)
        if (!n) return
        const { pool: from, handle: other } = n.land!, equal = n.size === t.size && !(from.readAttr(other, 'airfield')[2] > 0)
        // Four of one parent blend as one, all but a runway, so between them nothing parts.
        if (equal && n.parent && n.parent === t.parent) return
        return {
          x: n.x, z: n.z, size: n.size, equal,
          position: equal && n.plain ? n.plain.position : from.readAttr(other, 'position'),
          normal: equal && n.plain ? n.plain.normal : from.readAttr(other, 'normal'),
        }
      })
      // A runway keeps its level to the edge, and whatever lies beside comes to it.
      const field = pool.readAttr(handle, 'airfield')[2] > 0
      const most = field ? 0 : pin(t, t.plain ?? now, beside, pinned)
      // Less than a sixth of a pixel is left to the skirt, for the eye may yet come closer.
      const least = Math.max(0.01, 0.00015 * Math.max(distance(t, eye), Math.abs(eye.y - now.position[1])))
      if (most < least) {
        if (!t.plain) continue
        unpin(t)
      } else {
        let same = !!t.plain
        for (let k = 0; same && k < pinned.position.length; k++) same = Math.abs(pinned.position[k] - now.position[k]) < least / 2
        if (same) continue
        t.plain ??= { position: now.position.slice(), normal: now.normal.slice() }
        pool.writeAttr(handle, 'position', pinned.position)
        pool.writeAttr(handle, 'normal', pinned.normal)
        dirtyTerrainBuckets.add(bucketKey)
      }
      // A dropped edge may uncover what lies behind. Allow for more than this once, not for each step anew.
      if (t.plain && pinned.drop > (t.drop ?? 0)) {
        const drop = t.drop = 1.5 * pinned.drop + 1
        sagging.set(t.plain.position)
        for (const node of edgeNodes) sagging[3 * node + 1] -= drop
        const parent = t.morph && t.parent && heights(t.parent)
        ridges.show(t.x, t.z, t.size, sagging, parent ? { x: t.parent!.x, z: t.parent!.z, size: t.parent!.size, positions: parent } : undefined)
      }
      along(t, n => { if (n.size < t.size) want(n) })
    }
    matching = false
  }
  function setTileVisible(t: Tile, visible: boolean) {
    if (!!t.shown !== visible) {
      t.shown = visible
      if (visible) stirred.add(t)
      else unpin(t)
    }
    shade(t, visible)
    if (t.land && t.land.handle.visible !== visible) {
      t.land.pool.setVisible(t.land.handle, visible)
      dirtyTerrainBuckets.add(t.land.bucketKey)
    }
    if (t.water) {
      waterPool.setVisible(t.water, visible)
      if (t.raisedEdges) {
        if (visible) visibleRaised.add(t)
        else visibleRaised.delete(t)
      }
    }
  }
  function createMorph(t: Tile, fine: Tile) {
    unpin(t)
    if (fine.plain) stirred.add(fine)
    unpin(fine)
    const parent = t.land!, child = fine.land!
    const parentPos = parent.pool.readAttr(parent.handle, 'position')
    const childPos = child.pool.readAttr(child.handle, 'position')
    if (!needsTransition(childPos, parentPos, fine.size / cells)) return noopMorph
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
    const step = transition(parentGeo, childGeo, { size: t.size, left: fine.x > t.x ? 1 : 0, top: fine.z > t.z ? 1 : 0 })
    return (amount: number) => {
      const before = posAttr.version
      step(amount)
      if (posAttr.version !== before) {
        child.pool.writeAttr(child.handle, 'position', posBuf)
        child.pool.writeAttr(child.handle, 'normal', normBuf)
        dirtyTerrainBuckets.add(child.bucketKey)
        fine.plain = undefined
        stirred.add(fine)
      }
    }
  }
  function createDress(t: Tile, child: Tile) {
    const parent = t.land!, land = child.land!
    const read = (e: TerrainEntry): Dress => ({
      biome: e.pool.readAttr(e.handle, 'biome'), grove: e.pool.readAttr(e.handle, 'grove'), lie: e.pool.readAttr(e.handle, 'lie'),
    })
    const blend = dressing(read(parent), read(land), child.x > t.x ? 1 : 0, child.z > t.z ? 1 : 0, parent.handle.localIndices)
    if (!blend) return noopMorph
    return (amount: number) => {
      const worn = blend(amount)
      if (!worn) return
      for (const name of ['biome', 'grove', 'lie'] as const) land.pool.writeAttr(land.handle, name, worn[name])
    }
  }
  function build(t: Tile, result?: FinishedTile, visible = true, deferCrowns = false) {
    let landArrays: Record<string, Float32Array>
    let localIndices: Uint16Array
    let syncTile: T.BufferGeometry | undefined
    if (!result) t.surveyed = surveyed(t, true)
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
        lie: syncTile.getAttribute('lie').array as Float32Array,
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
    t.cliff = t.size === 32 && steepRock(landArrays.normal)
    t.coarse = lostRelief(landArrays.grove, t.size / cells)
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
    if (t.size === 2048 && !exteriorTile(t.x, t.z, t.size)) {
      const d = distance(t, last)
      if (result?.crowns) attachCrowns(t, result.crowns, d < groveVisibleRange)
      else if (!result && !deferCrowns && d < grovePrefetchRange) attachCrowns(t, tileGroves(t.x, t.z), d < groveVisibleRange)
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
      const { key, pool } = terrainBucket(t.x, t.z, t.size, folds(t, landArrays.position))
      t.land = { bucketKey: key, pool, handle: pool.add(landArrays, localIndices, visible) }
      dirtyTerrainBuckets.add(key)
    }
    syncTile?.dispose()
    if (result?.brush !== undefined) attachBrushPacked(t, result.brush)
    t.built = true
  }
  function release(t: Tile) {
    jobs?.drop(t)
    results.delete(t)
    crownJobs?.drop(t)
    brushResults.delete(t)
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
    t.shown = false
    t.plain = undefined
    stirred.delete(t)
    unmatched.get(t.size)!.delete(t)
    t.morph = undefined
    t.dress = undefined
    t.ridge = undefined
    t.built = false
  }
  function visibleLeaf(px: number, pz: number): Tile | undefined {
    let t = roots.get(rootId(Math.floor(px / root), Math.floor(pz / root)))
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
  let pendingTiles = 0, pendingGroves = 0, low = false, cut = -1
  function flushLand() {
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
  function update(p: T.Vector3, view?: T.Vector3) {
    // The finest rings are only a few metres wide.
    if (!pendingTiles && !pendingGroves && !moved && !renewed.size && last.distanceToSquared(p) < (low ? 2 : 36) && (cut === trenches.version || !low)) {
      if (matching) {
        pinEdges(p, performance.now() + 0.7)
        flushLand()
      }
      return
    }
    if (cut !== trenches.version) tread()
    cut = trenches.version
    const initial = !Number.isFinite(last.x)
    const jumped = !initial && last.distanceToSquared(p) > 48 ** 2
    last.copy(p)
    // In flight a few pieces are owed at a time. After a jump the whole land is, and until it comes far
    // ranges stand as flat facets, so take in more of what the worker has ready.
    const budget = performance.now() + (worker ? (pendingTiles > 120 ? 3 : 0.8) : 1.6)
    const height = Math.max(0, p.y - altitude(p.x, p.z))
    low = closeUp(0, height)
    // After a large move a coarse triangle can put a walking observer
    // underground. Cover both sides of a seam before the first draw.
    // Normal walking and low flight keep their asynchronous frame budget.
    const arrival = jumped && height < 12
    const footing = 8, foreground = 160
    pendingTiles = pendingGroves = 0
    let crownsCommitted = 0, brushCommitted = 0
    const queue: Tile[] = []
    let unsorted = false
    function visit(t: Tile, parentRange = Infinity) {
      const d = distance(t, p)
      // Far off a few steps change nothing. Look again once they might show.
      if (t.rested && d > restful(t.size) && t.above === parentRange && t.rested.distanceToSquared(p) < (0.003 * d) ** 2) return
      const owed = pendingTiles + pendingGroves, waiting = queue.length
      look(t, d, parentRange)
      if (pendingTiles + pendingGroves > owed || queue.length > waiting) t.rested = undefined
      else t.rested = (t.rested ?? new T.Vector3()).copy(p)
    }
    function look(t: Tile, d: number, parentRange: number) {
      if (t.size === 128 && d < 345 && t.brush === undefined && height < 340 && !exteriorTile(t.x, t.z, t.size)) {
        // A tile that was made far off comes without its brush. The worker sends that on.
        const ready = brushResults.get(t)
        if (ready !== undefined) {
          brushResults.delete(t)
          attachBrushPacked(t, ready)
        } else if (worker && !initial && !crownJobs!.hopeless(t)) {
          if (!crownJobs!.has(t) && !crownJobs!.send(t, { x: t.x, z: t.z, size: t.size, brushOnly: true })) pendingTiles++
        }
        // A slow traversal must still drain stationary brush work.
        else if (!initial && brushCommitted && performance.now() > budget) pendingTiles++
        else {
          attachBrushGeometry(t, groundBatch(t.x, t.z, t.size))
          brushCommitted++
        }
      }
      if (t.brush && d > 440) {
        // Left behind it would fill the pool, and packing that again stalls a frame.
        brushPool.remove(t.brush)
        t.brush = undefined
      }
      if (t.brush) brushPool.setVisible(t.brush, d < 295 && height < 520)
      if (t.size === 2048 && !exteriorTile(t.x, t.z, t.size)) {
        if (t.points === undefined && d < grovePrefetchRange) {
          const readyCrowns = crownResults.get(t)
          if (readyCrowns) {
            crownResults.delete(t)
            attachCrowns(t, readyCrowns, d < groveVisibleRange)
          } else if (worker && !initial) {
            const wanted = !crownJobs!.has(t) && !crownJobs!.hopeless(t)
            if (wanted && (jobs!.size + crownJobs!.size >= 10 ||
              !crownJobs!.send(t, { x: t.x, z: t.z, size: t.size, crownsOnly: true }))) pendingGroves++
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
      const skyline = t.size >= 1024
      const rugged = Math.min((skyline ? skylineRange : ruggedRange) * t.size, (t.coarse ?? 0) / (skyline ? skylineAngle : reliefAngle))
      // A child must finish blending into its parent before it splits, so
      // each level reaches at most 0.7 of the way out to the one above.
      const own = Math.max(baseRange * t.size, Math.min(rugged, parentRange * 0.7))
      t.above = parentRange
      const refine = (t.shoreline && refineShore(t.size, d, height, !!t.children)) ||
        trodden(t) ||
        (t.alpine && Math.max(d, height * 0.5) <= t.size * (t.children ? alpineRange * 1.12 : alpineRange))
      if (
        t.size <= (trodden(t) ? 1 : closeUp(d, height) ? 4 : t.cliff ? 16 : 32) || (t.size <= 128 && exteriorTile(t.x, t.z, t.size)) ||
        (!refine && Math.max(d, height * 0.5) > own * (t.children ? 1.156 : 1))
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
        parent: t,
      }))
      if (arrival && d <= footing && t.size > 32) {
        // Switch all four siblings together down to 2 m spacing. Leave
        // crowns, brush and the finer surface to their usual queues.
        for (const child of t.children) {
          if (child.built) continue
          const result = results.get(child)
          jobs?.drop(child)
          results.delete(child)
          build(child, result, false, true)
        }
      }
      const ready = t.children.every((c) => c.built)
      setTileVisible(t, !ready)
      if (!ready) {
        for (const child of t.children) if (!child.built && !jobs?.hopeless(child)) pendingTiles++
        t.order = viewOrder(d, t.x + size - p.x, t.z + size - p.z, view, foreground)
        queue.push(t)
        unsorted = true
        return
      }
      // Converge on the actual parent triangles before the handoff. The
      // inner threshold lies outside the next split, so transitions never
      // nest.
      const reach = Math.max(own, t.shoreline ? shoreRange * t.size : 0, t.alpine ? alpineRange * t.size : 0)
      const morphSize = reach / baseRange
      // Where the coarse mesh misses much, even a small tile grows out of it, or a cliff would change its ledges at a stroke.
      const least = (t.coarse ?? 0) > 0.012 * t.size ? 32 : 256
      const blend = t.size >= Math.min(least, 64) ? transitionWeight(d, height, morphSize) : 0
      const amount = t.size >= least ? blend : 0
      for (const child of t.children) {
        if (
          amount > 0 &&
          t.land &&
          child.land &&
          !child.land.pool.readAttr(child.land.handle, 'airfield')[2]
        ) {
          child.morph ??= createMorph(t, child)
        }
        child.morph?.(amount)
        if (amount === 0) child.morph = undefined
        if (blend > 0 && t.land && child.land) child.dress ??= createDress(t, child)
        child.dress?.(blend)
        if (blend === 0) child.dress = undefined
        visit(child, reach)
      }
    }
    try {
      for (const [id, t] of roots)
        if (distance(t, p) > horizon + 500) {
          release(t)
          ridges.hide(t.x, t.z, t.size)
          roots.delete(id)
        }
      renew()
      pendingTiles += renewed.size
      const a = Math.floor(p.x / root),
        b = Math.floor(p.z / root), bare: { id: number; t: Tile; d: number }[] = []
      for (let i = a - reachRoots; i <= a + reachRoots; i++)
        for (let j = b - reachRoots; j <= b + reachRoots; j++) {
          const id = rootId(i, j)
          if (roots.has(id)) continue
          const t: Tile = { x: i * root, z: j * root, size: root }, d = distance(t, p)
          if (d <= horizon) bare.push({ id, t, d })
        }
      // Where one is missing the cut side of the next stands open to view. In flight a few come in at a
      // time on the horizon. After a jump the whole land does, so lay it quickly, the nearest first.
      bare.sort((a, b) => a.d - b.d)
      const laid = performance.now() + (bare.length > 40 ? 6 : 0)
      bare.forEach(({ id, t, d }, k) => {
        if (!initial && k && !(arrival && d <= footing) && performance.now() > Math.max(budget, laid)) pendingTiles++
        else plantRoot(id, t)
      })
      roots.forEach((t) => visit(t))
      // Always make progress even if traversal consumed this frame's budget.
      let committed = 0
      while (queue.length) {
        // A visit puts more tiles on the end. Most turns it has not.
        if (unsorted) {
          queue.sort((a, b) => b.order! - a.order!)
          unsorted = false
        }
        const t = queue.pop()!
        for (const child of t.children!) {
          if (child.built) continue
          // The title screen renders once. Finish its foreground immediately.
          if (committed && (!initial || distance(t, p) > foreground) && performance.now() > budget) return
          const result = results.get(child)
          if (worker && !initial && !result) {
            // Land that cannot be worked out keeps its coarser parent.
            if (!jobs!.has(child) && !jobs!.hopeless(child)) {
              const { x, z, size } = child
              const brush = size === 128 && distance(child, p) < 430 && height < 420 && !exteriorTile(x, z, size)
              const crowns = size === 2048 && distance(child, p) < grovePrefetchRange && !exteriorTile(x, z, size)
              ask(child, { x, z, size, brush, crowns })
            }
            continue
          }
          results.delete(child)
          build(child, result, false)
          pendingTiles--
          committed++
        }
        if (t.children!.every((child) => child.built)) visit(t, t.above)
      }
    } finally {
      pinEdges(p, worker && !initial ? performance.now() + 0.7 : Infinity)
      // Count in-flight crown work once, including jobs that just moved
      // outside the prefetch range. Completion still needs a traversal.
      if (worker) pendingGroves += crownJobs!.size
      flushLand()
      // All world-space terrain pools share identity matrices (z=0 in Three's opaque sort).
      // Order them by the distance to their nearest side, so near valleys write depth before far ridges.
      for (const { pool, cx, cz, half } of terrainBuckets.values()) {
        if (!pool.mesh.visible) continue
        const near = Math.hypot(Math.max(0, Math.abs(cx - p.x) - half), Math.max(0, Math.abs(cz - p.z) - half))
        pool.mesh.renderOrder = landOrder + Math.min(19, near / 1000) * 0.04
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
