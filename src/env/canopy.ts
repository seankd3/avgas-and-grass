import * as T from 'three'
import { noise, random, smooth } from '../land'

export function canopy(x: number, z: number) {
  return (
    smooth(0.19, 0.56, noise(x / 138, z / 138) * 0.8 + noise(x / 41, z / 41) * 0.2) *
    (1 - smooth(10300, 15500, x) * smooth(1200, 6800, z))
  )
}

// A stand is a few related trees on the same patch of favourable ground.
// RG are the horizontal crown normal, B the highest bough, A neighbouring
// canopy height. No shadow direction is baked into the tile.
export function crownAtlas() {
  const size = 512, mask = size - 1
  const data = new Uint8Array(size * size * 4)
  const at = (x: number, z: number) => 4 * ((x & mask) + (z & mask) * size)
  const rng = random(14933)
  for (let i = 0; i < 512; i++) {
    const cx = rng() * size, cz = rng() * size
    const angle = rng() * Math.PI, c = Math.cos(angle), s = Math.sin(angle)
    const reach = 10 + 18 * rng(), width = reach * (0.3 + 0.55 * rng())
    const vigour = 0.68 + 0.32 * rng()
    for (let j = 0; j < 8; j++) {
      // One scattered tree per stand breaks up the edges of the openings.
      const u = (2 * rng() - 1) * reach, v = (2 * rng() - 1) * width
      const x = Math.floor(j ? cx + c * u - s * v : rng() * size)
      const z = Math.floor(j ? cz + s * u + c * v : rng() * size)
      const r = 3.4 + 4.4 * rng(), sr = Math.ceil(r)
      const peak = vigour * (0.72 + 0.28 * rng())
      const spread = 1 + 0.5 * rng()
      for (let b = -sr; b <= sr; b++)
        for (let a = -sr; a <= sr; a++) {
          const radius = Math.sqrt((a * c + b * s) ** 2 + ((b * c - a * s) * spread) ** 2)
          const h = 255 * peak * (1 - radius / (r * (0.82 + 0.18 * rng())))
          const k = at(x + a, z + b) + 2
          if (h > data[k]) data[k] = h
        }
    }
  }

  // Average the surrounding crowns over a 17-texel window. Rolling sums
  // wrap through both edges so clumps crossing a repeat have no seam.
  const rows = new Uint16Array(size * size)
  const height = (x: number, z: number) => data[at(x, z) + 2]
  const radius = 8, span = 2 * radius + 1
  for (let z = 0; z < size; z++) {
    let sum = 0
    for (let x = -radius; x < radius; x++) sum += height(x, z)
    for (let x = 0; x < size; x++) {
      sum += height(x + radius, z)
      rows[z * size + x] = sum
      sum -= height(x - radius, z)
    }
  }
  for (let x = 0; x < size; x++) {
    const row = (z: number) => rows[(z & mask) * size + x]
    let sum = 0
    for (let z = -radius; z < radius; z++) sum += row(z)
    for (let z = 0; z < size; z++) {
      sum += row(z + radius)
      const k = at(x, z)
      const dx = height(x - 1, z) - height(x + 1, z)
      const dz = height(x, z - 1) - height(x, z + 1)
      const gain = 127.5 / Math.sqrt(dx * dx + dz * dz + 72 * 72)
      data[k] = Math.round(127.5 + dx * gain)
      data[k + 1] = Math.round(127.5 + dz * gain)
      data[k + 3] = Math.min(255, 2.4 * sum / (span * span))
      sum -= row(z - radius)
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
