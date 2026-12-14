import * as T from 'three'
import { altitude, watersheds, worldReady } from '../land'
import { reflectLayer } from '../render/reflection'
import { rootSize as root } from './alpine/horizon'
import { transition, transitionWeight } from './alpine/morph'
import { connectCrests } from './alpine/crest'
import { treeline } from './treeline'
import { row } from './patch'
import { terrainPatch, exteriorTile } from './perimeter'
import { groundBatch } from './groundBatch'
import type { FinishedTile, Packed } from './tiles.worker'
export { terrainPatch as patch } from './perimeter'

function unpack(data: Packed) {
  const geometry = new T.BufferGeometry()
  for (const [key, array, itemSize] of data.attributes)
    geometry.setAttribute(key, new T.BufferAttribute(array, itemSize))
  geometry.setIndex(new T.BufferAttribute(data.index, 1))
  geometry.boundingSphere = new T.Sphere(new T.Vector3().fromArray(data.center), data.radius)
  return geometry
}

type Tile = {
  x: number
  z: number
  size: number
  mesh?: T.Mesh
  points?: T.Points
  brush?: T.Mesh | null
  headwater?: boolean
  children?: Tile[]
  morph?: (amount: number) => void
}
const horizon = 15100
export function stream(
  scene: T.Scene,
  material: T.Material,
  atlas: T.Texture,
  attachWater: (tile: T.Mesh, water?: T.BufferGeometry | null) => void,
  brushMaterial: T.Material,
  recordRoot: (geometry: T.BufferGeometry) => void,
) {
  const silhouettes = treeline(atlas)
  const roots = new Map<number, Tile>()
  const last = new T.Vector3(Infinity, 0, 0)
  let worker = typeof Worker === 'undefined' ? undefined :
    new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module', name: worldReady ? 'world-sim' : '' })
  let sequence = 0
  const jobs = new Map<number, Tile>()
  const requested = new Map<Tile, number>()
  const results = new Map<Tile, FinishedTile>()
  function stop() {
    worker?.terminate()
    worker = undefined
    jobs.clear()
    requested.clear()
    results.clear()
    material.removeEventListener('dispose', stop)
  }
  material.addEventListener('dispose', stop)
  if (worker) {
    worker.onerror = stop
    worker.onmessage = ({ data }: MessageEvent<FinishedTile>) => {
      const tile = jobs.get(data.id)
      if (!tile) return
      jobs.delete(data.id)
      requested.delete(tile)
      results.set(tile, data)
    }
  }
  function attachBrush(t: Tile, geometry?: T.BufferGeometry) {
    if (!geometry) {
      t.brush = null
      return
    }
    t.brush = new T.Mesh(geometry, brushMaterial)
    t.brush.renderOrder = 2
    t.brush.visible = false
    t.brush.matrixAutoUpdate = false
    t.brush.matrixWorldAutoUpdate = false
    scene.add(t.brush)
  }
  function build(t: Tile, result?: FinishedTile) {
    t.mesh = new T.Mesh(result ? unpack(result.land) : terrainPatch(t.x, t.z, t.size), material)
    if (t.size === root) recordRoot(t.mesh.geometry)
    if (t.size <= 1024) connectCrests(t.mesh.geometry, t.size)
    t.mesh.receiveShadow = true
    t.mesh.renderOrder = 1
    t.mesh.layers.enable(reflectLayer)
    t.mesh.matrixAutoUpdate = false
    t.mesh.matrixWorldAutoUpdate = false
    // A coarse tile can bridge both banks of a narrow creek. Keep at
    // least two samples across the meltwater threads on approach.
    if (
      t.size >= 256 &&
      t.size <= 2048 &&
      watersheds.some(
        (w) =>
          t.z < w.join &&
          t.z + t.size > Math.min(w.main.z, w.fork.z) - 350 &&
          Math.abs(t.x + t.size / 2 - w.center) < t.size / 2 + 1320,
      )
    ) {
      const b = t.mesh.geometry.getAttribute('biome')
      for (let k = 0; k < row * row; k++)
        if (Math.abs(b.getX(k)) < t.size * 0.14) {
          t.headwater = true
          break
        }
    }
    if (t.size === 1024 && !exteriorTile(t.x, t.z, t.size)) {
      t.points = silhouettes(t.x, t.z, result?.crowns)
      if (t.points) {
        t.points.layers.enable(reflectLayer)
        t.points.matrixAutoUpdate = false
        t.points.matrixWorldAutoUpdate = false
        scene.add(t.points)
      }
    }
    // Three reuses a single childadded event. A nested add during that
    // dispatch would clear event.child before weather can bind the tile.
    attachWater(t.mesh, result ? (result.water ? unpack(result.water) : null) : undefined)
    // A fully submerged tile has an opaque water child covering every
    // triangle. Cull only the bed, keeping its child and LOD owner active.
    if (t.mesh.children.length) {
      const ground = t.mesh.geometry.getAttribute('position')
      let submerged = true
      for (let k = 0; k < row * row; k++)
        if (ground.getY(k) >= -0.24) {
          submerged = false
          break
        }
      if (submerged) t.mesh.layers.disableAll()
    }
    if (result?.brush !== undefined) attachBrush(t, result.brush ? unpack(result.brush) : undefined)
    scene.add(t.mesh)
  }
  function release(t: Tile) {
    const id = requested.get(t)
    if (id !== undefined) jobs.delete(id)
    requested.delete(t)
    results.delete(t)
    t.children?.forEach(release)
    if (t.brush) {
      scene.remove(t.brush)
      t.brush.geometry.dispose()
    }
    if (t.points) {
      scene.remove(t.points)
      t.points.geometry.dispose()
    }
    if (t.mesh) {
      scene.remove(t.mesh)
      t.mesh.geometry.dispose()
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
  let pending = false
  return (p: T.Vector3) => {
    if (!pending && last.distanceToSquared(p) < 36) return
    const initial = !Number.isFinite(last.x)
    last.copy(p)
    const budget = performance.now() + (worker ? 0.8 : 1.6)
    const height = Math.max(0, p.y - altitude(p.x, p.z))
    pending = false
    const queue: Tile[] = []
    function visit(t: Tile) {
      const d = distance(t, p)
      if (t.size === 128 && d < 294 && t.brush === undefined && height < 305 && !exteriorTile(t.x, t.z, t.size)) {
        if (!initial && performance.now() > budget) pending = true
        else attachBrush(t, groundBatch(t.x, t.z, t.size))
      }
      if (t.brush) t.brush.visible = d < 228 && height < 490
      const refine = t.headwater && d < (t.children ? 2350 : 2100)
      if (
        t.size <= 32 || (t.size <= 128 && exteriorTile(t.x, t.z, t.size)) ||
        (!refine && Math.max(d, height * 0.5) > t.size * (t.children ? 1.48 : 1.28))
      ) {
        t.children?.forEach(release)
        t.children = undefined
        t.mesh!.visible = true
        return
      }
      const size = t.size / 2
      t.children ??= [0, 1, 2, 3].map((i) => ({
        x: t.x + (i % 2) * size,
        z: t.z + (i >> 1) * size,
        size,
      }))
      const ready = t.children.every((c) => c.mesh)
      t.mesh!.visible = !ready
      if (!ready) {
        queue.push(t)
        return
      }
      // Converge on the actual parent triangles before the handoff. The
      // inner threshold lies outside the next split, so transitions never
      // nest. Leave the specially refined meltwater channels untouched.
      const amount = !t.headwater && t.size >= 256 ? transitionWeight(d, height, t.size) : 0
      for (const child of t.children) {
        if (amount > 0 && !child.headwater && !child.mesh!.geometry.getAttribute('airfield').getZ(0))
          child.morph ??= transition(t.mesh!.geometry, child.mesh!.geometry)
        child.morph?.(amount)
        if (amount === 0) child.morph = undefined
        visit(child)
      }
    }
    for (const [id, t] of roots)
      if (distance(t, p) > horizon + 500) {
        release(t)
        roots.delete(id)
      }
    const a = Math.floor(p.x / root),
      b = Math.floor(p.z / root)
    for (let i = a - 4; i <= a + 4; i++)
      for (let j = b - 4; j <= b + 4; j++) {
        const id = i * 128 + j
        const t = { x: i * root, z: j * root, size: root }
        if (roots.has(id) || distance(t, p) > horizon) continue
        if (!initial && performance.now() > budget) {
          pending = true
          continue
        }
        roots.set(id, t)
        build(t)
      }
    roots.forEach(visit)
    // Always make progress even if traversal consumed this frame's budget.
    let committed = 0
    while (queue.length) {
      queue.sort((a, b) => distance(b, p) - distance(a, p))
      const t = queue.pop()!
      for (const child of t.children!) {
        if (child.mesh) continue
        // The title screen renders once. Finish its foreground immediately.
        if (committed && (!initial || distance(t, p) > 160) && performance.now() > budget) {
          pending = true
          return
        }
        const result = results.get(child)
        if (worker && !initial && !result) {
          pending = true
          if (!requested.has(child) && jobs.size < 8) {
            const id = ++sequence
            jobs.set(id, child)
            requested.set(child, id)
            const { x, z, size } = child
            const brush = size === 128 && distance(child, p) < 410 && height < 400 && !exteriorTile(x, z, size)
            worker.postMessage({ id, x, z, size, brush })
          }
          continue
        }
        results.delete(child)
        build(child, result)
        committed++
        child.mesh!.visible = false
      }
      if (t.children!.every(child => child.mesh)) visit(t)
    }
  }
}
