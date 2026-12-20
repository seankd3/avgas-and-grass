import * as T from 'three'
import { expect, it } from 'vitest'
import { textureDigest } from '../../tests/texture-digest'
import { surface } from './finishes'

// Digests of the original seeded tiles, including the wrapped relief edges.
for (const [name, expected] of [
  ['walnut', {
    map: '825add941a2ad5a71b7f15e0a5749ab8ae0afbc28e8a77a2233e745ffb139556',
    roughnessMap: 'fb0041695eb536194c1f6d20c2212949df0baad49052ab756bf15cc3204c6b7e',
    normalMap: '377f1f4e881689bc1d3e0257d401282c858f2a58fc5fc951e4bd0e567373bbb3',
  }],
  ['steel', {
    map: 'fe64cd3ba257eaf9f98730e81cc2fb6953ba782005400e07befc5dc33c8a1395',
    roughnessMap: 'bb8e7d3f99dc9cce806017ec0a8727cc2c8828bfed281a3e3d964d8885f95d6b',
    normalMap: '7c323d2592ecca4ac80908d32a01afda4c50514e45b02facf55dd14d589a496f',
  }],
] as const) {
  it(`preserves the seeded ${name} colour, roughness and normal maps`, async () => {
    const maps = surface(name === 'walnut')
    for (const key of ['map', 'roughnessMap', 'normalMap'] as const) {
      const tile = maps[key]
      expect([tile.image.width, tile.image.height]).toEqual([512, 256])
      expect([tile.wrapS, tile.wrapT]).toEqual([T.RepeatWrapping, T.RepeatWrapping])
      expect(await textureDigest(tile), key).toBe(expected[key])
      tile.dispose()
    }
  })
}
