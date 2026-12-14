import * as T from 'three'
import { random } from '../land'

// Tile around a carved piece. The same field drives the raised diamonds,
// dark cuts and duller varnish. End bands and the top ridge stay smooth.
export function surface(wood: boolean) {
  const w = 512, h = wood ? 256 : 128
  const rng = random(wood ? 17 : 23)
  const height = new Float32Array(w * h)
  const color = new Uint8Array(w * h * 4), normal = new Uint8Array(color.length)
  const tau = Math.PI * 2
  const sat = (x: number) => Math.min(1, Math.max(0, x))
  for (let y = 0; y < h; y++) {
    const streak = rng() - 0.5
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h, k = y * w + x, grit = rng() - 0.5
      if (wood) {
        const flow = v * tau + 0.16 * Math.sin(7 * u + 3 * v * tau)
          + 0.095 * Math.sin(14 * u + 4 * v * tau) + 0.04 * Math.cos(u * 27)
        const figure = Math.sin(flow * 13) + 0.4 * Math.sin(flow * 54) + 0.25 * Math.cos(flow * 81)
        const edge = Math.abs(Math.sin(v * tau))
        const panel = sat((0.72 - edge - Math.abs(u - 0.5) * 0.52) * 25) *
          sat((0.414 - Math.abs(u - 0.5) - edge * 0.13) * 42)
        const groove = panel * Math.max(Math.cos((u * 32 + v * 17) * tau), Math.cos((u * 32 - v * 17) * tau))
        const value = 1 + 0.17 * figure + grit * 0.16 - panel * 0.07 - groove * 0.23
        color.set([115 * value, 60 * value, 30 * value, 197 + 30 * panel + 20 * grit], k * 4)
        height[k] = -groove * 0.47 + figure * 0.07 + grit * 0.11
      } else {
        const scratch = Math.sin(8 * tau * u + y * 13) * 0.25 + 0.75 * streak
        const c = 234 + 17 * scratch + 14 * grit
        color.set([c, c, c, 195 + 55 * scratch + 24 * grit], k * 4)
        height[k] = 0.024 * scratch + 0.032 * grit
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
  const map = tile(color)
  map.colorSpace = T.SRGBColorSpace
  return { map, roughnessMap: tile(rough), normalMap: tile(normal) }
}
