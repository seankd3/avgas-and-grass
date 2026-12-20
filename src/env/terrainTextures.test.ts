import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { textureDigest } from '../../tests/texture-digest'
import { jointMap } from './alpine/joints'
import { prepareTerrainTextures, type TerrainPixels } from './terrain'
import { groundRelief } from './tundra'

// Hash the original packed RGBA bytes so a change to a slope, contact rim or
// fracture anywhere in the repeat is visible without storing 9 MiB of fixtures.
const groundDigest = 'bc3da97fc0040377268f0cc675847830fcd4ec47ad6805726bee51cbd27af99d'
const jointDigest = '8d76af90ef4e528019b5bb83a1a60aa3203201a279fe606d679af0b2ae8be7af'

function checkTexture(map: T.DataTexture | T.DataArrayTexture, anisotropy: number) {
  expect(map.format).toBe(T.RGBAFormat)
  expect(map.type).toBe(T.UnsignedByteType)
  expect(map.colorSpace).toBe(T.NoColorSpace)
  expect(map.flipY).toBe(false)
  expect([map.wrapS, map.wrapT]).toEqual([T.RepeatWrapping, T.RepeatWrapping])
  expect(map.anisotropy).toBe(anisotropy)
  expect(map.generateMipmaps).toBe(true)
  expect(map.minFilter).toBe(T.LinearMipmapLinearFilter)
  expect(map.magFilter).toBe(T.LinearFilter)
  expect(map.version).toBeGreaterThan(0)
  return textureDigest(map)
}

it('preserves the packed litter and gravel layers and their sampling settings', async () => {
  const map = groundRelief()
  expect([map.image.width, map.image.height, map.image.depth]).toEqual([1024, 1024, 2])
  expect(await checkTexture(map, 8)).toBe(groundDigest)
  map.dispose()
})

it('preserves the packed rock joints and their sampling settings', async () => {
  const map = jointMap()
  expect([map.image.width, map.image.height]).toEqual([512, 512])
  expect(await checkTexture(map, 1)).toBe(jointDigest)
  map.dispose()
})

class TextureWorker {
  static current: TextureWorker
  constructor() { TextureWorker.current = this }
  terminate = vi.fn()
  onmessage!: (event: { data: TerrainPixels }) => void
  onerror!: (event: { preventDefault(): void }) => void
  onmessageerror!: () => void
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('transfers the exact packed bytes from the worker directly into the two scene textures', async () => {
  vi.stubGlobal('Worker', TextureWorker)
  const boot = new AbortController()
  const pending = prepareTerrainTextures(boot.signal)
  const worker = TextureWorker.current
  vi.stubGlobal('self', {
    postMessage(data: TerrainPixels, options: StructuredSerializeOptions) {
      const reply = structuredClone(data, options)
      expect(data.bed.byteLength).toBe(0)
      expect(data.joints.byteLength).toBe(0)
      worker.onmessage({ data: reply })
    },
  })
  await import('./terrain.worker')
  const pixels = await pending
  if (!pixels) throw new Error('Terrain worker fell back to a synchronous bake')
  const bed = groundRelief(pixels.bed), joints = jointMap(pixels.joints)
  expect(bed.image.data).toBe(pixels.bed)
  expect(joints.image.data).toBe(pixels.joints)
  expect(await checkTexture(bed, 8)).toBe(groundDigest)
  expect(await checkTexture(joints, 1)).toBe(jointDigest)
  bed.dispose()
  joints.dispose()
  boot.abort()
  expect(worker.terminate).toHaveBeenCalledTimes(1)
})

it.each(['abort', 'error', 'messageerror', 'incomplete', 'stall'])(
  'releases the terrain worker and falls back to synchronous generation on %s', async failure => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', TextureWorker)
    const boot = new AbortController()
    const pending = prepareTerrainTextures(boot.signal)
    const worker = TextureWorker.current
    if (failure === 'abort') boot.abort()
    if (failure === 'error') worker.onerror({ preventDefault() {} })
    if (failure === 'messageerror') worker.onmessageerror()
    if (failure === 'incomplete') worker.onmessage({ data: { bed: new Uint8Array(), joints: new Uint8Array() } })
    if (failure === 'stall') vi.runAllTimers()
    await expect(pending).resolves.toBeUndefined()
    boot.abort()
    expect(vi.getTimerCount()).toBe(0)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  },
)

it('keeps local generation available if workers are blocked', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw new Error('Worker blocked') } })
  await expect(prepareTerrainTextures(new AbortController().signal)).resolves.toBeUndefined()
})
