import * as T from 'three'

export type Draw = { object: T.Object3D; start: number; count: number }
const frustum = new T.Frustum(), matrix = new T.Matrix4()

/**
 * A stand-in for the graphics card. It takes uploads and draws the way three.js
 * issues them, keeps its own copy of every buffer, and counts the work.
 */
export function screen(multiDraw = true) {
  const buffers = new Map<T.BufferAttribute, { version: number; data: T.TypedArray }>()
  let draws: Draw[] = [], bytes = 0, current: T.Object3D
  function upload(attr: T.BufferAttribute) {
    const held = buffers.get(attr)
    if (held?.version === attr.version) return
    const { array } = attr, size = array.BYTES_PER_ELEMENT
    if (!held) {
      buffers.set(attr, { version: attr.version, data: array.slice() as T.TypedArray })
      bytes += array.length * size
    } else {
      held.version = attr.version
      const ranges = attr.updateRanges.length ? [...attr.updateRanges].sort((a, b) => a.start - b.start) : [{ start: 0, count: array.length }]
      let end = -1
      for (const { start, count } of ranges) {
        const from = Math.max(start, end)
        if (start + count <= from) continue
        held.data.set(array.subarray(from, start + count), from)
        bytes += (start + count - from) * size
        end = start + count
      }
      attr.clearUpdateRanges()
    }
    attr.onUploadCallback()
  }
  const draw = (start: number, count: number) => { if (count) draws.push({ object: current, start, count }) }
  const gl = {
    POINTS: 0, TRIANGLES: 4, UNSIGNED_INT: 5125,
    drawArrays: (_: number, start: number, count: number) => draw(start, count),
    drawElements: (_: number, count: number, _type: number, offset: number) => draw(offset / 4, count),
  }
  const multi = {
    multiDrawArraysWEBGL(_: number, starts: Int32Array, s: number, counts: Int32Array, c: number, n: number) {
      for (let k = 0; k < n; k++) draw(starts[s + k], counts[c + k])
    },
    multiDrawElementsWEBGL(_: number, counts: Int32Array, c: number, _type: number, offsets: Int32Array, o: number, n: number) {
      for (let k = 0; k < n; k++) draw(offsets[o + k] / 4, counts[c + k])
    },
  }
  const renderer = {
    getContext: () => gl, extensions: { get: () => multiDraw ? multi : null }, info: { update() {} },
    getRenderTarget: () => null, // Direct to the canvas, with no depth texture for the river to copy.
    getCurrentViewport: (v: T.Vector4) => v.set(0, 0, 1920, 1080),
  } as unknown as T.WebGLRenderer
  return {
    /** What the card holds for a buffer. */
    held: (attr: T.BufferAttribute) => buffers.get(attr)!.data,
    render(scene: T.Scene, camera: T.Camera, shadow = false) {
      draws = []
      bytes = 0
      camera.updateMatrixWorld()
      const seen = scene.children.filter((o): o is T.Mesh | T.Points => {
        if (!o.visible || !(o instanceof T.Mesh || o instanceof T.Points) || (shadow && !o.castShadow)) return false
        frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
        return !o.frustumCulled || frustum.intersectsObject(o)
      })
      for (const object of seen) {
        const { geometry } = object
        for (const attr of Object.values(geometry.attributes)) upload(attr as T.BufferAttribute)
        if (geometry.index) upload(geometry.index)
        current = object
        if (shadow) object.onBeforeShadow(renderer, scene, camera, camera, geometry, null as never, null as never)
        else object.onBeforeRender(renderer, scene, camera, geometry, null as never, null as never)
        // Three's default count is Infinity, meaning the rest of the buffer.
        // A render hook may also have narrowed the range for this camera.
        const { start, count } = geometry.drawRange
        const first = Math.max(0, start)
        const end = Math.min(start + count, geometry.index?.count ?? geometry.attributes.position?.count ?? 0)
        if (end > first) draw(first, end - first)
        if (shadow) object.onAfterShadow(renderer, scene, camera, camera, geometry, null as never, null as never)
        else object.onAfterRender(renderer, scene, camera, geometry, null as never, null as never)
      }
      return { draws, bytes, seen }
    },
  }
}
