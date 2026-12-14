import * as T from 'three'
import { noise, random, smooth } from '../land'

export function canopy(x: number, z: number) {
  return (
    smooth(0.19, 0.56, noise(x / 138, z / 138) * 0.8 + noise(x / 41, z / 41) * 0.2) *
    (1 - smooth(10300, 15500, x) * smooth(1200, 6800, z))
  )
}

// Tileable canopy. RG are the horizontal components of the crown normal,
// B the height of the highest bough and A the projected shade beneath it.
// Filter the normals with the colour so their contrast dies away at distance.
export function crownAtlas() {
  const size = 256,
    data = new Uint8Array(size * size * 4)
  data.fill(128)
  for (let k = 0; k < data.length; k += 4) data[k + 2] = data[k + 3] = 0
  const rng = random(14933)
  for (let i = 0; i < 1024; i++) {
    const x = Math.floor(rng() * size),
      z = Math.floor(rng() * size)
    const r = 3.2 + rng() * 2.2,
      peak = 0.72 + rng() * 0.28
    for (let u = -5; u <= 16; u++)
      for (let v = -5; v <= 12; v++) {
        const k = 4 * (((x + u) & 255) + ((z + v) & 255) * size)
        const depth = 1 - (u - 7) ** 2 / 100 - (v - u * 0.58) ** 2 / (r * r)
        if (depth > 0) data[k + 3] = Math.max(data[k + 3], 255 * depth)
        const h = peak * (1 - Math.sqrt(u * u + v * v) / (r * (0.79 + rng() * 0.29)))
        if (h <= 0 || h * 255 < data[k + 2]) continue
        data[k] = 128 + (115 * u) / r
        data[k + 1] = 128 + (115 * v) / r
        data[k + 2] = 255 * h
      }
  }
  const t = new T.DataTexture(data, size, size)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.generateMipmaps = true
  t.minFilter = T.LinearMipmapLinearFilter
  t.magFilter = T.LinearFilter
  t.needsUpdate = true
  return t
}
