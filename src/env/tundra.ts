import * as T from 'three'
import { clamp, random } from '../land'

// Overlapping cushions at two scales. The same field reads as frost-heaved
// hummocks at metre scale and as rounded gravel in the high-frequency layer.
// Wrap every stamp before differentiating, so the normals cross edges too.
export function groundRelief() {
  const size = 512
  const rng = random(24921)
  const bed = new Float32Array(size * size)
  const data = new Uint8Array(4 * bed.length)
  const at = (u: number, v: number) => (u & 511) + (v & 511) * size
  for (let i = 0; i < 9700; i++) {
    const x = Math.floor(rng() * size),
      y = Math.floor(rng() * size)
    const r = 2 + Math.floor(9 * rng() ** 3)
    const aspect = 0.68 + rng() * 1.5
    const height = (0.36 + 0.64 * rng()) * (0.5 + r * 0.05)
    const skew = rng() - 0.5
    for (let v = -r; v <= r; v++) {
      for (let u = -2 * r; u <= 2 * r; u++) {
        const f = 1 - (v * v + ((u + v * skew) * aspect) ** 2) / (r * r)
        if (f <= 0) continue
        const k = at(x + u, y + v)
        bed[k] = Math.max(bed[k], height * Math.sqrt(f))
      }
    }
  }
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const k = at(u, v)
      const dx = bed[at(u - 1, v)] - bed[at(u + 1, v)]
      const dz = bed[at(u, v - 1)] - bed[at(u, v + 1)]
      data[k * 4] = 255 * clamp(0.5 + dx)
      data[k * 4 + 1] = 255 * clamp(0.5 + dz)
      data[k * 4 + 2] = 255 * bed[k]
      data[k * 4 + 3] = 255 * clamp(0.26 + 0.54 * bed[k] + 0.25 * rng())
    }
  }
  const map = new T.DataTexture(data, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
