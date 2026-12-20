// @ts-ignore Node typings are omitted from the browser project.
import { createHash } from 'node:crypto'
import * as T from 'three'
import { expect, it } from 'vitest'
import { jointMap } from './alpine/joints'
import { groundRelief } from './tundra'

// Hash the original packed RGBA bytes so a change to a slope, contact rim or
// fracture anywhere in the repeat is visible without storing 9 MiB of fixtures.
function checkTexture(map: T.DataTexture | T.DataArrayTexture, anisotropy: number) {
  expect(map.image.data).toBeInstanceOf(Uint8Array)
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
  return createHash('sha256').update(map.image.data!).digest('hex')
}

it('preserves the packed litter and gravel layers and their sampling settings', () => {
  const map = groundRelief()
  expect([map.image.width, map.image.height, map.image.depth]).toEqual([1024, 1024, 2])
  expect(checkTexture(map, 8)).toBe('bc3da97fc0040377268f0cc675847830fcd4ec47ad6805726bee51cbd27af99d')
  map.dispose()
})

it('preserves the packed rock joints and their sampling settings', () => {
  const map = jointMap()
  expect([map.image.width, map.image.height]).toEqual([512, 512])
  expect(checkTexture(map, 1)).toBe('8d76af90ef4e528019b5bb83a1a60aa3203201a279fe606d679af0b2ae8be7af')
  map.dispose()
})
