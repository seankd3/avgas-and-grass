import { expect, it, vi } from 'vitest'
import type { WebGPURenderer } from 'three/webgpu'
import { cloudVolume } from '../weather/clouds'
import { uploadCloudMips } from './cloudMips'

it('fills all six nonzero cloud levels once per GPU allocation or version', () => {
  const map = cloudVolume()
  const writeTexture = vi.fn()
  const initTexture = vi.fn()
  let texture = { format: 'r8unorm', mipLevelCount: 7 }
  const renderer = {
    initTexture,
    backend: { device: { queue: { writeTexture } }, get: () => ({ texture }) },
  } as unknown as WebGPURenderer
  uploadCloudMips(renderer, map)
  uploadCloudMips(renderer, map)
  expect(initTexture).toHaveBeenCalledTimes(1)
  expect(writeTexture).toHaveBeenCalledTimes(6)
  for (let i = 1; i <= 6; i++) {
    const side = 64 >> i
    const [target, bytes, layout, size] = writeTexture.mock.calls[i - 1]
    expect(target).toEqual({ texture, mipLevel: i })
    expect(layout).toEqual({ bytesPerRow: side, rowsPerImage: side })
    expect(size).toEqual({ width: side, height: side, depthOrArrayLayers: side })
    expect(bytes).toHaveLength(side ** 3)
    expect(bytes.some((value: number) => value > 0)).toBe(true)
  }
  texture = { ...texture }
  uploadCloudMips(renderer, map)
  map.needsUpdate = true
  uploadCloudMips(renderer, map)
  expect(writeTexture).toHaveBeenCalledTimes(18)
  map.dispose()
})
