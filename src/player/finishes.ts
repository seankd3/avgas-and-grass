import * as T from 'three'
import { random } from '../land'

// Tile around a carved piece. The same field drives the raised diamonds,
// dark cuts and duller varnish. End bands and the top ridge stay smooth.
export function surface(wood: boolean) {
  const w = 512,
    h = 256
  const rng = random(wood ? 17 : 23)
  const height = new Float32Array(w * h)
  const color = new Uint8ClampedArray(w * h * 4),
    normal = new Uint8Array(color.length)
  const tau = Math.PI * 2
  const sat = (x: number) => Math.min(1, Math.max(0, x))
  for (let y = 0; y < h; y++) {
    const streak = rng() - 0.5
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h, k = y * w + x, grit = rng() - 0.5
      if (wood) {
        const burl = Math.exp(-((u - 0.7) ** 2 + 0.24 * Math.sin((v - 0.23) * tau) ** 2) * 33)
        const flow =
          v * tau +
          0.08 * Math.sin(7 * u + 3 * v * tau) +
          0.044 * Math.sin(14 * u + 4 * v * tau) +
          0.017 * Math.cos(u * 27) +
          0.22 * burl
        const figure = Math.sin(flow * 13) + 0.4 * Math.sin(flow * 54) + 0.25 * Math.cos(flow * 81)
        const edge = Math.abs(Math.sin(v * tau))
        const panel = sat((0.72 - edge - Math.abs(u - 0.5) * 0.52) * 25) *
          sat((0.414 - Math.abs(u - 0.5) - edge * 0.13) * 42)
        const groove = panel * Math.max(Math.cos((u * 32 + v * 17) * tau), Math.cos((u * 32 - v * 17) * tau))
        const pores = sat((Math.sin(flow * 74 + Math.sin(20 * u)) - 0.83) * 6) * sat(grit * 3 + 0.4)
        const border = 4 * panel * (1 - panel)
        const value =
          1 +
          0.12 * figure +
          grit * 0.12 -
          panel * 0.09 -
          groove * 0.31 -
          pores * 0.28 -
          border * 0.29 -
          burl * 0.11
        const o = k << 2
        color[o] = 129 * value
        color[o + 1] = 68 * value
        color[o + 2] = 34 * value
        color[o + 3] = 171 + 55 * panel + 25 * grit
        height[k] = -groove * 0.47 + figure * 0.047 + grit * 0.08 - pores * 0.19 - border * 0.36
      } else {
        const scratch = Math.sin(8 * tau * u + y * 13) * 0.25 + 0.75 * streak
        const cloud =
          Math.sin(tau * (u * 3 + v) + 1.55 * Math.sin(tau * (u + 4 * v))) +
          0.52 * Math.sin(tau * (6 * u - 5 * v) + 0.62 * Math.cos(tau * 13 * v))
        const oxide = sat(0.42 * cloud + 0.17 + grit * 0.15)
        const scoring = sat((Math.cos((v * 91 + u) * tau) - 0.975) * 40) * sat(0.7 * cloud + grit)
        const c = 230 + 29 * scratch + 21 * grit + scoring * 42
        const o = k << 2
        color[o] = c - oxide * 12
        color[o + 1] = c - oxide * 27
        color[o + 2] = c - oxide * 43
        color[o + 3] = 186 + 66 * scratch + 23 * grit + oxide * 39 - scoring * 54
        height[k] = 0.049 * scratch + 0.041 * grit - 0.11 * scoring
      }
    }
  }
  const wMask = w - 1
  const hMask = h - 1
  for (let y = 0; y < h; y++) {
    const row = y * w
    const rowUp = ((y - 1) & hMask) * w
    const rowDn = ((y + 1) & hMask) * w
    for (let x = 0; x < w; x++) {
      const dx = height[row + ((x - 1) & wMask)] - height[row + ((x + 1) & wMask)]
      const dy = height[rowUp + x] - height[rowDn + x]
      const inv = 127 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (row + x) << 2
      normal[o] = 128 + dx * inv
      normal[o + 1] = 128 + dy * inv
      normal[o + 2] = 128 + inv
      normal[o + 3] = 255
    }
  }
  function tile(pixels: Uint8Array) {
    const t = new T.DataTexture(pixels, w, h)
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const rough = new Uint8Array(color.length)
  for (let i = 0; i < color.length; i += 4) {
    rough[i + 1] = color[i + 3]
    color[i + 3] = 255
  }
  const map = tile(new Uint8Array(color.buffer))
  map.colorSpace = T.SRGBColorSpace
  return { map, roughnessMap: tile(rough), normalMap: tile(normal) }
}
