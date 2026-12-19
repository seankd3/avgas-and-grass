import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'

const size = 1024
const at = (x: number, y: number) => (x & (size - 1)) + (y & (size - 1)) * size

// A periodic cloud of fine particles. Keep large changes in colour and
// drainage in world space so there's no distinctive patch in the repeat.
function fines(rng: () => number) {
  const dust = new Float32Array(size * size)
  for (let pitch = 32; pitch >= 2; pitch /= 2) {
    const n = size / pitch
    const grid = Float32Array.from({ length: n * n }, () => rng() - 0.5)
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y / pitch) * n
      const next = (row + n) % grid.length
      const fy = smooth(0, pitch, y % pitch)
      for (let x = 0; x < size; x++) {
        const i = Math.floor(x / pitch), j = (i + 1) % n
        const fx = smooth(0, pitch, x % pitch)
        dust[y * size + x] += blend(
          blend(grid[row + i], grid[row + j], fx),
          blend(grid[next + i], grid[next + j], fx), fy,
        )
      }
    }
  }
  return dust
}

// Two 2 m squares. RG are signed height differences, B combines relief
// with diffuse value and contact shade, A is warm/cool mineral or litter
// tint. Linear mip filtering averages slopes and colour together.
export function groundRelief() {
  const rng = random(24921)
  const count = size * size
  const data = new Uint8ClampedArray(8 * count)
  const height = new Float32Array(count)
  const dust = fines(rng)
  for (const gravel of [false, true]) {
    const start = gravel ? 4 * count : 0
    const base = gravel ? 40 : 47
    const gain = gravel ? 47 : 77
    for (let i = 0; i < count; i++) {
      const k = start + 4 * i
      const fleck = rng() - 0.5
      const fibre = dust[i] + fleck
      height[i] = gravel ? fibre * 0.16 : fibre * 0.37
      data[k + 2] = 126 + (gravel ? 34 * fibre + 47 * fleck : 65 * fibre + 36 * fleck)
      data[k + 3] = gravel ? 135 - 12 * fibre : 124 - 46 * fibre
    }

    // Faceted crushed aggregate in a bed of fines, or tapered spruce
    // needles and folded birch leaves. Stamp a narrow dark contact rim.
    const stamps = gravel ? 31000 : 13400
    for (let i = 0; i < stamps; i++) {
      const x = Math.floor(rng() * size), y = Math.floor(rng() * size)
      const needle = !gravel && rng() < 0.948
      const length = gravel ? 1.1 + 12 * rng() ** 12 : needle ? 3 + rng() * 6 : 7 + rng() * 11
      const width = needle ? 0.54 + rng() * 0.61 : length * (0.3 + 0.57 * rng())
      const angle = Math.PI * rng(), c = Math.cos(angle), s = Math.sin(angle)
      const skew = rng() - 0.5
      const value = gravel ? 52 + 182 * rng() : 80 + 153 * rng()
      const tint = gravel ? 23 + 207 * rng() : 158 + 97 * rng()
      const rise = gravel ? 0.18 + length * (0.11 + rng() * 0.15) : needle ? 0.44 : 0.91
      const rx = Math.ceil(Math.abs(c) * length + Math.abs(s) * width + 1)
      const ry = Math.ceil(Math.abs(s) * length + Math.abs(c) * width + 1)
      for (let v = -ry; v <= ry; v++) {
        for (let u = -rx; u <= rx; u++) {
          const a = (c * u + s * v) / length, b = (c * v - s * u) / width
          const d = gravel
            ? Math.max(Math.abs(a + skew * b), Math.abs(b), 0.71 * Math.abs(a - b), 0.77 * Math.abs(a + b))
            : Math.max(Math.abs(a), Math.abs(b + skew * a * a) + a * a * (needle ? 0.31 : 0.91))
          const edge = (1 - d) * width
          if (edge < -1) continue
          const index = at(x + u, y + v)
          const k = start + 4 * index
          const cover = clamp(edge + 0.45)
          const face = gravel ? Math.min(1, 2.1 * (1 - d)) : 1 - Math.abs(b) * 0.62
          // A raised midrib and a curled, scalloped edge on fallen birch leaves.
          const leaf = !gravel && !needle
          const rib = leaf && Math.abs(b) * width < 0.65 ? 38 : 0
          const curl = leaf ? b * b * (0.47 + 0.17 * Math.sin(19 * a)) : 0
          const shade = 1 - 0.39 * (1 - Math.abs(Math.min(0, edge)))
          data[k + 2] = blend(data[k + 2] * shade, value * (0.78 + 0.32 * face) + 23 * dust[index] + rib, cover)
          data[k + 3] = blend(data[k + 3], tint, cover)
          height[index] = blend(height[index], rise * face + curl + rib * 0.009 + 0.09 * dust[index], cover)
        }
      }
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = at(x, y)
        const k = start + 4 * index
        data[k] = 127.5 + 102 * (height[at(x - 1, y)] - height[at(x + 1, y)])
        data[k + 1] = 127.5 + 102 * (height[at(x, y - 1)] - height[at(x, y + 1)])
        // Keep contact rims dark but lift even dark aggregate above the
        // fines. Reuse the slope pass and keep the mean near half grey.
        data[k + 2] = base + .52 * data[k + 2] + gain * height[index]
      }
    }
  }
  const map = new T.DataArrayTexture(new Uint8Array(data.buffer), size, size, 2)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// A trilinear lookup in this strip returns the sampler's fractional mip
// level. Each row is constant, and the entire chain takes 4094 bytes.
export function bedMipLevels() {
  const levels = []
  for (let width = size; width >= 1; width /= 2) {
    const data = new Uint16Array(width).fill(T.DataUtils.toHalfFloat(levels.length))
    levels.push({ width, height: 1, data })
  }
  const map = new T.DataTexture(levels[0].data, size, 1, T.RedFormat, T.HalfFloatType)
  map.mipmaps = levels
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
