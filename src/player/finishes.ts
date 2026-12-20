import * as T from 'three'
import { random } from '../land'

// Combine precomputed row and column phases using sin(a + b).
type Wave = { sin: number; cos: number }
const wave = (angle: number): Wave => ({ sin: Math.sin(angle), cos: Math.cos(angle) })
const combine = (a: Wave, b: Wave) => a.sin * b.cos + a.cos * b.sin

// Tile around a carved piece. The same field drives the raised diamonds,
// dark cuts and duller varnish. End bands and the top ridge stay smooth.
export function surface(wood: boolean) {
  const w = 512,
    h = 256
  const rng = random(wood ? 17 : 23)
  const height = new Float32Array(w * h)
  const color = new Uint8ClampedArray(w * h * 4),
    rough = new Uint8ClampedArray(color.length),
    normal = new Uint8Array(color.length)
  const tau = Math.PI * 2
  const sat = (x: number) => Math.min(1, Math.max(0, x))
  const wMask = w - 1
  const hMask = h - 1
  // The crosshatch and scoring repeat at integer frequencies across the
  // tile. One turn holds every sample they use, with no interpolation.
  const turn = Array.from({ length: w }, (_, x) => wave(tau * (x / w)))
  if (wood) {
    const grain = Array.from({ length: w }, (_, x) => {
      const u = x / w
      return {
        burl: Math.exp(-((u - 0.7) ** 2) * 33),
        wide: wave(7 * u),
        fine: wave(14 * u),
        ripple: 0.017 * Math.cos(u * 27),
        pores: Math.sin(20 * u),
        distance: Math.abs(u - 0.5),
      }
    })
    function walnut(y: number) {
      rng() // preserve the per-row draw before the seeded grit
      const v = y / h
      const edge = Math.abs(Math.sin(v * tau))
      const burlY = Math.exp(-0.24 * Math.sin((v - 0.23) * tau) ** 2 * 33)
      const cross = 17 * v * w
      const wide = turn[(3 * v * w) & wMask], fine = turn[(4 * v * w) & wMask]
      for (let x = 0; x < w; x++) {
        const k = y * w + x, grit = rng() - 0.5
        const grainX = grain[x]
        const burl = grainX.burl * burlY
        const flow =
          v * tau +
          0.08 * combine(grainX.wide, wide) +
          0.044 * combine(grainX.fine, fine) +
          grainX.ripple +
          0.22 * burl
        const figure = Math.sin(flow * 13) + 0.4 * Math.sin(flow * 54) + 0.25 * Math.cos(flow * 81)
        const panel = sat((0.72 - edge - grainX.distance * 0.52) * 25) *
          sat((0.414 - grainX.distance - edge * 0.13) * 42)
        const groove = panel * Math.max(turn[(x * 32 + cross) & wMask].cos, turn[(x * 32 - cross) & wMask].cos)
        const pores = sat((Math.sin(flow * 74 + grainX.pores) - 0.83) * 6) * sat(grit * 3 + 0.4)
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
        rough[o + 1] = 171 + 55 * panel + 25 * grit
        height[k] = -groove * 0.47 + figure * 0.047 + grit * 0.08 - pores * 0.19 - border * 0.36
      }
    }
    for (let y = 0; y < h; y++) walnut(y)
  } else {
    const scoringLine = turn.map(t => sat((t.cos - 0.975) * 40))
    // The first oxide wave bends with u + 4v. Tabulate that shape once,
    // then shift by -11v on each row to recover 3(u + 4v) - 11v = 3u + v.
    const oxideWave = turn.map((t, x) => wave(tau * (3 * x / w) + 1.55 * t.sin))
    function steel(y: number) {
      const streak = rng() - 0.5, v = y / h, phase = v * w
      const scratchY = wave(y * 13)
      const shift = turn[(-11 * phase) & wMask]
      const cross = wave(0.62 * Math.cos(tau * 13 * v) - 5 * tau * v)
      for (let x = 0; x < w; x++) {
        const k = y * w + x, grit = rng() - 0.5
        const scratch = 0.25 * combine(turn[(8 * x) & wMask], scratchY) + 0.75 * streak
        const cloud =
          combine(oxideWave[(x + 4 * phase) & wMask], shift) +
          0.52 * combine(turn[(6 * x) & wMask], cross)
        const oxide = sat(0.42 * cloud + 0.17 + grit * 0.15)
        const scoring = scoringLine[(91 * phase + x) & wMask] * sat(0.7 * cloud + grit)
        const c = 230 + 29 * scratch + 21 * grit + scoring * 42
        const o = k << 2
        color[o] = c - oxide * 12
        color[o + 1] = c - oxide * 27
        color[o + 2] = c - oxide * 43
        rough[o + 1] = 186 + 66 * scratch + 23 * grit + oxide * 39 - scoring * 54
        height[k] = 0.049 * scratch + 0.041 * grit - 0.11 * scoring
      }
    }
    for (let y = 0; y < h; y++) steel(y)
  }
  function relief(y: number) {
    const row = y * w
    const rowUp = ((y - 1) & hMask) * w
    const rowDn = ((y + 1) & hMask) * w
    for (let x = 0; x < w; x++) {
      const dx = height[row + ((x - 1) & wMask)] - height[row + ((x + 1) & wMask)]
      const dy = height[rowUp + x] - height[rowDn + x]
      const inv = 127 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (row + x) << 2
      color[o + 3] = 255
      normal[o] = 128 + dx * inv
      normal[o + 1] = 128 + dy * inv
      normal[o + 2] = 128 + inv
      normal[o + 3] = 255
    }
  }
  for (let y = 0; y < h; y++) relief(y)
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
  const map = tile(new Uint8Array(color.buffer))
  map.colorSpace = T.SRGBColorSpace
  return { map, roughnessMap: tile(new Uint8Array(rough.buffer)), normalMap: tile(normal) }
}
