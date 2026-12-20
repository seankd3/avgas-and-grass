import * as T from 'three'
import { blend, random } from '../land'

const size = 1024
const mask = size - 1
export const groundBytes = size * size * 4 * 2

// A periodic cloud of fine particles. Keep large changes in colour and
// drainage in world space so there's no distinctive patch in the repeat.
function fines(rng: () => number) {
  const dust = new Float32Array(size * size)
  // Expand each noise row once. The first row also closes the last band
  // without advancing the random stream used for the litter and gravel.
  const first = new Float64Array(size)
  let top = new Float64Array(size)
  let bottom = new Float64Array(size)

  // Only the random samples and accumulated octaves round to float32.
  function expand(out: Float64Array, weights: Float64Array) {
    const pitch = weights.length
    const start = Math.fround(rng() - 0.5)
    let left = start
    for (let x = 0; x < size; x += pitch) {
      const right = x + pitch < size ? Math.fround(rng() - 0.5) : start
      const delta = right - left
      for (let j = 0; j < pitch; j++) out[x + j] = left + delta * weights[j]
      left = right
    }
  }

  function mix(row: number, a: Float64Array, b: Float64Array, weights: Float64Array) {
    for (let j = 0; j < weights.length; j++, row += size) {
      const fy = weights[j]
      const other = 1 - fy
      for (let x = 0; x < size; x++) dust[row + x] += a[x] * other + b[x] * fy
    }
  }

  for (let pitch = 32; pitch >= 2; pitch >>= 1) {
    const weights = new Float64Array(pitch)
    for (let i = 0; i < pitch; i++) {
      const t = i / pitch
      weights[i] = t * t * (3 - 2 * t)
    }
    expand(top, weights)
    first.set(top)
    for (let y = 0; y < size; y += pitch) {
      if (y + pitch < size) expand(bottom, weights)
      else bottom.set(first)
      mix(y * size, top, bottom, weights)
      const swap = top
      top = bottom
      bottom = swap
    }
  }
  return dust
}

// Two 2 m squares. RG are signed height differences, B combines relief
// with diffuse value and contact shade, A is warm/cool mineral or litter
// tint. Linear mip filtering averages slopes and colour together.
export function groundPixels() {
  const rng = random(24921)
  const count = size * size
  const pixels = new Uint8ClampedArray(groundBytes)
  const height = new Float32Array(count)
  const dust = fines(rng)

  function fill(gravel: boolean, data: Uint8ClampedArray) {
    const amplitude = gravel ? 0.16 : 0.37
    const diffuse = gravel ? 34 : 65
    const contrast = gravel ? 47 : 36
    const hue = gravel ? 135 : 124
    const tone = gravel ? 12 : 46
    for (let i = 0; i < count; i++) {
      const k = 4 * i
      const fleck = rng() - 0.5
      const fibre = dust[i] + fleck
      height[i] = fibre * amplitude
      data[k + 2] = 126 + (diffuse * fibre + contrast * fleck)
      data[k + 3] = hue - tone * fibre
    }
  }

  function scatter(gravel: boolean, data: Uint8ClampedArray) {
    function paint(index: number, shade: number, cover: number, value: number, tint: number, rise: number, rib: number) {
      // A later chip can cover fines but cannot dig through a larger
      // stone or cast its contact rim across an already raised face.
      if (gravel && height[index] > 0.32 && height[index] > rise + 0.12) return
      const k = index << 2
      const shadow = data[k + 2] * shade
      if (cover === 0) {
        data[k + 2] = shadow
        return
      }
      const dustVal = dust[index]
      data[k + 2] = blend(shadow, value + 23 * dustVal + rib, cover)
      data[k + 3] = blend(data[k + 3], tint, cover)
      height[index] = blend(height[index], rise + 0.09 * dustVal, cover)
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
      const invLen = 1 / length
      const invWid = 1 / width
      const rx = Math.ceil(Math.abs(c) * length + Math.abs(s) * width + 1)
      const ry = Math.ceil(Math.abs(s) * length + Math.abs(c) * width + 1)
      const leaf = !gravel && !needle
      const needleK = needle ? 0.31 : 0.91
      // Outline and bevel are unchanged by a half turn. The split
      // face on larger chips slopes in opposite directions about the centre.
      for (let v = gravel ? 0 : -ry; v <= ry; v++) {
        const yOff = ((y + v) & mask) * size
        const sv = s * v
        const cv = c * v
        const opposite = ((y - v) & mask) * size
        for (let u = gravel && v === 0 ? 0 : -rx; u <= rx; u++) {
          const a = (c * u + sv) * invLen
          const b = (cv - s * u) * invWid
          const absB = Math.abs(b)
          const d = gravel
            ? Math.max(Math.abs(a + skew * b), absB, 0.71 * Math.abs(a - b), 0.77 * Math.abs(a + b))
            : Math.max(Math.abs(a), Math.abs(b + skew * a * a) + a * a * needleK)
          const edge = (1 - d) * width
          if (edge < -1) continue
          const shade = 1 - 0.39 * (1 + Math.min(edge, 0))
          const cover = Math.max(0, Math.min(1, edge + 0.45))
          const face = gravel ? Math.min(1, 2.1 * (1 - d)) : 1 - absB * 0.62
          // A raised midrib and a curled, scalloped edge on fallen birch leaves.
          const rib = leaf && absB * width < 0.65 ? 38 : 0
          const curl = leaf ? b * b * (0.47 + 0.17 * Math.sin(19 * a)) : 0
          const tone = value * (0.78 + 0.32 * face)
          const lift = rise * face + curl + rib * 0.009
          // Clip the highest crowns to a tilted plane before packing.
          // This keeps their light-facing edges below pure white.
          const tilt = gravel ? 0.48 * a + skew * b : 0
          paint(yOff + ((x + u) & mask), shade, cover, tone, tint, gravel ? Math.min(lift, 1.65 + tilt) : lift, rib)
          if (gravel && (u !== 0 || v !== 0)) paint(opposite + ((x - u) & mask), shade, cover, tone, tint, Math.min(lift, 1.65 - tilt), rib)
        }
      }
    }
  }

  function slopes(gravel: boolean, data: Uint8ClampedArray) {
    const base = gravel ? 40 : 47
    const gain = gravel ? 47 : 77
    for (let y = 0; y < size; y++) {
      const row = y * size
      const rowUp = ((y - 1) & mask) * size
      const rowDn = ((y + 1) & mask) * size
      for (let x = 0; x < size; x++) {
        const index = row + x
        const k = index << 2
        data[k] = 127.5 + 102 * (height[row + ((x - 1) & mask)] - height[row + ((x + 1) & mask)])
        data[k + 1] = 127.5 + 102 * (height[rowUp + x] - height[rowDn + x])
        // Keep contact rims dark but lift even dark aggregate above the
        // fines. Reuse the slope pass and keep the mean near half grey.
        data[k + 2] = base + .52 * data[k + 2] + gain * height[index]
      }
    }
  }

  for (const gravel of [false, true]) {
    const start = gravel ? 4 * count : 0
    const layer = pixels.subarray(start, start + 4 * count)
    fill(gravel, layer)
    scatter(gravel, layer)
    slopes(gravel, layer)
  }
  return new Uint8Array(pixels.buffer)
}

export function groundRelief(pixels = groundPixels()) {
  const map = new T.DataArrayTexture(pixels, size, size, 2)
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
