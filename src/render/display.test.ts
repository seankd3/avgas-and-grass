import { expect, it, vi } from 'vitest'
import type { WebGLRenderer } from 'three'
import { physicalPixels, watchDisplay } from './display'
import { defaultQuality, quality } from './index'

it('keeps the highest preset and physical pixel grid, including fractional and high DPR', () => {
  expect(defaultQuality).toBe(quality.ultra)
  expect(physicalPixels(2160, 1.6, 2160)).toBe(3456)
  expect(physicalPixels(1350, 1.6)).toBe(2160)
  expect(physicalPixels(895, 1.25)).toBe(1119)
  expect(physicalPixels(895, 1.25, 1118)).toBe(1118)
  expect(physicalPixels(720, 3)).toBe(2160)
})

it('resizes on monitor moves even at fixed CSS size, then releases the listeners', () => {
  const display = { devicePixelRatio: 1 }
  const changes: EventTarget[] = []
  const disconnect = vi.fn()
  vi.stubGlobal('window', display)
  vi.stubGlobal('matchMedia', () => {
    const listener = new EventTarget()
    changes.push(listener)
    return listener
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect = disconnect
  })
  try {
    const buffers: number[][] = []
    const renderer = {
      setDrawingBufferSize(w: number, h: number, dpr: number) {
        buffers.push([Math.floor(w * dpr), Math.floor(h * dpr)])
      },
    } as WebGLRenderer
    const stop = watchDisplay(renderer, { clientWidth: 2160, clientHeight: 1350 } as HTMLElement, () => {})
    display.devicePixelRatio = 1.6
    changes[0].dispatchEvent(new Event('change'))
    stop()
    display.devicePixelRatio = 2
    changes[1].dispatchEvent(new Event('change'))
    expect(buffers).toEqual([[2160, 1350], [3456, 2160]])
    expect(disconnect).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
