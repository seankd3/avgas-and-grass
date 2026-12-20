import * as T from 'three'
import { expect, it } from 'vitest'
import { textureDigest } from '../../tests/texture-digest'
import { gloveFinish } from './hide'

it('preserves every byte of the seeded leather, roughness and relief maps', async () => {
  const material = gloveFinish()
  expect(material.vertexColors).toBe(true)
  // Digests of the original 512 x 512 bakes, including the seam and atlas edges.
  for (const [key, digest] of [
    ['map', '98f96b7e31d683741dd06b1dc2e3b5021ef00b58bff231b9634cb94d3e312d82'],
    ['roughnessMap', '68ae48a49bec066fe97394b5c611e10e0f7a17a3155573024d7456c81fd88662'],
    ['normalMap', 'e65f2184424ff12efbffcc0856e499dfaac1ad0c8fb05318e824e9175241527b'],
  ] as const) {
    const map = material[key]
    if (!(map instanceof T.DataTexture)) throw new Error(`Missing ${key} data texture`)
    expect([map.image.width, map.image.height]).toEqual([512, 512])
    expect([map.wrapS, map.wrapT]).toEqual([T.RepeatWrapping, T.ClampToEdgeWrapping])
    expect(await textureDigest(map), key).toBe(digest)
    map.dispose()
  }
  material.dispose()
})
