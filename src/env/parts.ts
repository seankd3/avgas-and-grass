import * as T from 'three'
import { ridgesOf } from './ridges'

export type Box = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
/** One stretch of a shared buffer, and the space it fills. */
export type Part = {
  box: Box
  start: number
  count: number
  /** Elements at the front that every part draws before any part's remainder. */
  first: number
  visible: boolean
  /** Squared distance from the camera that last looked, when parts are drawn nearest first. */
  away?: number
}
/** Metres that shaders may push a vertex outside its box. */
export type Reach = { up: number; down: number; out: number }

export const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity })
export function fitBox(box: Box, positions: ArrayLike<number>, from = 0, to = positions.length) {
  box.x0 = box.y0 = box.z0 = Infinity
  box.x1 = box.y1 = box.z1 = -Infinity
  for (let k = from; k < to; k += 3) {
    const x = positions[k], y = positions[k + 1], z = positions[k + 2]
    if (x < box.x0) box.x0 = x
    if (x > box.x1) box.x1 = x
    if (y < box.y0) box.y0 = y
    if (y > box.y1) box.y1 = y
    if (z < box.z0) box.z0 = z
    if (z > box.z1) box.z1 = z
  }
}

const frustum = new T.Frustum(), matrix = new T.Matrix4()
const lens = new T.Matrix4(), stand = new T.Matrix4()
let sight: T.Camera | undefined
/** Dozens of meshes ask in turn for the same camera. Work its planes out once, and again when it has moved. */
function aim(camera: T.Camera) {
  if (sight === camera && lens.equals(camera.projectionMatrix) && stand.equals(camera.matrixWorldInverse)) return
  sight = camera
  lens.copy(camera.projectionMatrix)
  stand.copy(camera.matrixWorldInverse)
  frustum.setFromProjectionMatrix(matrix.multiplyMatrices(lens, stand), camera.coordinateSystem, camera.reversedDepth)
}
function outside({ x0, y0, z0, x1, y1, z1 }: Box, { up, down, out }: Reach) {
  for (let k = 0; k < 6; k++) {
    const { normal: n, constant } = frustum.planes[k]
    if (n.x * (n.x > 0 ? x1 + out : x0 - out) + n.y * (n.y > 0 ? y1 + up : y0 - down) + n.z * (n.z > 0 ? z1 + out : z0 - out) + constant < 0)
      return true
  }
  return false
}

/** Runs of buffer to draw. Neighbouring parts share one run. */
function runList() {
  let starts = new Int32Array(64), counts = new Int32Array(64), length = 0
  return {
    get starts() { return starts },
    get counts() { return counts },
    get length() { return length },
    clear() { length = 0 },
    add(start: number, count: number) {
      if (!count) return
      if (length && starts[length - 1] + counts[length - 1] === start) {
        counts[length - 1] += count
        return
      }
      if (length === starts.length) {
        const s = new Int32Array(length * 2), c = new Int32Array(length * 2)
        s.set(starts)
        c.set(counts)
        starts = s
        counts = c
      }
      starts[length] = start
      counts[length++] = count
    },
  }
}
type Runs = ReturnType<typeof runList>

function select(parts: Iterable<Part | undefined>, reach: Reach, runs: Runs, camera?: T.Camera, scene?: T.Object3D, nearFirst = false) {
  runs.clear()
  const ridges = scene && camera && ridgesOf(scene)
  const shaded = !!ridges && ridges.look(camera)
  if (camera) aim(camera)
  for (const part of parts) {
    if (!part?.visible || part.start < 0) continue
    if (camera && (outside(part.box, reach) || (shaded && ridges.hides(part.box, reach.up, reach.out)))) continue
    runs.add(part.start, part.first)
    seen.push(part)
  }
  // What stands in front goes down first, so nothing behind it is painted for nothing.
  if (camera && nearFirst) {
    const e = camera.matrixWorld.elements, x = e[12], y = e[13], z = e[14]
    for (const part of seen) {
      const { x0, y0, z0, x1, y1, z1 } = part.box
      part.away = Math.max(x0 - x, x - x1, 0) ** 2 + Math.max(y0 - y, y - y1, 0) ** 2 + Math.max(z0 - z, z - z1, 0) ** 2
    }
    seen.sort((a, b) => a.away! - b.away!)
  }
  for (const { start, count, first } of seen) runs.add(start + first, count - first)
  seen.length = 0
}
const seen: Part[] = []

const batches = new WeakMap<T.Object3D, Iterable<Part | undefined>>()
/** Every run an object could draw, whichever way the camera looks. */
export function drawnRuns(object: T.Object3D) {
  const runs = runList()
  select(batches.get(object) ?? [], { up: 0, down: 0, out: 0 }, runs)
  return Array.from({ length: runs.length }, (_, k) => ({ start: runs.starts[k], count: runs.counts[k] }))
}

/**
 * Draw only the parts this camera can see. The buffers never change for it:
 * three.js draws the first run, and one more call draws the others while its
 * program and buffers are still bound. `nearFirst` is for solid ground.
 */
export function drawParts(object: T.Mesh | T.Points, parts: Iterable<Part | undefined>, reach: Reach, nearFirst = false) {
  const runs = runList()
  batches.set(object, parts)
  const { onBeforeRender } = object
  let offsets = new Int32Array(0)
  function first() {
    if (runs.length) object.geometry.setDrawRange(runs.starts[0], runs.counts[0])
    else object.geometry.setDrawRange(0, 0)
  }
  function rest(renderer: T.WebGLRenderer) {
    const n = runs.length
    if (n < 2) return
    const gl = renderer.getContext() as WebGL2RenderingContext
    const mode = (object as T.Points).isPoints ? gl.POINTS : gl.TRIANGLES
    const { index } = object.geometry, { starts, counts } = runs
    const multi = renderer.extensions.get('WEBGL_multi_draw') as WEBGL_multi_draw | null
    if (index && offsets.length < n) offsets = new Int32Array(starts.length)
    let total = 0
    for (let k = 1; k < n; k++) {
      total += counts[k]
      if (index) offsets[k] = starts[k] * 4
      if (multi) continue
      if (index) gl.drawElements(mode, counts[k], gl.UNSIGNED_INT, offsets[k])
      else gl.drawArrays(mode, starts[k], counts[k])
    }
    if (multi && index) multi.multiDrawElementsWEBGL(mode, counts, 1, gl.UNSIGNED_INT, offsets, 1, n - 1)
    else if (multi) multi.multiDrawArraysWEBGL(mode, starts, 1, counts, 1, n - 1)
    renderer.info.update(total, mode, 1)
  }
  object.onBeforeRender = (...args) => {
    onBeforeRender.apply(object, args)
    select(parts, reach, runs, args[2], args[1], nearFirst)
    first()
  }
  object.onAfterRender = rest
  // A ridge hides nothing from the sun's own camera.
  object.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => {
    select(parts, reach, runs, shadowCamera)
    first()
  }
  object.onAfterShadow = rest
}
