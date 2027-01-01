import { brokenStems } from '../trees/broken'
import * as T from 'three'
import { stemHeight, stemLean, stemMatrix } from './flora/standForm'
import { canopyAt, landAt, region, workerName } from '../worldsim'
import { discharge, enlist, landMoved } from '../roam'
import { reflectLayer } from '../render/reflection'
import type { Obstacle, Obstacles } from '../world'
import type { Box } from './parts'
import { behindRidges } from './ridges'
import { viewOrder } from './viewOrder'
import { crownRing, StandCover } from './flora/standCover'
import { plainCrown } from './crowns'
import { plantPacked, size, STEM_STRIDE, crownRange } from './plant'
export { flyway, crownRange, size as plotSize } from './plant'

const rootSink = 0.28
const CELL_PLOTS = 3
const CELL_SIZE = size * CELL_PLOTS
const INITIAL_CAPACITY = 2048
const MAX_FREE_MESHES = 24
// The sprays of a crown fold away at 168 m (forest.ts).
const sprayRange = 190

type Plot = {
  arrived: number
  id: number
  cellId: number
  data: Float32Array
  count: number
  minY: number
  maxY: number
}

type SuperCell = {
  id: number
  ci: number
  cj: number
  plots: Map<number, Plot>
  totalTrees: number
  mesh: T.InstancedMesh | null
  capacity: number
  count: number
  rebuild: boolean
  pending: Plot[]
  minY: number
  maxY: number
  sphere: T.Sphere
  box: Box
}

function nextCapacity(needed: number) {
  let cap = INITIAL_CAPACITY
  while (cap < needed) cap *= 2
  return cap
}

/** Where the drawing of a broken tree waits, out of every range. */
export const felled = -1e5

export function streamStands(
  scene: T.Scene,
  obstacles: Obstacles,
  cards: T.BufferGeometry,
  far: T.Material,
  near: T.InstancedMesh[],
  cover = new StandCover(),
) {
  const plain = plainCrown(cards)
  const plots = new Map<number, Plot>()
  let changed = false
  const cells = new Map<number, SuperCell>()
  const dirtyCells = new Set<SuperCell>()
  const freeMeshes: T.InstancedMesh[] = []
  const uploaded = new WeakSet<T.BufferAttribute>()
  const tracked = new WeakSet<T.BufferAttribute>()
  function trackUpload(attr: T.BufferAttribute) {
    if (tracked.has(attr)) return
    tracked.add(attr)
    attr.onUpload(() => {
      uploaded.add(attr)
    })
  }
  const matrix = new T.Matrix4(),
    color = new T.Color()
  const key = (i: number, j: number) => i * 1024 + j
  const cellCoord = (n: number) => Math.floor(n / CELL_PLOTS)
  // Only the immediate neighbourhood participates in collisions. Prepare
  // outer stands on a bounded queue, consuming finished plots in update().
  let worker = typeof Worker === 'undefined' ? undefined :
    enlist(new Worker(new URL('./stands.worker.ts', import.meta.url), {
      type: 'module',
      name: workerName(),
    }))
  const waiting = new Set<number>()
  const ready = new Map<number, Float32Array>()
  if (worker) {
    worker.onmessage = ({ data }: MessageEvent<{ id: number; data: Float32Array; failed?: boolean }>) => {
      waiting.delete(data.id)
      if (!data.failed && !plots.has(data.id)) ready.set(data.id, data.data)
    }
    worker.onerror = () => {
      discharge(worker)?.terminate()
      worker = undefined
      next = 0
      waiting.clear()
    }
  }
  function createCellMesh(cap: number, sphere: T.Sphere) {
    const mesh = new T.InstancedMesh(cards, far, cap)
    mesh.renderOrder = 2
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.layers.enable(reflectLayer)
    mesh.boundingSphere = sphere
    mesh.count = 0
    // Allow for leaning crowns and their width.
    behindRidges(mesh, 8, 16)
    trackUpload(mesh.instanceMatrix)
    return mesh
  }
  function acquireMesh(needed: number, sphere: T.Sphere) {
    for (let k = freeMeshes.length - 1; k >= 0; k--) {
      if (freeMeshes[k].instanceMatrix.count >= needed) {
        const mesh = freeMeshes.splice(k, 1)[0]
        mesh.boundingSphere = sphere
        mesh.count = 0
        mesh.visible = true
        scene.add(mesh)
        return mesh
      }
    }
    const mesh = createCellMesh(nextCapacity(needed), sphere)
    scene.add(mesh)
    return mesh
  }
  function releaseMesh(mesh: T.InstancedMesh) {
    mesh.removeFromParent()
    mesh.count = 0
    if (freeMeshes.length < MAX_FREE_MESHES) {
      freeMeshes.push(mesh)
      return
    }
    // Keep the larger reusable capacities and dispose the smallest surplus mesh.
    let smallest = 0
    for (let k = 1; k < freeMeshes.length; k++) {
      if (freeMeshes[k].instanceMatrix.count < freeMeshes[smallest].instanceMatrix.count) smallest = k
    }
    if (mesh.instanceMatrix.count > freeMeshes[smallest].instanceMatrix.count) {
      freeMeshes[smallest].dispose()
      freeMeshes[smallest] = mesh
    } else {
      mesh.dispose()
    }
  }
  function updateCellSphere(cell: SuperCell) {
    const lo = Number.isFinite(cell.minY) ? cell.minY : 0
    const hi = Number.isFinite(cell.maxY) ? cell.maxY : 0
    cell.sphere.center.set(
      (cell.ci + 0.5) * CELL_SIZE,
      (lo + hi) * 0.5,
      (cell.cj + 0.5) * CELL_SIZE,
    )
    cell.sphere.radius = Math.hypot(CELL_SIZE * 0.5, CELL_SIZE * 0.5, (hi - lo) * 0.5 + 32)
    cell.box.y0 = lo
    cell.box.y1 = hi
    cell.mesh!.userData.box = cell.box
  }
  function writePlot(mesh: T.InstancedMesh, offset: number, data: Float32Array, count: number) {
    for (let k = 0; k < count; k++) {
      const b = k * STEM_STRIDE
      const x = data[b],
        y = data[b + 1],
        z = data[b + 2],
        h = data[b + 3],
        width = data[b + 4],
        id = data[b + 5],
        angle = data[b + 6],
        r = data[b + 7],
        g = data[b + 8]
      mesh.setMatrixAt(offset + k, stemMatrix(matrix, x, brokenStems.has(x, z) ? felled : y - rootSink, z, h, width, id, angle, false))
      mesh.setColorAt(offset + k, color.setRGB(id + angle / 8, r, g))
    }
    if (mesh.instanceColor) trackUpload(mesh.instanceColor)
  }
  function markRanges(mesh: T.InstancedMesh, start: number, count: number, clear: boolean) {
    if (count <= 0) return
    const mat = mesh.instanceMatrix
    if (uploaded.has(mat)) {
      if (clear) mat.clearUpdateRanges()
      mat.addUpdateRange(start * mat.itemSize, count * mat.itemSize)
      mat.needsUpdate = true
    }
    const col = mesh.instanceColor
    if (col && uploaded.has(col)) {
      if (clear) col.clearUpdateRanges()
      col.addUpdateRange(start * col.itemSize, count * col.itemSize)
      col.needsUpdate = true
    }
  }
  function flushCells() {
    if (!dirtyCells.size) return
    for (const cell of dirtyCells) {
      if (!cell.plots.size) {
        if (cell.mesh) {
          releaseMesh(cell.mesh)
          cell.mesh = null
          cell.capacity = cell.count = 0
        }
        cells.delete(cell.id)
        continue
      }
      const needed = cell.totalTrees
      if (needed === 0) {
        if (cell.mesh) {
          releaseMesh(cell.mesh)
          cell.mesh = null
          cell.capacity = cell.count = 0
        }
        cell.rebuild = false
        cell.pending.length = 0
        continue
      }
      let fresh = false
      if (!cell.mesh) {
        cell.mesh = acquireMesh(needed, cell.sphere)
        cell.capacity = cell.mesh.instanceMatrix.count
        cell.count = 0
        cell.rebuild = true
        fresh = true
      } else if (needed > cell.capacity) {
        cell.mesh.removeFromParent()
        cell.mesh.dispose()
        cell.mesh = createCellMesh(nextCapacity(needed), cell.sphere)
        scene.add(cell.mesh)
        cell.capacity = cell.mesh.instanceMatrix.count
        cell.count = 0
        cell.rebuild = true
        fresh = true
      }
      const mesh = cell.mesh
      if (cell.rebuild) {
        let offset = 0
        let minY = Infinity
        let maxY = -Infinity
        for (const plot of cell.plots.values()) {
          if (!plot.count) continue
          writePlot(mesh, offset, plot.data, plot.count)
          offset += plot.count
          if (plot.minY < minY) minY = plot.minY
          if (plot.maxY > maxY) maxY = plot.maxY
        }
        cell.count = mesh.count = offset
        cell.minY = minY
        cell.maxY = maxY
        updateCellSphere(cell)
        markRanges(mesh, 0, offset, true)
        if (fresh) visDirty = true
      } else if (cell.pending.length) {
        const start = cell.count
        let offset = start
        for (let k = 0; k < cell.pending.length; k++) {
          const plot = cell.pending[k]
          if (!plot.count) continue
          writePlot(mesh, offset, plot.data, plot.count)
          offset += plot.count
          if (plot.minY < cell.minY) cell.minY = plot.minY
          if (plot.maxY > cell.maxY) cell.maxY = plot.maxY
        }
        cell.count = mesh.count = offset
        updateCellSphere(cell)
        markRanges(mesh, start, offset - start, false)
      }
      cell.rebuild = false
      cell.pending.length = 0
    }
    dirtyCells.clear()
  }
  let maxWidth = 0
  function load(i: number, j: number, data: Float32Array, arrived: number) {
    const id = key(i, j)
    const ci = cellCoord(i),
      cj = cellCoord(j)
    const cellId = key(ci, cj)
    const count = data.length / STEM_STRIDE
    let minY = Infinity,
      maxY = -Infinity
    for (let k = 0; k < count; k++) {
      const b = k * STEM_STRIDE
      const y = data[b + 1]
      // Finalize the shared collision, shadow and render height once on
      // admission, for both worker replies and synchronous plots.
      data[b + 3] = stemHeight(y, data[b + 2], data[b + 5], data[b + 6], data[b + 3])
      const h = data[b + 3]
      maxWidth = Math.max(maxWidth, data[b + 4])
      if (y < minY) minY = y
      if (y + h > maxY) maxY = y + h
    }
    const plot: Plot = { id, cellId, data, count, minY, maxY, arrived }
    changed = true
    plots.set(id, plot)
    if (!count) return
    let cell = cells.get(cellId)
    if (!cell) {
      cell = {
        id: cellId,
        ci,
        cj,
        plots: new Map(),
        totalTrees: 0,
        mesh: null,
        capacity: 0,
        count: 0,
        rebuild: true,
        pending: [],
        minY: Infinity,
        maxY: -Infinity,
        sphere: new T.Sphere(),
        box: { x0: ci * CELL_SIZE, y0: 0, z0: cj * CELL_SIZE, x1: (ci + 1) * CELL_SIZE, y1: 0, z1: (cj + 1) * CELL_SIZE },
      }
      cells.set(cellId, cell)
    }
    cell.plots.set(id, plot)
    cell.totalTrees += count
    if (!cell.rebuild) cell.pending.push(plot)
    dirtyCells.add(cell)
    visDirty = true
  }
  // Off the detailed land no tree has a place to stand. Such plots wait for it to come.
  const surveyed = (i: number, j: number) => !region || !!landAt((i + 0.5) * size, (j + 0.5) * size)
  const again = () => { next = 0 }
  landMoved.add(again)
  cards.addEventListener('dispose', () => {
    landMoved.delete(again)
    plain.dispose()
    discharge(worker)?.terminate()
    for (const cell of cells.values()) {
      cell.mesh?.removeFromParent()
      cell.mesh?.dispose()
    }
    for (const mesh of freeMeshes) mesh.dispose()
    freeMeshes.length = 0
    cells.clear()
    dirtyCells.clear()
    plots.clear()
  })
  // Rapier's static broad phase is built once. Narrow-phase queries need only
  // test the few solid stems that overlap a wing, cockpit or walking player.
  const hitTree: Obstacle & { id: number; width: number; angle: number } = { x: 0, y: 0, z: 0, h: 0, w: 0, d: 0, id: 0, width: 0, angle: 0 }
  obstacles.nearby = (p, test, includeLean = false) => {
    // Lean is less than one crown diameter. Include roots across plot seams
    // for flight, retaining the 9 m root grid used by ground queries.
    const reach = 9 + (includeLean ? maxWidth : 0)
    for (let i = Math.floor((p.x - reach) / size); i <= Math.floor((p.x + reach) / size); i++)
      for (let j = Math.floor((p.z - reach) / size); j <= Math.floor((p.z + reach) / size); j++) {
        const plot = plots.get(key(i, j))
        if (!plot) continue
        const data = plot.data
        for (let b = 0; b < data.length; b += STEM_STRIDE) {
          const x = data[b],
            y = data[b + 1],
            z = data[b + 2],
            h = data[b + 3]
          const width = data[b + 4]
          const radius = includeLean ? 9 + width : 9
          if (
            Math.abs(p.x - x) > radius ||
            Math.abs(p.z - z) > radius ||
            p.y > y + h + 7 ||
            p.y < y - 7
          )
            continue
          if (brokenStems.has(x, z)) continue
          const core = data[b + 10]
          hitTree.x = x
          hitTree.y = y - rootSink
          hitTree.lean = stemLean(hitTree.y, z, width, data[b + 5], data[b + 6])
          hitTree.z = z
          hitTree.h = h
          hitTree.w = core
          hitTree.d = core
          hitTree.width = width
          hitTree.id = data[b + 5]
          hitTree.angle = data[b + 6]
          if (test(hitTree)) return true
        }
      }
    return false
  }
  const arrival = (x: number, z: number) => plots.get(key(x, z))?.arrived
  const offsets: { a: number; b: number; d: number; cost: number }[] = []
  const ring = crownRing, keep = (ring + 1) ** 2
  for (let a = -ring; a <= ring; a++)
    for (let b = -ring; b <= ring; b++) if (a * a + b * b <= ring * ring) offsets.push({ a, b, d: a * a + b * b, cost: 1 })
  offsets.sort((a, b) => a.d - b.d)
  const heading = new T.Vector2()
  function prioritize(p: T.Vector3, i: number, j: number, view?: T.Vector3) {
    const x = view?.x ?? 0, z = view?.z ?? 0
    // Leave the collision square and work already issued in place. Small
    // changes of aim between frames need no sort, nor does a settled view.
    if (next === offsets.length || (next && (x - heading.x) ** 2 + (z - heading.y) ** 2 < 0.2 ** 2)) return
    heading.set(x, z)
    const remaining = offsets.splice(Math.max(9, next))
    for (const off of remaining) {
      const u = i + off.a, v = j + off.b
      if (plots.has(key(u, v))) {
        off.d = 0
        continue
      }
      const cx = (u + .5) * size, cz = (v + .5) * size
      if (!next) {
        // Sample the four quarters once per plot crossing or new survey.
        // An open valley can wait up to twice as far as a forested slope.
        // Even empty plots must still arrive for shade and collision queries.
        const r = size / 4
        off.cost = 2 - .25 * (canopyAt(cx - r, cz - r) + canopyAt(cx + r, cz - r) +
          canopyAt(cx - r, cz + r) + canopyAt(cx + r, cz + r))
      }
      const dx = cx - p.x, dz = cz - p.z
      const d = Math.hypot(Math.max(0, Math.abs(dx) - size / 2), Math.max(0, Math.abs(dz) - size / 2))
      off.d = off.cost * viewOrder(d, dx, dz, view, 2 * size, 2)
    }
    remaining.sort((a, b) => a.d - b.d)
    offsets.push(...remaining)
  }
  let last = Infinity,
    next = 0,
    visDirty = true,
    visX = Infinity,
    visY = Infinity,
    visZ = Infinity
  return {
    cover,
    pending: () => offsets.length - next + waiting.size + ready.size + Number(cover.fading),
    stems: (i: number, j: number) => plots.get(key(i, j))?.data,
    update(p: T.Vector3, view?: T.Vector3) {
      const i = Math.floor(p.x / size),
        j = Math.floor(p.z / size)
      if (key(i, j) !== last) {
        last = key(i, j)
        next = 0
        for (const [id, plot] of plots) {
          const dx = Math.round((id - last) / 1024),
            dz = id - last - dx * 1024
          // A cell of plots leaves as one. Taking out its plots one by one would
          // write thousands of trees anew every few seconds of flight.
          const cx = CELL_PLOTS * cellCoord(i + dx) + 1 - i, cz = CELL_PLOTS * cellCoord(j + dz) + 1 - j
          if (Math.max(0, Math.abs(cx) - 1) ** 2 + Math.max(0, Math.abs(cz) - 1) ** 2 <= keep) continue
          plots.delete(id)
          if (plot.count) {
            const cell = cells.get(plot.cellId)
            if (cell && cell.plots.delete(id)) {
              cell.totalTrees -= plot.count
              cell.rebuild = true
              cell.pending.length = 0
              dirtyCells.add(cell)
            }
          }
        }
        visDirty = true
      }
      prioritize(p, i, j, view)
      const now = performance.now(), end = now + (worker ? 0.5 : 1.1)
      for (const [id, data] of ready) {
        ready.delete(id)
        const dx = Math.round((id - last) / 1024)
        const dz = id - last - dx * 1024
        if (dx * dx + dz * dz <= keep && !plots.has(id)) {
          load(i + dx, j + dz, data, now)
        }
        if (performance.now() >= end) break
      }
      // Attaching a plot can consume the whole frame allowance. Always
      // refill the bounded worker queue, even on those frames. Only the
      // nine collision plots must be made synchronously under load.
      while (next < offsets.length && (next < 9 || worker || performance.now() < end)) {
        const { a, b } = offsets[next]
        const id = key(i + a, j + b)
        if (!plots.has(id) && surveyed(i + a, j + b)) {
          if (next < 9 || !worker) {
            // A ready plot may have become a collision plot while the
            // normal attachment budget was spent on a different reply.
            const data = ready.get(id) ?? plantPacked(i + a, j + b)
            ready.delete(id)
            load(i + a, j + b, data, next < 9 ? -Infinity : now)
          } else if (!ready.has(id) && !waiting.has(id)) {
            if (waiting.size + ready.size >= 8) break
            waiting.add(id)
            worker.postMessage({ id, i: i + a, j: j + b })
          }
        }
        next++
      }
      cover.update(i, j, now, changed, arrival)
      changed = false
      flushCells()
      // Keep a buffer outside the shader fade. Returning across a plot edge
      // reuses the same matrices, and never draws a fully faded stand.
      // Hysteresis is 48 m, so skipping sweeps until the camera moves >8 m is exact.
      const mdx = p.x - visX,
        mdy = p.y - visY,
        mdz = p.z - visZ
      if (visDirty || mdx * mdx + mdy * mdy + mdz * mdz > 64) {
        visDirty = false
        visX = p.x
        visY = p.y
        visZ = p.z
        for (const cell of cells.values()) {
          const mesh = cell.mesh
          if (!mesh) continue
          const { center, radius } = cell.sphere
          const limit = crownRange + radius + (mesh.visible ? 48 : 0)
          const d = center.distanceTo(p)
          mesh.visible = d <= limit
          mesh.geometry = d - radius > sprayRange ? plain : cards
        }
      }
    },
    /** Redraw the cell that lost a tree or got one back. */
    fell(x: number, z: number) {
      const cell = cells.get(key(Math.floor(x / CELL_SIZE), Math.floor(z / CELL_SIZE)))
      if (!cell) return
      cell.rebuild = true
      cell.pending.length = 0
      dirtyCells.add(cell)
    },
    close(p: T.Vector3) {
      for (let i = Math.floor((p.x - 54) / size); i <= Math.floor((p.x + 54) / size); i++)
        for (let j = Math.floor((p.z - 54) / size); j <= Math.floor((p.z + 54) / size); j++) {
          const plot = plots.get(key(i, j))
          if (!plot) continue
          const data = plot.data
          for (let b = 0; b < data.length; b += STEM_STRIDE) {
            const x = data[b],
              y = data[b + 1],
              z = data[b + 2]
            if ((x - p.x) ** 2 + (z - p.z) ** 2 + (y - p.y) ** 2 > 54 ** 2 || brokenStems.has(x, z)) continue
            const h = data[b + 3],
              width = data[b + 4],
              id = data[b + 5],
              angle = data[b + 6]
            const mesh = near[id]
            if (mesh.count >= mesh.instanceMatrix.count) continue
            mesh.setColorAt(mesh.count, color.setRGB(data[b + 7], data[b + 8], data[b + 9]))
            mesh.setMatrixAt(mesh.count++, stemMatrix(matrix, x, y - rootSink, z, h, width, id, angle, true))
          }
        }
    },
  }
}
