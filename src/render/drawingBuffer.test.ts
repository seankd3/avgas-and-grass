import type { WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { sizeDrawingBuffer } from './drawingBuffer'

function fake(limit: number) {
  const domElement = { width: 0, height: 0 }
  const gl = {
    get drawingBufferWidth() { return Math.min(limit, domElement.width) },
    get drawingBufferHeight() { return Math.min(limit * 9 / 16, domElement.height) },
  }
  return {
    domElement,
    getContext: () => gl,
    setDrawingBufferSize(w: number, h: number, ratio: number) {
      domElement.width = Math.floor(w * ratio)
      domElement.height = Math.floor(h * ratio)
    },
  }
}

it('draws the whole picture into the buffer the browser actually grants', () => {
  const full = fake(4096), short = fake(960)
  sizeDrawingBuffer(full as unknown as WebGLRenderer, 1920, 1080, 1.6)
  expect(full.domElement).toEqual({ width: 3072, height: 1728 })
  sizeDrawingBuffer(short as unknown as WebGLRenderer, 1920, 1080, 1)
  expect(short.domElement).toEqual({ width: 960, height: 540 })
  // A context lost during the resize reports zero. Leave the request alone.
  const lost = fake(0)
  sizeDrawingBuffer(lost as unknown as WebGLRenderer, 1920, 1080, 1)
  expect(lost.domElement.width).toBe(1920)
})
