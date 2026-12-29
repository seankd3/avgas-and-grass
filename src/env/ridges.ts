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
const cell = 128, side = 2048, wrap = side - 1
/** Metres the grid spans before it repeats. */
export const ridgeSpan = cell * side
const columns = 512, turn = columns / (2 * Math.PI)
/** Beyond the simulated close ground, whose relief is added on the graphics card. */
const nearest = 384, farthest = 24000
/** Cliff faces lean at most 8 m off the grid. This also covers the bulge of an arc. */
const lean = 12
/**
 * One march serves every eye this near to where it was made, m, so a moving airplane marches every
 * few frames. Moving the eye by some step is moving the land and the box by the opposite one, so
 * both are taken this much larger.
 */
const slack = 4
/** Land under opaque water is not drawn, so it hides nothing but is no hole. */
export const drowned = -1e6

const radii: number[] = []
for (let r = nearest; r < farthest; r += Math.max(cell, r * 0.06)) radii.push(r)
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

export type Ridges = ReturnType<typeof ridgeHorizon>
export function ridgeHorizon() {
  const floors = new Float32Array(side * side).fill(-Infinity)
  // Steepest blocked line per direction, for everything up to each radius.
  const blocked = new Float32Array(columns * steps)
  const marched = new Uint32Array(columns)
  // The eye now, and the spot the marches were made from.
  let ex = NaN, ey = NaN, ez = NaN, usable = false
  let epoch = 1, x = NaN, y = NaN, z = NaN
  let clearAt: (x: number, y: number, z: number) => boolean = () => false

  function each(tx: number, tz: number, size: number, write: (at: number, u: number, v: number) => void) {
    const span = Math.max(1, size / cell)
    const i = Math.floor(tx / cell), j = Math.floor(tz / cell)
    for (let b = 0; b < span; b++) for (let a = 0; a < span; a++)
      write(((j + b) & wrap) * side + ((i + a) & wrap), (i + a) * cell, (j + b) * cell)
    ex = x = NaN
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
  function march(c: number) {
    marched[c] = epoch
    const ax = edgeX[c], az = edgeZ[c], bx = edgeX[c + 1], bz = edgeZ[c + 1]
    const loX = Math.min(ax, bx), hiX = Math.max(ax, bx), loZ = Math.min(az, bz), hiZ = Math.max(az, bz)
    let top = -Infinity, k = 0
    for (; k < steps; k++) {
      const r = radii[k]
      const i0 = Math.floor((x + r * loX - lean - slack) / cell), i1 = Math.floor((x + r * hiX + lean + slack) / cell)
      const j0 = Math.floor((z + r * loZ - lean - slack) / cell), j1 = Math.floor((z + r * hiZ + lean + slack) / cell)
      let low = Infinity
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const floor = floors[(j & wrap) * side + (i & wrap)]
        if (floor < low) low = floor
      }
      if (low === -Infinity) break
      const over = low - y - slack, slope = over / (over > 0 ? r + slack : r - slack)
      if (slope > top) top = slope
      blocked[c * steps + k] = top
    }
    for (; k < steps; k++) blocked[c * steps + k] = top
  }
  function look(camera: T.Camera) {
    if (!(camera as T.PerspectiveCamera).isPerspectiveCamera) return false
    const e = camera.matrixWorld.elements
    if (e[12] !== ex || e[13] !== ey || e[14] !== ez) {
      ex = e[12]
      ey = e[13]
      ez = e[14]
      usable = clearAt(ex, ey, ez)
      if (usable && !(Math.hypot(ex - x, ey - y, ez - z) <= slack)) {
        x = ex
        y = ey
        z = ez
        epoch++
      }
    }
    return usable
  }
  return {
    /** Tells whether a point is clear above the drawn land. */
    set clear(test: typeof clearAt) {
      clearAt = test
      ex = x = NaN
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
      const wide = out + slack
      const x0 = box.x0 - wide - x, x1 = box.x1 + wide - x, z0 = box.z0 - wide - z, z1 = box.z1 + wide - z
      const nx = Math.max(x0, -x1, 0), nz = Math.max(z0, -z1, 0)
      const near = Math.sqrt(nx * nx + nz * nz)
      if (near < nearest) return false
      const step = stepWithin[Math.min(stepWithin.length - 1, Math.floor(near / stride))]
      if (step < 0) return false
      const rise = box.y1 + up + slack - y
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
        const column = (c + columns) % columns
        if (marched[column] !== epoch) march(column)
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
