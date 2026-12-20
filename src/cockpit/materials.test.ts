import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { exteriorFinishes } from '../airframe/finish'
import { materials, normalMapFromCanvas } from './materials'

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

it('preserves the seeded cabin linings, enamel and wing fabric before adding wear', async () => {
  // Capture ImageData at the canvas boundary, before platform-specific path rasterization.
  const bases = new Map<object, ImageData>()
  vi.stubGlobal('document', {
    createElement() {
      const canvas = { width: 0, height: 0, getContext: () => ctx }
      const createImageData = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
      const ctx: object = new Proxy({
        canvas, createImageData,
        getImageData: () => createImageData(canvas.width, canvas.height),
        putImageData(image: ImageData) { bases.set(canvas, image) },
      }, { get: (o, k) => Reflect.get(o, k) ?? (() => ({ addColorStop() {} })) })
      return canvas
    },
  })
  try {
    const cabin = materials()
    const outside = exteriorFinishes(cabin)
    async function digest(map: T.Texture, size: number) {
      const canvas = map.image as HTMLCanvasElement
      expect([canvas.width, canvas.height]).toEqual([size, size])
      const data = bases.get(canvas)!.data
      const bytes = await crypto.subtle.digest('SHA-256', data)
      return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
    }
    expect(await digest(cabin.seat.map!, 512)).toBe('85d02ebe56cf77bf9a1a534ef7a6ec35e5e9ab07be696e2028b28959f3768f1c')
    expect(await digest(cabin.fabric.map!, 512)).toBe('4d4e3c630741a15be57568849aeebb02aa77df0090e39bde2eff6a67b6f00c8e')
    expect(await digest(outside.yellow.roughnessMap!, 512)).toBe('67a1f4e34f88f1b21829f037d04d09a11309998b1d31319d03d6cea52bf544ff')
    expect(await digest(outside.linen.roughnessMap!, 256)).toBe('a7d41041d4a85fac7eb23fb9f960da340f5b2e59ce75d3ccb902dad1cc1df024')
  } finally {
    vi.unstubAllGlobals()
  }
})
