import * as T from 'three'
import { expect, it } from 'vitest'
import { normalMapFromCanvas } from './materials'

function context(width: number, height: number, data: Uint8ClampedArray) {
  return { canvas: { width, height }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D
}

it('bakes wrapped and clamped normals from the original four neighboring heights', () => {
  for (const [w, h] of [[7, 5], [1, 4], [5, 1], [1, 1]]) {
    const data = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i * i * 5 + 37 * i) & 255)
    const c = context(w, h, data)
    for (const wrap of [true, false]) {
      for (const channel of [-1, 0, 1, 2, 3]) {
        const strength = channel === 0 ? -0.43 : 1.03
        const map = normalMapFromCanvas(c, strength, wrap, [2, 4], channel)
        const coord = (v: number, size: number) =>
          wrap ? (v + size) % size : Math.max(0, Math.min(size - 1, v))
        const height = (x: number, y: number) => {
          const i = (coord(y, h) * w + coord(x, w)) * 4
          return channel < 0
            ? data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
            : data[i + channel]
        }
        const expected = new Uint8Array(data.length)
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const dx = (height(x - 1, y) - height(x + 1, y)) * (strength / 255)
            const dy = (height(x, y + 1) - height(x, y - 1)) * (strength / 255)
            const k = 127.5 / Math.sqrt(dx * dx + dy * dy + 1)
            expected.set(
              [Math.round(127.5 + dx * k), Math.round(127.5 + dy * k), Math.round(127.5 + k), 255],
              4 * (y * w + x),
            )
          }
        }
        expect(map.image.data).toEqual(expected)
        expect([map.image.width, map.image.height]).toEqual([w, h])
        expect(map.wrapS).toBe(wrap ? T.RepeatWrapping : T.ClampToEdgeWrapping)
        expect(map.wrapT).toBe(map.wrapS)
        expect(map.repeat.toArray()).toEqual([2, 4])
        expect(map.flipY).toBe(true)
      }
    }
  }
})

it('keeps the tiny luminance difference that decides the center normal byte', () => {
  // Both neighbors would round to 128 in a single-precision height buffer.
  const data = new Uint8ClampedArray([128, 128, 128, 255, 0, 0, 0, 255, 121, 117, 203, 255])
  const map = normalMapFromCanvas(context(3, 1, data), 1.03, false, undefined, -1)
  expect(map.image.data!.slice(4, 8)).toEqual(new Uint8Array([127, 128, 255, 255]))
})
