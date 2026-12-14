import * as T from 'three'
import { approach, barren, noise, random, smooth } from '../land'

export function canopy(x: number, z: number) {
  return (
    smooth(0.19, 0.56, noise(x / 138, z / 138) * 0.8 + noise(x / 41, z / 41) * 0.2) *
    (1 - smooth(10300, 15500, x) * smooth(1200, 6800, z))
  )
}

// Use the same gaps, burn perimeters, birch groves and treeline for the
// individual trees, projected crowns and the aerial view beyond them.
export function grove(x: number, z: number, y: number, shore: number, slope: number) {
  const high = smooth(135, 320 + noise(x / 145, z / 153) * 105, y)
  const patch = noise(x / 57, z / 44)
  const burn = smooth(0.76, 0.85, noise(x / 176 - 19, z / 215 + 6) * 0.77 + patch * 0.23)
  const birch = smooth(0.6, 0.79, noise(x / 84, z / 86)) * (1 - burn)
  // Moist alluvial benches support mixed stands even in open heath.
  const bench = smooth(14, 35, shore) * (1 - smooth(61, 146, shore))
  const thicket = smooth(0.22, 0.72, noise(x / 28 + 4, z / 23))
  const density =
    approach(x, z) || barren(x, z)
      ? 0
      : Math.max(
          canopy(x, z) * (0.16 + 0.82 * smooth(0.12, 0.81, patch)),
          bench * (0.13 + 0.81 * thicket),
        ) *
        (1 - high) *
        (1 - burn * 0.62) *
        smooth(12, 28, shore) *
        smooth(2.4, 5, y) *
        (1 - smooth(0.48, 0.85, slope))
  return { high, burn, birch, density }
}

// Tileable orthographic crown atlas. R holds the light-facing branches,
// G the projected shadow, B the conical crown height and A the coverage.
export function crownAtlas() {
  const size = 256,
    data = new Uint8Array(size * size * 4)
  const rng = random(14933)
  for (let i = 0; i < 1024; i++) {
    const x = Math.floor(rng() * size),
      z = Math.floor(rng() * size)
    const r = 2.5 + rng() * 2.6,
      light = 0.7 + rng() * 0.3
    for (let u = -5; u <= 16; u++)
      for (let v = -5; v <= 12; v++) {
        const k = 4 * (((x + u) & 255) + ((z + v) & 255) * size)
        const depth = 1 - (u - 7) ** 2 / 100 - (v - u * 0.58) ** 2 / (r * r)
        if (depth > 0) data[k + 1] = Math.max(data[k + 1], 255 * depth)
        const h = 1 - Math.sqrt(u * u + v * v) / (r * (0.69 + rng() * 0.34))
        if (h <= 0 || h * 255 < data[k + 2]) continue
        data[k] = 255 * light * Math.min(1, Math.max(0.09, 0.55 + h * 0.4 - (u + v * 0.58) * 0.16))
        data[k + 2] = 255 * h
        data[k + 3] = 255 * light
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
