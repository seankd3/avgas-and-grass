import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'
import { beds } from './flora/carpet'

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

type Bed = { height: Float32Array; value: Float32Array; tint: Float32Array }
type Leaf = { x: number; y: number; length: number; width: number; angle: number; value: number; tint: number; rise: number; round?: number; lobes?: number }

// Lay one leaf, blade or tuft over what is there. It shades its own foot,
// and `round` runs from a flat blade to a dome.
function lay(bed: Bed, { x, y, length, width, angle, value, tint, rise, round = 0, lobes = 0 }: Leaf) {
  const c = Math.cos(angle), s = Math.sin(angle), pad = 1.5
  const far = length + pad, wide = width + pad, ry = Math.ceil(Math.abs(s) * far + Math.abs(c) * wide)
  const cx = Math.floor(x), cy = Math.floor(y), px = x - cx, py = y - cy
  const base = bed.height[at(cx, cy)]
  for (let v = -ry; v <= ry; v++) {
    // Only the part of this row that crosses the leaf.
    const h = v - py, flat = Math.abs(s) < 1e-3, steep = Math.abs(c) < 1e-3
    const from = Math.max(flat ? -far : (c * h - Math.sign(s) * wide) / s, steep ? -wide : (-s * h - Math.sign(c) * far) / c)
    const to = Math.min(flat ? far : (c * h + Math.sign(s) * wide) / s, steep ? wide : (-s * h + Math.sign(c) * far) / c)
    for (let u = Math.floor(from + px); u <= to + px + 1; u++) {
      const a = (c * (u - px) + s * (v - py)) / length, b = (c * (v - py) - s * (u - px)) / width
      let d = round ? Math.sqrt(a * a + b * b) : Math.max(Math.abs(a), Math.abs(b) + 0.8 * a * a)
      if (lobes) d *= 1 + 0.16 * Math.sin(lobes * Math.atan2(b, a) + tint * 40)
      const edge = (1 - d) * Math.min(width, length)
      if (edge < -pad) continue
      const k = at(cx + u, cy + v)
      if (edge < -0.4) {
        bed.value[k] *= 0.8 + 0.13 * -edge
        continue
      }
      const cover = clamp(edge + 0.5), dome = round ? Math.sqrt(Math.max(0, 1 - d * d)) : 1 - 0.7 * Math.abs(b)
      const top = base * 0.6 + bed.height[k] * 0.4 + rise * dome
      if (top < bed.height[k] - 0.4) continue
      bed.height[k] = blend(bed.height[k], top, cover)
      bed.value[k] = blend(bed.value[k], value * (0.62 + 0.38 * dome), cover)
      bed.tint[k] = blend(bed.tint[k], tint, cover)
    }
  }
}

// Swells that repeat with the tile, 0 to 1.
function swell(rng: () => number, n: number) {
  const grid = Float32Array.from({ length: n * n }, rng)
  return (x: number, y: number) => {
    const u = ((x / size) * n + n) % n, v = ((y / size) * n + n) % n
    const i = Math.floor(u), j = Math.floor(v), fx = smooth(0, 1, u - i), fy = smooth(0, 1, v - j)
    const a = j * n, b = ((j + 1) % n) * n, k = (i + 1) % n
    return blend(blend(grid[a + i], grid[a + k], fx), blend(grid[b + i], grid[b + k], fx), fy)
  }
}

const blank = (): Bed => ({ height: new Float32Array(size * size), value: new Float32Array(size * size), tint: new Float32Array(size * size) })
const spot = (rng: () => number) => ({ x: rng() * size, y: rng() * size, angle: 2 * Math.PI * rng() })

/** A trailing stem with leaves in pairs along it, the highest of them at its tip. */
function sprig(bed: Bed, rng: () => number, x: number, y: number, angle: number, reach: number, leaf: Pick<Leaf, 'length' | 'width' | 'value' | 'tint' | 'rise'>, spread = 0.9) {
  const pairs = Math.max(2, Math.round(reach / (1.3 * leaf.length))), bend = 0.7 * (rng() - 0.5)
  for (let i = 0; i < 2 * pairs; i++) {
    const t = (i + rng()) / (2 * pairs), way = angle + bend * t, side = i % 2 ? 1 : -1
    const size = leaf.length * (1.15 - 0.45 * t) * (0.75 + 0.5 * rng()), out = way + side * spread * (1 - 0.5 * t)
    lay(bed, {
      x: x + Math.cos(way) * reach * t + Math.cos(out) * size, y: y + Math.sin(way) * reach * t + Math.sin(out) * size, angle: out,
      length: size, width: leaf.width * (0.8 + 0.4 * rng()), value: leaf.value * (0.62 + 0.5 * t) * (0.75 + 0.5 * rng()),
      tint: clamp(leaf.tint + 0.1 * (rng() - 0.5)), rise: leaf.rise * (0.7 + 0.6 * t),
    })
  }
}

/** Feather moss in cushions, with cowberry leaves and a few dead ones. Tint runs from red through gold to green. */
function moss(rng: () => number, dust: Float32Array) {
  const bed = blank(), wide = swell(rng, 7), mid = swell(rng, 19), hue = swell(rng, 11)
  const cushion = (x: number, y: number) => 0.55 * wide(x, y) + 0.45 * mid(x, y)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y), h = cushion(x, y)
      bed.height[k] = 13 * h + 0.5 * dust[k]
      bed.value[k] = 0.07 + 0.14 * h + 0.1 * dust[k]
      bed.tint[k] = 0.35 + 0.3 * hue(x, y)
    }
  // Feathers that lie over one another, long enough to make out from standing height. They catch
  // the light on the cushions and leave dark gaps between them.
  for (let i = 0; i < 7000; i++) {
    const p = spot(rng), h = cushion(p.x, p.y), tone = 0.25 + 0.75 * rng()
    sprig(bed, rng, p.x, p.y, p.angle, 15 + 13 * rng(), { length: 4.3, width: 1.15, value: 0.12 + 1.35 * h * tone, tint: clamp(0.25 + 0.75 * hue(p.x, p.y) + 0.24 * (rng() - 0.5)), rise: 1.3 }, 1.05)
  }
  // Cowberry creeps over it in loose patches.
  for (let i = 0; i < 1500; i++) {
    const p = spot(rng)
    if (mid(p.x, p.y) + 0.3 * (rng() - 0.5) < 0.58) continue
    sprig(bed, rng, p.x, p.y, p.angle, 14 + 12 * rng(), { length: 4.6, width: 2.4, value: 0.35 + 0.8 * rng(), tint: rng() < 0.15 ? 0.1 : 0.95, rise: 2 }, 1.1)
  }
  // Old blades of sedge have blown in among it.
  for (let i = 0; i < 260; i++) lay(bed, { ...spot(rng), length: 10 + 18 * rng(), width: 0.9 + 0.4 * rng(), value: 0.7 + 0.5 * rng(), tint: 0.3 + 0.25 * rng(), rise: 1.6 })
  for (let i = 0; i < 45; i++) lay(bed, { ...spot(rng), length: 5 + 5 * rng(), width: 2.6 + 1.6 * rng(), value: 0.42 + 0.25 * rng(), tint: 0.16 + 0.2 * rng(), rise: 1.2 })
  return bed
}

/** Reindeer lichen between crowberry and bearberry. Tint runs from red leaves through dark green to pale lichen. */
function heath(rng: () => number, dust: Float32Array) {
  const bed = blank(), wide = swell(rng, 5), mid = swell(rng, 14), fine = swell(rng, 41), red = swell(rng, 9)
  const pale = (x: number, y: number) => 0.42 * wide(x, y) + 0.34 * mid(x, y) + 0.24 * fine(x, y)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y)
      bed.height[k] = 6 * mid(x, y) + 0.6 * dust[k]
      bed.value[k] = 0.13 + 0.09 * dust[k]
      bed.tint[k] = 0.42 + 0.1 * dust[k]
    }
  // Crowberry trails over everything. Bearberry turns red a patch at a time, with green left in it.
  const trail = (p: ReturnType<typeof spot>, value: number) => {
    if (red(p.x, p.y) + 0.5 * (rng() - 0.5) > 0.66) sprig(bed, rng, p.x, p.y, p.angle, 6 + 6 * rng(), { length: 2.9, width: 1.35, value: value * 1.05, tint: 0.05 + 0.3 * rng(), rise: 1.2 }, 1.1)
    else sprig(bed, rng, p.x, p.y, p.angle, 9 + 10 * rng(), { length: 2.4, width: 0.8, value, tint: 0.36 + 0.2 * rng(), rise: 0.9 })
  }
  for (let i = 0; i < 9000; i++) trail(spot(rng), 0.34 + 0.34 * rng())
  // Each lichen is a cushion of forked twigs, thick on top and dark between them.
  // Cushions crowd together where it is pale and stand alone further out.
  for (let i = 0; i < 5200; i++) {
    const p = spot(rng), w = pale(p.x, p.y), chance = smooth(0.4, 0.62, w)
    if (rng() > chance ** 1.5) continue
    const r = (4.5 + 11 * rng() ** 1.6) * (0.6 + 0.4 * chance), tone = 0.75 + 0.35 * rng()
    lay(bed, { ...p, length: r * 0.72, width: r * (0.5 + 0.2 * rng()), value: 0.2, tint: 0.66, rise: 0.36 * r, round: 1, lobes: 5 })
    for (let n = Math.round(0.4 * r * r) + 4; n > 0; n--) {
      const a = 2 * Math.PI * rng(), d = Math.sqrt(rng()) * (0.8 + 0.3 * rng()), x = p.x + r * d * Math.cos(a), y = p.y + r * d * Math.sin(a)
      const way = 2 * Math.PI * rng(), value = tone * (1 - 0.5 * d * d) * (0.45 + 0.65 * rng()), tint = 0.76 + 0.24 * rng()
      for (const fork of [-0.6, 0.5]) {
        const length = 0.9 + 1.1 * rng(), turn = way + fork
        lay(bed, { x: x + Math.cos(turn) * length, y: y + Math.sin(turn) * length, angle: turn, length, width: 0.5 + 0.2 * rng(), value, tint, rise: 0.7 })
      }
    }
  }
  // Some of it grows up through the lichen again.
  for (let i = 0; i < 1100; i++) trail(spot(rng), 0.3 + 0.3 * rng())
  return bed
}

/** Last year's sedge, fallen in locks that lie over one another. Tint runs from green through straw to rust. */
function sedge(rng: () => number, dust: Float32Array) {
  const bed = blank(), hue = swell(rng, 8), lie = swell(rng, 4), swirl = swell(rng, 11), wet = swell(rng, 13)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y)
      bed.height[k] = 9 * wet(x, y) + 0.5 * dust[k]
      bed.value[k] = 0.1 + 0.07 * dust[k]
      bed.tint[k] = 0.55
    }
  // The leaves of a tussock come out of its crown on one side of it and are laid down the way the snow left them.
  const lock = (x: number, y: number, angle: number, blades: number, reach: number, rise: number) => {
    const h = hue(x, y), tone = 0.65 + 0.6 * rng()
    for (let n = 0; n < blades; n++) {
      const way = angle + 0.75 * (rng() - 0.5) * (1 + rng()), length = reach * (0.45 + 0.75 * rng()), off = 0.55 * reach * (rng() - 0.5)
      const px = x - Math.sin(angle) * off, py = y + Math.cos(angle) * off, value = tone * (0.24 + 0.55 * rng() ** 1.5)
      const tint = clamp(0.18 + 0.58 * h + 0.36 * (rng() - 0.5)), width = 0.7 + 0.5 * rng(), bend = 0.5 * (rng() - 0.5)
      // Two lengths of a bent leaf.
      lay(bed, { x: px + Math.cos(way) * length, y: py + Math.sin(way) * length, angle: way, length, width, value, tint, rise })
      const ex = px + 1.75 * Math.cos(way) * length, ey = py + 1.75 * Math.sin(way) * length, tip = 0.55 * length
      lay(bed, { x: ex + Math.cos(way + bend) * tip, y: ey + Math.sin(way + bend) * tip, angle: way + bend, length: tip, width: 0.8 * width, value: value * 1.12, tint, rise: 0.8 * rise })
    }
  }
  for (let i = 0; i < 5200; i++) {
    const p = spot(rng), way = 5 * lie(p.x, p.y) + 2.6 * swirl(p.x, p.y) + 0.9 * (rng() - 0.5)
    lock(p.x, p.y, way, 6 + Math.floor(5 * rng()), 9 + 9 * rng(), 0.55)
  }
  return bed
}

/** Open ground from above: tussocks, mats and low shrubs. Tint runs from bare mat through grass to leafy shrub. */
function quilt(rng: () => number, dust: Float32Array) {
  const bed = blank(), wide = swell(rng, 5), mid = swell(rng, 13), fine = swell(rng, 47)
  const thick = (x: number, y: number) => 0.5 * wide(x, y) + 0.32 * mid(x, y) + 0.18 * fine(x, y)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y), n = fine(x, y)
      bed.height[k] = 2.4 * n + 0.7 * dust[k]
      bed.value[k] = 0.34 + 0.24 * (n - 0.5) + 0.2 * dust[k]
      bed.tint[k] = 0.22 + 0.16 * dust[k]
    }
  // Tussocks up to half a metre across, each a ragged crown of pale leaves in a dark ring.
  for (let i = 0; i < 9000; i++) {
    const p = spot(rng), r = 2 + 5 * rng() ** 1.9, thin = Math.abs(mid(p.x, p.y) - 0.5)
    if (thin + 0.22 * rng() > 0.27) continue
    const tint = 0.42 + 0.16 * rng(), light = 0.4 + 0.3 * rng()
    lay(bed, { ...p, length: r, width: r * (0.75 + 0.25 * rng()), value: 0.8 * light, tint, rise: 0.6 + 0.5 * r, round: 1, lobes: 5 })
    for (let n = Math.round(2.6 * r); n > 0; n--) {
      const a = 2 * Math.PI * rng(), d = r * Math.sqrt(rng()), length = 0.7 + 0.28 * r * rng()
      lay(bed, { x: p.x + d * Math.cos(a), y: p.y + d * Math.sin(a), angle: a + rng() - 0.5, length, width: 0.6 + 0.3 * rng(), value: light * (0.8 + 0.8 * rng()), tint, rise: 0.6 })
    }
  }
  for (let i = 0; i < 2300; i++) {
    const p = spot(rng), w = thick(p.x, p.y) + 0.12 * (rng() - 0.5)
    if (w < 0.5) continue
    const r = 3.5 + 13 * rng() * smooth(0.48, 0.7, w)
    // A shrub is a handful of leafy sprays, highest in the middle.
    for (let n = 3 + r * 0.9; n > 0; n--) {
      const a = 2 * Math.PI * rng(), d = r * 0.8 * Math.sqrt(rng()), q = 1.8 + 0.28 * r * (0.5 + rng())
      lay(bed, { x: p.x + d * Math.cos(a), y: p.y + d * Math.sin(a), angle: 2 * Math.PI * rng(), length: q, width: q * (0.6 + 0.35 * rng()), value: 0.34 + 0.5 * rng() * (1.15 - d / r), tint: 0.78 + 0.22 * rng(), rise: 1 + 1.6 * (1 - d / r), round: 1, lobes: 4 })
    }
  }
  return bed
}

/** Slopes in RG, value and height in B, tint in A. Every layer averages to half grey, so it fades without a change of colour. */
function pack(bed: Bed, data: Uint8ClampedArray, start: number, steep: number) {
  const count = size * size
  let sum = 0, square = 0
  for (const v of bed.value) {
    sum += v
    square += v * v
  }
  const mean = sum / count, spread = 0.19 / Math.sqrt(square / count - mean * mean)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = at(x, y), k = start + 4 * i
      data[k] = 127.5 + steep * (bed.height[at(x - 1, y)] - bed.height[at(x + 1, y)])
      data[k + 1] = 127.5 + steep * (bed.height[at(x, y - 1)] - bed.height[at(x, y + 1)])
      data[k + 2] = 255 * (0.5 + spread * (bed.value[i] - mean))
      data[k + 3] = 255 * bed.tint[i]
    }
}

/** The layers of living plants, from moss on. */
export function growth() {
  const rng = random(61417), dust = fines(rng), layer = 4 * size * size
  const data = new Uint8ClampedArray(4 * layer)
  pack(moss(rng, dust), data, 0, 46)
  pack(heath(rng, dust), data, layer, 40)
  pack(sedge(rng, dust), data, 2 * layer, 44)
  pack(quilt(rng, dust), data, 3 * layer, 42)
  return new Uint8Array(data.buffer)
}

// They take over a second to draw, so a worker does it beside the rest of the
// loading. Until then they lie flat and grey.
function grow(map: T.DataArrayTexture, bytes: Uint8Array, first: number) {
  const worker = new Worker(new URL('./tundra.worker.ts', import.meta.url), { type: 'module' })
  let uploaded = false
  map.onUpdate = () => { uploaded = true }
  const show = (drawn: Uint8Array) => {
    worker.terminate()
    bytes.set(drawn, first)
    // Before the first upload the whole texture still has to go.
    if (uploaded) for (let k: number = beds.moss; k <= beds.quilt; k++) map.addLayerUpdate(k)
    map.needsUpdate = true
  }
  worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => show(data)
  worker.onerror = () => show(growth())
  map.addEventListener('dispose', () => worker.terminate())
}

// Five 2 m squares and one plan view. RG are signed height differences, B combines relief
// with diffuse value and contact shade, A is warm/cool mineral or litter
// tint. Linear mip filtering averages slopes and colour together.
let relief: T.DataArrayTexture | undefined
/**
 * The land and whatever else is laid on the ground share the one copy.
 * `wait` draws the plants before it returns, where no worker can bring them later.
 */
export function groundRelief(wait = typeof Worker === 'undefined') {
  if (relief) return relief
  const rng = random(24921)
  const count = size * size
  const data = new Uint8ClampedArray(4 * count * Object.keys(beds).length)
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
    // Broaden gravel stone sizes to include coarse 1-4 cm aggregate alongside
    // fine grit so stones survive mip 4-5 down the runway past 15 m.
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
      // A stone rests on what already lies there. It never presses a hole into a larger one.
      const seat = gravel ? 0.55 * height[at(x, y)] : 0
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
          const top = seat + rise * face + curl + rib * 0.009 + 0.09 * dust[index]
          if (gravel && top < height[index]) continue
          const shade = 1 - 0.39 * (1 - Math.abs(Math.min(0, edge)))
          data[k + 2] = blend(data[k + 2] * shade, value * (0.78 + 0.32 * face) + 23 * dust[index] + rib, cover)
          data[k + 3] = blend(data[k + 3], tint, cover)
          height[index] = blend(height[index], top, cover)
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
  const bytes = new Uint8Array(data.buffer), first = 4 * count * beds.moss
  if (wait) bytes.set(growth(), first)
  else bytes.fill(128, first)
  const map = new T.DataArrayTexture(bytes, size, size, Object.keys(beds).length)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  // Resolve across the flight path even where a pixel spans many stones
  // along it. The parallax traversal uses its own square mip footprint.
  map.anisotropy = 8
  map.needsUpdate = true
  if (!wait && typeof Worker !== 'undefined') grow(map, bytes, first)
  map.addEventListener('dispose', () => { relief = undefined })
  return relief = map
}
