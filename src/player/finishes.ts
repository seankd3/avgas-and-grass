import * as T from 'three'
import { blend, random, smooth } from '../land'

// Sample a periodic field in texture coordinates so stains and scratches
// cross the pattern cut. Separate counts let wear follow the grain.
export function wearField(rng: () => number, cols: number, rows: number) {
  const grid = Float32Array.from({ length: cols * rows }, () => rng() - 0.5)
  return (u: number, v: number) => {
    const x = u * cols, y = v * rows
    const i = Math.floor(x), j = Math.floor(y)
    const a = (j % rows) * cols, b = ((j + 1) % rows) * cols
    const left = i % cols, right = (i + 1) % cols
    const t = smooth(0, 1, x - i)
    return blend(blend(grid[a + left], grid[a + right], t), blend(grid[b + left], grid[b + right], t), smooth(0, 1, y - j))
  }
}

// Tile around a carved piece. The same field drives the raised diamonds,
// dark cuts and duller varnish. End bands and the top ridge stay smooth.
export function surface(wood: boolean) {
  const w = 512,
    h = 256
  const rng = random(wood ? 17 : 23)
  const patches = wearField(rng, 9, 5), streaks = wearField(rng, 21, 64)
  const height = new Float32Array(w * h)
  const color = new Uint8ClampedArray(w * h * 4),
    normal = new Uint8Array(color.length)
  const tau = Math.PI * 2
  const sat = (x: number) => Math.min(1, Math.max(0, x))
  for (let y = 0; y < h; y++) {
    const streak = rng() - 0.5
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h, k = y * w + x, grit = rng() - 0.5
      const rub = smooth(-0.14, 0.4, patches(u, v) + 0.52 * streaks(u, v))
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
        // Handling polishes the crowns of the checkering, leaving the
        // recessed cuts dark and matte.
        const crown = panel * smooth(0, 0.86, -groove) * rub
        const value =
          1 +
          0.12 * figure +
          grit * 0.12 -
          panel * 0.09 -
          groove * 0.31 -
          pores * 0.28 -
          border * 0.29 -
          burl * 0.11 +
          crown * 0.11
        color.set([129 * value, 68 * value, 34 * value, 182 + 55 * panel + 25 * grit - 24 * rub - 54 * crown], k * 4)
        height[k] = -groove * 0.47 + figure * 0.047 + grit * 0.08 - pores * 0.19 - border * 0.36
      } else {
        const scratch = streak * (0.35 + 0.65 * rub)
        const cloud =
          Math.sin(tau * (u * 3 + v) + 1.55 * Math.sin(tau * (u + 4 * v))) +
          0.52 * Math.sin(tau * (6 * u - 5 * v) + 0.62 * Math.cos(tau * 13 * v))
        const oxide = sat(0.42 * cloud + 0.17 + grit * 0.15) * (1 - 0.85 * rub)
        const scoring = sat((Math.cos((v * 91 + u) * tau) - 0.975) * 40) * rub
        const c = 230 + 29 * scratch + 21 * grit + scoring * 42
        color.set(
          [
            c - oxide * 12,
            c - oxide * 27,
            c - oxide * 43,
            199 + 54 * scratch + 23 * grit + oxide * 39 - scoring * 54 - rub * 38,
          ],
          k * 4,
        )
        height[k] = 0.049 * scratch + 0.041 * grit - 0.11 * scoring
      }
    }
  }
  const at = (x: number, y: number) => height[(y & (h - 1)) * w + (x & (w - 1))]
  const n = new T.Vector3()
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      n.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 1).normalize()
      normal.set([128 + 127 * n.x, 128 + 127 * n.y, 128 + 127 * n.z, 255], 4 * (y * w + x))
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
