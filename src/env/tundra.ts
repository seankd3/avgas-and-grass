import * as T from 'three'
import { blend, random } from '../land'

const size = 1024

// A periodic cloud of fine particles. Keep large changes in colour and
// drainage in world space so there's no distinctive patch in the repeat.
function fines(rng: () => number) {
  const dust = new Float32Array(size * size)
  const fxTab = new Float32Array(size)
  const iTab = new Int32Array(size)
  const jTab = new Int32Array(size)
  for (let pitch = 32; pitch >= 2; pitch >>= 1) {
    const n = size / pitch
    const nMask = n - 1
    const grid = new Float32Array(n * n)
    for (let i = 0; i < grid.length; i++) grid[i] = rng() - 0.5
    const invPitch = 1 / pitch
    for (let x = 0; x < size; x++) {
      const u = x * invPitch
      const i = u | 0
      const t = u - i
      fxTab[x] = t * t * (3 - 2 * t)
      iTab[x] = i
      jTab[x] = (i + 1) & nMask
    }
    for (let y = 0; y < size; y++) {
      const v = y * invPitch
      const r = v | 0
      const ty = v - r
      const fy = ty * ty * (3 - 2 * ty)
      const oneMinusFy = 1 - fy
      const row = r * n
      const next = ((r + 1) & nMask) * n
      const yOff = y * size
      for (let x = 0; x < size; x++) {
        const fx = fxTab[x]
        const i = iTab[x]
        const j = jTab[x]
        const a = grid[row + i] + (grid[row + j] - grid[row + i]) * fx
        const b = grid[next + i] + (grid[next + j] - grid[next + i]) * fx
        dust[yOff + x] += a * oneMinusFy + b * fy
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
    const stamps = gravel ? 24000 : 13400
    for (let i = 0; i < stamps; i++) {
      const x = Math.floor(rng() * size), y = Math.floor(rng() * size)
      const needle = !gravel && rng() < 0.948
      const length = gravel ? 1.3 + 14.5 * rng() ** 5.4 : needle ? 3 + rng() * 6 : 7 + rng() * 11
      const width = needle ? 0.54 + rng() * 0.61 : length * (0.3 + 0.57 * rng())
      const angle = Math.PI * rng(), c = Math.cos(angle), s = Math.sin(angle)
      const skew = rng() - 0.5
      const value = gravel ? 52 + 182 * rng() : 80 + 153 * rng()
      const tint = gravel ? 23 + 207 * rng() : 158 + 97 * rng()
      const rise = gravel ? 0.18 + length * (0.11 + rng() * 0.15) : needle ? 0.44 : 0.91
      const invLen = 1 / length
      const invWid = 1 / width
      const rx = Math.ceil(Math.abs(c) * length + Math.abs(s) * width + 1)
      const ry = Math.ceil(Math.abs(s) * length + Math.abs(c) * width + 1)
      const mask = size - 1
      const leaf = !gravel && !needle
      const needleK = needle ? 0.31 : 0.91
      for (let v = -ry; v <= ry; v++) {
        const yOff = ((y + v) & mask) * size
        const sv = s * v
        const cv = c * v
        for (let u = -rx; u <= rx; u++) {
          const a = (c * u + sv) * invLen
          const b = (cv - s * u) * invWid
          const absA = a < 0 ? -a : a
          const absB = b < 0 ? -b : b
          let d: number
          if (gravel) {
            const d0 = a + skew * b
            const d2 = a - b
            const d3 = a + b
            d = Math.max(d0 < 0 ? -d0 : d0, absB, 0.71 * (d2 < 0 ? -d2 : d2), 0.77 * (d3 < 0 ? -d3 : d3))
          } else {
            const d1 = b + skew * a * a
            d = Math.max(absA, (d1 < 0 ? -d1 : d1) + a * a * needleK)
          }
          const edge = (1 - d) * width
          if (edge < -1) continue
          const index = yOff + ((x + u) & mask)
          const k = start + (index << 2)
          const cover = edge < -0.45 ? 0 : edge > 0.55 ? 1 : edge + 0.45
          const face = gravel ? Math.min(1, 2.1 * (1 - d)) : 1 - absB * 0.62
          // A raised midrib and a curled, scalloped edge on fallen birch leaves.
          const rib = leaf && absB * width < 0.65 ? 38 : 0
          const curl = leaf ? b * b * (0.47 + 0.17 * Math.sin(19 * a)) : 0
          const negEdge = edge < 0 ? edge : 0
          const shade = 1 - 0.39 * (1 + negEdge)
          const dustVal = dust[index]
          data[k + 2] = blend(data[k + 2] * shade, value * (0.78 + 0.32 * face) + 23 * dustVal + rib, cover)
          data[k + 3] = blend(data[k + 3], tint, cover)
          height[index] = blend(height[index], rise * face + curl + rib * 0.009 + 0.09 * dustVal, cover)
        }
      }
    }

    const mask = size - 1
    for (let y = 0; y < size; y++) {
      const row = y * size
      const rowUp = ((y - 1) & mask) * size
      const rowDn = ((y + 1) & mask) * size
      for (let x = 0; x < size; x++) {
        const index = row + x
        const k = start + (index << 2)
        data[k] = 127.5 + 102 * (height[row + ((x - 1) & mask)] - height[row + ((x + 1) & mask)])
        data[k + 1] = 127.5 + 102 * (height[rowUp + x] - height[rowDn + x])
        // Keep contact rims dark but lift even dark aggregate above the
        // fines. Reuse the slope pass and keep the mean near half grey.
        data[k + 2] = base + .52 * data[k + 2] + gain * height[index]
      }
    }
  }
  const map = new T.DataArrayTexture(new Uint8Array(data.buffer), size, size, 2)
  map.wrapS = map.wrapT = T.RepeatWrapping
  // From the seat the footprint runs far along the runway but is narrow
  // across it. Preserve the cross-runway texture without a negative mip bias.
  map.anisotropy = 8
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
