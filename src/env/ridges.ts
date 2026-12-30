import * as T from 'three'
import { cells as nodes, row } from './patch'
import type { Box } from './parts'

/**
 * What the drawn land hides from the eye.
 *
 * Every 128 m square remembers a height that the land drawn there never drops
 * below. The land has no holes, so a line of sight that starts above it and is
 * lower than that height somewhere over the square has already met the ground.
 * March outward in each compass direction, keep the steepest such line, and
 * anything wholly below it further out cannot be seen.
 *
 * Every doubt is settled by drawing: squares without land end the march, an eye
 * near or under the ground turns the test off, and nothing nearby is tested.
 */
// The grid wraps, so it has to span all the land drawn at once: 60 km each way and a tile more.
const cell = 128, invCell = 1 / cell, side = 1024, sideShift = 10, wrap = side - 1
/** Metres the grid spans before it repeats. */
export const ridgeSpan = cell * side
const columns = 512, colMask = columns - 1, turn = columns / (2 * Math.PI)
/** Beyond the simulated close ground, whose relief is added on the graphics card. */
const nearest = 384, farthest = 24000
/** Cliff faces lean at most 8 m off the grid. This also covers the bulge of an arc. */
const lean = 12
/** Land under opaque water is not drawn, so it hides nothing but is no hole. */
export const drowned = -1e6

const radiiList: number[] = []
for (let r = nearest; r < farthest; r += Math.max(cell, r * 0.06)) radiiList.push(r)
const radii = Float64Array.from(radiiList)
const invRadii = Float64Array.from(radiiList, (r) => 1 / r)
const steps = radii.length
const stride = 64
const stepWithin = new Int16Array(Math.ceil(farthest / stride) + 1)
for (let i = 0; i < stepWithin.length; i++) {
  let k = -1
  while (k + 1 < steps && radii[k + 1] <= i * stride) k++
  stepWithin[i] = k
}
const edgeX = new Float64Array(columns + 1), edgeZ = new Float64Array(columns + 1)
for (let c = 0; c <= columns; c++) {
  edgeX[c] = Math.cos(c / turn - Math.PI)
  edgeZ[c] = Math.sin(c / turn - Math.PI)
}
const colLoX = new Float64Array(columns), colHiX = new Float64Array(columns)
const colLoZ = new Float64Array(columns), colHiZ = new Float64Array(columns)
for (let c = 0; c < columns; c++) {
  const ax = edgeX[c], az = edgeZ[c], bx = edgeX[c + 1], bz = edgeZ[c + 1]
  colLoX[c] = Math.min(ax, bx)
  colHiX[c] = Math.max(ax, bx)
  colLoZ[c] = Math.min(az, bz)
  colHiZ[c] = Math.max(az, bz)
}

export type Ridges = ReturnType<typeof ridgeHorizon>
export function ridgeHorizon() {
  const floors = new Float32Array(side * side).fill(-Infinity)
  // Sliding 2x2 minimum of floors: min2[j, i] = min over [j..j+1] x [i..i+1].
  // Covers any 2x2..4x4 query rectangle in 1 to 4 exact lookups with no inner loop.
  const min2 = new Float32Array(side * side).fill(-Infinity)
  // Steepest blocked line per direction, for everything up to each radius.
  const blocked = new Float32Array(columns * steps)
  const marched = new Uint32Array(columns)
  const marchedStep = new Int16Array(columns)
  const marchedTop = new Float32Array(columns)
  let epoch = 1, x = NaN, y = NaN, z = NaN, xLo = NaN, xHi = NaN, zLo = NaN, zHi = NaN, usable = false
  let clearAt: (x: number, y: number, z: number) => boolean = () => false

  function each(tx: number, tz: number, size: number, write: (at: number, u: number, v: number) => void) {
    const span = Math.max(1, size / cell)
    const i = Math.floor(tx / cell), j = Math.floor(tz / cell)
    for (let b = 0; b < span; b++) for (let a = 0; a < span; a++)
      write(((j + b) & wrap) * side + ((i + a) & wrap), (i + a) * cell, (j + b) * cell)
    // Refresh the 2x2 sliding minimums affected by [i..i+span-1] x [j..j+span-1].
    for (let b = -1; b < span; b++) {
      const r0 = ((j + b) & wrap) << sideShift
      const r1 = ((j + b + 1) & wrap) << sideShift
      for (let a = -1; a < span; a++) {
        const c0 = (i + a) & wrap
        const c1 = (i + a + 1) & wrap
        let m = floors[r0 + c0]
        const f1 = floors[r0 + c1], f2 = floors[r1 + c0], f3 = floors[r1 + c1]
        if (f1 < m) m = f1
        if (f2 < m) m = f2
        if (f3 < m) m = f3
        min2[r0 + c0] = m
      }
    }
    x = NaN
  }
  /** Lowest point of a tile's mesh over the square at u, v. */
  function lowest(positions: Float32Array, tx: number, tz: number, size: number, u: number, v: number) {
    const step = size / nodes
    const i0 = Math.max(0, Math.floor((u - tx) / step)), i1 = Math.min(nodes, Math.ceil((u + cell - tx) / step))
    const j0 = Math.max(0, Math.floor((v - tz) / step)), j1 = Math.min(nodes, Math.ceil((v + cell - tz) / step))
    let low = Infinity
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) low = Math.min(low, positions[(j * row + i) * 3 + 1])
    return low
  }
  function march(c: number, until: number) {
    let k: number, top: number
    if (marched[c] !== epoch) {
      marched[c] = epoch
      k = 0
      top = -Infinity
    } else {
      k = marchedStep[c]
      if (k > until) return
      top = marchedTop[c]
    }
    const loX = colLoX[c], hiX = colHiX[c], loZ = colLoZ[c], hiZ = colHiZ[c]
    const base = c * steps
    for (; k <= until; k++) {
      const r = radii[k]
      const i0 = Math.floor((xLo + r * loX) * invCell), i1 = Math.floor((xHi + r * hiX) * invCell)
      const j0 = Math.floor((zLo + r * loZ) * invCell), j1 = Math.floor((zHi + r * hiZ) * invCell)
      const di = i1 - i0, dj = j1 - j0
      const c0 = i0 & wrap, r0 = (j0 & wrap) << sideShift
      let low: number
      if (di === 0 && dj === 0) {
        low = floors[r0 + c0]
      } else if (di === 1 && dj === 1) {
        low = min2[r0 + c0]
      } else if (di >= 1 && di <= 3 && dj >= 1 && dj <= 3) {
        const c1 = (i1 - 1) & wrap, r1 = ((j1 - 1) & wrap) << sideShift
        low = min2[r0 + c0]
        if (di > 1) { const v = min2[r0 + c1]; if (v < low) low = v }
        if (dj > 1) {
          const v = min2[r1 + c0]; if (v < low) low = v
          if (di > 1) { const v2 = min2[r1 + c1]; if (v2 < low) low = v2 }
        }
      } else if (dj === 0 && di <= 3) {
        low = floors[r0 + c0]
        for (let i = i0 + 1; i <= i1; i++) { const v = floors[r0 + (i & wrap)]; if (v < low) low = v }
      } else if (di === 0 && dj <= 3) {
        low = floors[r0 + c0]
        for (let j = j0 + 1; j <= j1; j++) { const v = floors[((j & wrap) << sideShift) + c0]; if (v < low) low = v }
      } else {
        low = Infinity
        for (let j = j0; j <= j1; j++) {
          const rowOff = (j & wrap) << sideShift
          for (let i = i0; i <= i1; i++) {
            const floor = floors[rowOff + (i & wrap)]
            if (floor < low) low = floor
          }
        }
      }
      if (low === -Infinity) {
        for (; k < steps; k++) blocked[base + k] = top
        marchedStep[c] = steps
        marchedTop[c] = top
        return
      }
      const slope = (low - y) * invRadii[k]
      if (slope > top) top = slope
      blocked[base + k] = top
    }
    marchedStep[c] = k
    marchedTop[c] = top
  }
  function look(camera: T.Camera) {
    if (!(camera as T.PerspectiveCamera).isPerspectiveCamera) return false
    const e = camera.matrixWorld.elements
    if (e[12] !== x || e[13] !== y || e[14] !== z) {
      x = e[12]
      y = e[13]
      z = e[14]
      xLo = x - lean
      xHi = x + lean
      zLo = z - lean
      zHi = z + lean
      epoch++
      usable = clearAt(x, y, z)
    }
    return usable
  }
  return {
    /** Tells whether a point is clear above the drawn land. */
    set clear(test: typeof clearAt) {
      clearAt = test
      x = NaN
    },
    /** This tile's mesh is now the land here. While it blends, so is its parent's. */
    show(tx: number, tz: number, size: number, own: Float32Array | null, parent?: { x: number; z: number; size: number; positions: Float32Array }) {
      each(tx, tz, size, (at, u, v) => {
        let low = own ? lowest(own, tx, tz, size, u, v) : drowned
        if (own && parent) low = Math.min(low, lowest(parent.positions, parent.x, parent.z, parent.size, u, v))
        floors[at] = size < cell ? Math.min(floors[at], low) : low
      })
    },
    hide(tx: number, tz: number, size: number) {
      each(tx, tz, size, at => { floors[at] = -Infinity })
    },
    look,
    /** After `look`: whether everything in the box is out of sight. `up` allows for motion and height added while drawing. */
    hides(box: Box, up = 0, out = 0) {
      const x0 = box.x0 - out - x, x1 = box.x1 + out - x, z0 = box.z0 - out - z, z1 = box.z1 + out - z
      const nx = Math.max(x0, -x1, 0), nz = Math.max(z0, -z1, 0)
      const near = Math.sqrt(nx * nx + nz * nz)
      if (near < nearest) return false
      const step = stepWithin[Math.min(stepWithin.length - 1, Math.floor(near / stride))]
      if (step < 0) return false
      const rise = box.y1 + up - y
      const slope = rise > 0 ? rise / near : rise / Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1))
      // The box subtends less than half a turn: find its two outermost corners.
      let ax = x0, az = z0, bx = x0, bz = z0
      for (let k = 1; k < 4; k++) {
        const u = k & 1 ? x1 : x0, v = k & 2 ? z1 : z0
        if (ax * v - az * u < 0) { ax = u; az = v }
        if (bx * v - bz * u > 0) { bx = u; bz = v }
      }
      const first = Math.floor((Math.atan2(az, ax) + Math.PI) * turn - 1e-6)
      let last = Math.floor((Math.atan2(bz, bx) + Math.PI) * turn + 1e-6)
      if (last < first) last += columns
      for (let c = first; c <= last; c++) {
        const column = c & colMask
        if (marched[column] !== epoch || marchedStep[column] <= step) march(column, step)
        if (slope > blocked[column * steps + step] - 1e-4) return false
      }
      return true
    },
  }
}

const scenes = new WeakMap<T.Object3D, Ridges>()
/** One landscape per scene, shared by everything that stands on it. */
export function ridgesOf(scene: T.Object3D) {
  let ridges = scenes.get(scene)
  if (!ridges) scenes.set(scene, ridges = ridgeHorizon())
  return ridges
}

/** Skip an instanced group while the land hides it. Its box is in `userData.box`. */
export function behindRidges(mesh: T.InstancedMesh, up: number, out: number) {
  let count = 0
  mesh.onBeforeRender = (_, scene, camera) => {
    count = mesh.count
    const box = mesh.userData.box as Box | undefined, ridges = ridgesOf(scene)
    if (box && ridges.look(camera) && ridges.hides(box, up, out)) mesh.count = 0
  }
  mesh.onAfterRender = () => { mesh.count = count }
}
