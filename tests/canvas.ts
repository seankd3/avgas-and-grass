import { vi } from 'vitest'

// Skip rasterization only. Build the production meshes, materials, hinges and batches.
export function canvasStub() {
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('document', {
    createElement() {
      const canvas = { width: 0, height: 0, getContext: () => ctx }
      const data = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
      const ctx: object = new Proxy({
        canvas, createImageData: data, getImageData: (_x: number, _y: number, w: number, h: number) => data(w, h),
      }, { get: (o, k) => Reflect.get(o, k) ?? (() => ({ addColorStop() {} })) })
      return canvas
    },
  })
}
