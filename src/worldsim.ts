import survey from './survey.json'
import type { Town } from './clearings'

// The land comes from tools/alaska. A square of 44 km around home is stored at
// 10 m and everything beyond it, out to the edge of the map, at 200 m.
//
// Each of 25 tiles includes the east and south edge of its neighbour. They are
// joined into single lattices before the world is built, so collision and
// worker samples agree, even on an LOD boundary.
const limit = 22000
const step = 10, broad = 20
const side = 881, half = 441
export const surveyWidth = 4401
const width = surveyWidth
export const coverWidth = 2201
const wide = coverWidth
const cells = width * width, count = side * side
const covers = wide * wide, few = half * half
// One entry of the water index covers 16 cells, 160 m.
const block = 16
const blocks = Math.ceil(width / block)
export const surveyStep = step

export class Region {
  /** Height of the ground, or of the water over it, in decimetres. */
  head = new Uint16Array(cells)
  water = new Uint8Array(cells)
  /** Every second node: runoff, plants, glaciers and distance to the sea. */
  flow = new Uint8Array(covers)
  shore = new Int16Array(covers)
  glacier = new Uint8Array(covers)
  habitat: Uint8Array
  constructor(chartOnly = false) {
    // The chart worker only prints elevation and water.
    this.habitat = new Uint8Array(chartOnly ? 0 : 9 * covers)
  }
  surface?: Uint8Array
  /** Side and distance of the nearest road or trail, then the width of its bed. */
  ways?: Uint8Array
  /** Towns, with every lot, walk and wall in place. */
  towns: readonly Town[] = []

  // Peak freshwater depth in each block, and whether it or a neighbour is wet.
  freshwater = new Uint8Array(blocks * blocks)
  nearWater = new Uint8Array(blocks * blocks)
  indexWater() {
    for (let z = 0; z < width; z++)
      for (let x = 0; x < width; x++) {
        const water = this.water[z * width + x]
        if (!water) continue
        const at = Math.floor(z / block) * blocks + Math.floor(x / block)
        this.nearWater[at] = 2
        if (water !== 255) this.freshwater[at] = Math.max(this.freshwater[at], depth(water))
      }
    for (let row = 0; row < blocks; row++)
      for (let col = 0; col < blocks; col++) {
        if (this.nearWater[row * blocks + col] !== 2) continue
        for (let r = Math.max(0, row - 1); r <= Math.min(blocks - 1, row + 1); r++)
          for (let c = Math.max(0, col - 1); c <= Math.min(blocks - 1, col + 1); c++)
            this.nearWater[r * blocks + c] ||= 1
      }
  }

  // Include both sides of the reconstruction kernel, also across tile seams.
  hasFreshwater(x: number, z: number, size: number, minDm: number) {
    const cell = block * step, reach = 2 * step
    const endX = Math.min(blocks - 1, Math.floor((x + size + limit + reach) / cell))
    const endZ = Math.min(blocks - 1, Math.floor((z + size + limit + reach) / cell))
    const startX = Math.max(0, Math.floor((x + limit - reach) / cell))
    const startZ = Math.max(0, Math.floor((z + limit - reach) / cell))
    for (let row = startZ; row <= endZ; row++)
      for (let col = startX; col <= endX; col++)
        if (this.freshwater[row * blocks + col] > minDm) return true
    return false
  }

  put(row: number, col: number, bytes: Uint8Array) {
    if (bytes.length !== 3 * count + 13 * few) throw Error('Invalid world tile')
    for (let z = 0, k = 0; z < side; z++) {
      let h = 0
      let i = (row * (side - 1) + z) * width + col * (side - 1)
      for (let x = 0; x < side; x++, i++, k++) {
        h = (h + bytes[k] + (bytes[k + count] << 8)) & 65535
        this.head[i] = h
        this.water[i] = bytes[k + 2 * count]
      }
    }
    for (let z = 0; z < half; z++) {
      const i = (row * (half - 1) + z) * wide + col * (half - 1)
      const plane = (p: number) => bytes.subarray(3 * count + p * few + z * half, 3 * count + p * few + (z + 1) * half)
      this.flow.set(plane(0), i)
      this.glacier.set(plane(1), i)
      const low = plane(2), high = plane(3)
      for (let x = 0; x < half; x++) this.shore[i + x] = low[x] | (high[x] << 8)
      for (let p = 0; p * covers < this.habitat.length; p++) this.habitat.set(plane(4 + p), p * covers + i)
    }
  }
}

/** The whole map at 200 m: ground, lakes, forest and ice. */
export class Chart {
  readonly cols = survey.map.cols
  readonly rows = survey.map.rows
  readonly height = new Float32Array(this.cols * this.rows)
  readonly lake: Uint8Array
  readonly canopy: Uint8Array
  readonly ice: Uint8Array
  constructor(bytes: Uint8Array) {
    const n = this.cols * this.rows
    if (bytes.length !== 5 * n) throw Error('Invalid world chart')
    for (let z = 0, i = 0; z < this.rows; z++)
      for (let x = 0, h = 0; x < this.cols; x++, i++) {
        h = (h + bytes[i] + (bytes[i + n] << 8)) & 65535
        this.height[i] = h * 0.1 - 1000
      }
    this.lake = bytes.subarray(2 * n, 3 * n)
    this.canopy = bytes.subarray(3 * n, 4 * n)
    this.ice = bytes.subarray(4 * n, 5 * n)
  }
}

export let region: Region | undefined
export let chart: Chart | undefined

export async function loadRegion(
  read: (name: string) => Promise<Uint8Array>,
  surface = false,
  chartOnly = false,
) {
  const data = new Region(chartOnly)
  const tiles = Array.from({ length: 25 }, async (_, k) => {
    const row = Math.floor(k / 5), col = k % 5
    data.put(row, col, await read(`${row}-${col}`))
  })
  const [map, material, ways, towns] = await Promise.all([
    read('chart'), surface ? read('surface') : undefined, chartOnly ? undefined : read('ways'),
    chartOnly ? undefined : read('towns'), ...tiles])
  data.surface = material
  data.ways = ways
  if (towns) data.towns = JSON.parse(new TextDecoder().decode(towns))
  data.indexWater()
  chart = new Chart(map)
  region = data
}

/**
 * Metres from the edge of the nearest road or trail, negative on its bed.
 * Nodes hold the distance with a sign for the side, so it stays straight
 * across the middle. Where two sides meet far from any bed the sign means
 * nothing and only the distance counts.
 */
export function wayGap(x: number, z: number) {
  const data = region?.ways
  if (!data || Math.abs(x) >= limit || Math.abs(z) >= limit) return Infinity
  const u = (x + limit) / broad, v = (z + limit) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, f = u - a, g = v - b
  const near = [data[i], data[i + 1], data[i + wide], data[i + wide + 1]]
  if (near.every(n => n === 255)) return Infinity
  const twisted = Math.max(...near) - Math.min(...near) > 60
  const [p, q, r, s] = near.map(n => twisted ? Math.abs(n - 128) / 2 : (n - 128) / 2)
  const half = Math.max(data[covers + i], data[covers + i + 1], data[covers + i + wide], data[covers + i + wide + 1]) / 50
  return Math.abs((p + (q - p) * f) * (1 - g) + (r + (s - r) * f) * g) - half
}

const chartWorker = typeof self !== 'undefined' && typeof document === 'undefined' && self.name === 'world-sim-chart'
const requested = typeof location !== 'undefined' &&
  (typeof document !== 'undefined' || chartWorker || self.name === 'world-sim')

async function readPlane(name: string) {
  const response = await fetch(`/worldsim/${name}.bin`)
  if (!response.ok || !response.body) throw Error(`Missing world survey data: ${name}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export const worldReady = requested ? loadRegion(readPlane, typeof document !== 'undefined', chartWorker) : undefined

/** Cubic through the nodes of the whole map, metres above the sea. */
export function farHeight(x: number, z: number) {
  if (!chart) return 0
  const { height, cols, rows } = chart, { cell, west, north } = survey.map
  const u = clip((x - west) / cell - 0.5, 0, cols - 1.001), v = clip((z - north) / cell - 0.5, 0, rows - 1.001)
  const a = Math.floor(u), b = Math.floor(v)
  const across = (row: number) => {
    const at = clip(row, 0, rows - 1) * cols
    return cubic(height[at + Math.max(0, a - 1)], height[at + a], height[at + Math.min(cols - 1, a + 1)],
      height[at + Math.min(cols - 1, a + 2)], u - a)
  }
  return cubic(across(b - 1), across(b), across(b + 1), across(b + 2), v - b)
}

function far(plane: 'lake' | 'canopy' | 'ice', x: number, z: number) {
  if (!chart) return 0
  const { cols, rows } = chart, { cell, west, north } = survey.map
  const u = clip((x - west) / cell - 0.5, 0, cols - 1.001), v = clip((z - north) / cell - 0.5, 0, rows - 1.001)
  const a = Math.floor(u), b = Math.floor(v), i = b * cols + a, tx = u - a, tz = v - b
  const p = chart[plane]
  return (1 - tz) * ((1 - tx) * p[i] + tx * p[i + 1]) + tz * ((1 - tx) * p[i + cols] + tx * p[i + cols + 1])
}
/** Forest and glacier beyond the square, each 0 to 1. */
export const farCanopy = (x: number, z: number) => far('canopy', x, z) / 255
export const farIce = (x: number, z: number) => far('ice', x, z) / 255

const clip = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)
const cubic = (p: number, q: number, r: number, s: number, t: number) =>
  q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)))

// Bilinear on the 20 m lattice.
function cover(plane: ArrayLike<number>, x: number, z: number) {
  const u = clip((x + limit) / broad, 0, wide - 1), v = clip((z + limit) / broad, 0, wide - 1)
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, tx = u - a, tz = v - b
  return (1 - tz) * ((1 - tx) * plane[i] + tx * plane[i + 1]) + tz * ((1 - tx) * plane[i + wide] + tx * plane[i + wide + 1])
}
/** Metres to the sea, negative in it. Holds at 300 m inland and out. */
export const shoreDistance = (data: Region, x: number, z: number) => cover(data.shore, x, z) * 0.1
export const glacierCover = (data: Region, x: number, z: number) => cover(data.glacier, x, z) / 255

// 255 denotes the sea, whose bank comes from shoreDistance.
// 1..220 are lake depths in dm, 221..254 are channel depths in dm + 220.
function depth(code: number) {
  return code === 255 ? 0 : code > 220 ? code - 220 : code
}

function bed(data: Region, i: number) {
  return data.head[i] - depth(data.water[i])
}

function lakeWeight(w: Uint8Array, i: number, tx: number, tz: number) {
  return (1 - tx) * (1 - tz) * +lake(w[i]) + tx * (1 - tz) * +lake(w[i + 1])
    + (1 - tx) * tz * +lake(w[i + width]) + tx * tz * +lake(w[i + width + 1])
}

// Round off the facets of dry land with a cubic through the same nodes, and
// report how much bare rock to add. Zero over the whole of any cell that
// touches water.
export function ruggedness(data: Region, x: number, z: number) {
  const none = { crag: 0, rise: 0 }
  const u = (x + limit) / step, v = (z + limit) / step
  const a = Math.floor(u), b = Math.floor(v)
  if (a < 2 || b < 2 || a > width - 4 || b > width - 4) return none
  const i = b * width + a, tx = u - a, tz = v - b
  const { head: h, water: w } = data
  const wet = data.nearWater[Math.floor(b / block) * blocks + Math.floor(a / block)]
  if (wet) for (let row = -width; row <= 2 * width; row += width)
    if (w[i + row - 1] | w[i + row] | w[i + row + 1] | w[i + row + 2]) return none
  // Zero beside water, so nothing added here dams a stream or lifts a shore.
  const calm = (k: number) => {
    if (wet) for (let row = -2 * width; row <= 2 * width; row += width)
      if (w[k + row - 2] | w[k + row - 1] | w[k + row] | w[k + row + 1] | w[k + row + 2]) return 0
    return 1
  }
  const c0 = calm(i), c1 = calm(i + 1), c2 = calm(i + width), c3 = calm(i + width + 1)
  const mix = (p: number, q: number, r: number, s: number) =>
    (1 - tz) * ((1 - tx) * p + tx * q) + tz * ((1 - tx) * r + tx * s)
  const dry = mix(c0, c1, c2, c3)
  if (!dry) return none
  const steep = (k: number) => {
    const slope = Math.hypot(h[k + 1] - h[k - 1], h[k + width] - h[k - width]) / (20 * step)
    const t = clip((slope - 0.42) / 0.5, 0, 1)
    return t * t * (3 - 2 * t)
  }
  const crag = mix(c0 && steep(i), c1 && steep(i + 1), c2 && steep(i + width), c3 && steep(i + width + 1))
  const across = (k: number) => cubic(h[k - 1], h[k], h[k + 1], h[k + 2], tx)
  const curved = cubic(across(i - width), across(i), across(i + width), across(i + 2 * width), tz)
  const flat = mix(h[i], h[i + 1], h[i + width], h[i + width + 1])
  return { crag, rise: dry * (curved - flat) * 0.1 }
}

export function elevation(data: Region, x: number, z: number, waterDepth = Math.max(0, signedInland(x, z, data))) {
  const u = (x + limit) / step, v = (z + limit) / step
  const a = Math.max(0, Math.min(width - 2, Math.floor(u)))
  const b = Math.max(0, Math.min(width - 2, Math.floor(v)))
  const i = b * width + a, tx = Math.max(0, Math.min(1, u - a)), tz = Math.max(0, Math.min(1, v - b))
  const terrain = ((1 - tz) * ((1 - tx) * bed(data, i) + tx * bed(data, i + 1))
    + tz * ((1 - tx) * bed(data, i + width) + tx * bed(data, i + width + 1))) * 0.1
  const w = data.water
  if (!(channel(w[i]) || channel(w[i+1]) || channel(w[i+width]) || channel(w[i+width+1]))) return terrain

  // A diagonal stream crosses a cell between two high, dry corners. Using
  // the bilinear bed there sends the river uphill at every node. Interpolate
  // hydraulic head only between stream nodes, then cut the same signed
  // channel used by contact and the renderer. Ease back into the dry bank
  // and fade out continuously toward any lake corner so mixed lake outlets
  // keep their common lake level without jumping across shared stream edges.
  const a0 = (1-tx)*(1-tz)*channel(w[i]), a1 = tx*(1-tz)*channel(w[i+1])
  const b0 = (1-tx)*tz*channel(w[i+width]), b1 = tx*tz*channel(w[i+width+1])
  const weight = a0 + a1 + b0 + b1
  if (!weight) return terrain
  const lakeFade = Math.max(0, 1 - lakeWeight(w, i, tx, tz) / .15)
  if (!lakeFade) return terrain
  const head = data.head
  const level = .1 * (a0*head[i] + a1*head[i+1] + b0*head[i+width] + b1*head[i+width+1]) / weight
  const t = Math.min(1, weight / .3) * lakeFade
  return terrain + (level - waterDepth - terrain) * t*t*(3-2*t)
}

function channel(code: number) {
  return code > 220 && code < 255 ? 1 : 0
}

// Uniform cubic B-spline. Filtering occupancy independently of depth keeps
// shallow diagonal links connected even where they meet deep channels.
function coverage(left: number, a: number, b: number, right: number, t: number) {
  const u = 1 - t
  return (left*u*u*u + a*(4 - 6*t*t + 3*t*t*t)
    + b*(4 - 6*u*u + 3*u*u*u) + right*t*t*t) / 6
}

function channelAt(w: Uint8Array, row: number, col: number) {
  const r = row < 0 ? 0 : row >= width ? width - 1 : row
  const c = col < 0 ? 0 : col >= width ? width - 1 : col
  return channel(w[r * width + c])
}

function channelRow(w: Uint8Array, row: number, col: number, t: number) {
  return coverage(
    channelAt(w, row, col - 1),
    channelAt(w, row, col),
    channelAt(w, row, col + 1),
    channelAt(w, row, col + 2),
    t,
  )
}

function lake(code: number) {
  return code > 0 && code <= 220
}

function lakeCell(w: Uint8Array, i: number) {
  return lake(w[i]) || lake(w[i+1]) || lake(w[i+width]) || lake(w[i+width+1])
}

// Match signedInland at mixed outlets.
export function freshwaterKind(x: number, z: number) {
  if (!region || Math.abs(x) >= limit || Math.abs(z) >= limit) return
  const a = Math.min(width - 2, Math.floor((x + limit) / step))
  const b = Math.min(width - 2, Math.floor((z + limit) / step))
  const i = b * width + a
  const w = region.water
  if (lakeCell(w, i)) return 'lake'
  if (channel(w[i]) || channel(w[i+1]) || channel(w[i+width]) || channel(w[i+width+1])) return 'stream'
}

// Continue the water plane below the bank. Clamping here would snap the
// shoreline to the next dry vertex of the terrain mesh.
export function signedInland(x: number, z: number, data = region) {
  if (!data) return -0.25
  if (Math.abs(x) >= limit || Math.abs(z) >= limit) return far('lake', x, z) * 0.1 || -0.25
  const u = (x + limit) / step, v = (z + limit) / step
  const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
  const i = b * width + a, tx = Math.min(1, u - a), tz = Math.min(1, v - b)
  const w = data.water
  const nw = depth(w[i]), ne = depth(w[i+1]), sw = depth(w[i+width]), se = depth(w[i+width+1])
  if (!(nw || ne || sw || se)) return -0.25
  const h = (1-tz)*((1-tx)*nw+tx*ne) + tz*((1-tx)*sw+tx*se)
  // Lake depths are measured from a common level. Preserve that level once
  // inside the lake cell, while matching the stream spline across a shared
  // stream-only cell boundary so bed elevation stays continuous everywhere.
  const lakeFade = Math.max(0, 1 - lakeWeight(w, i, tx, tz) / .15)
  if (!lakeFade) return h * 0.1
  const cover = coverage(
    channelRow(w, b - 1, a, tx),
    channelRow(w, b, a, tx),
    channelRow(w, b + 1, a, tx),
    channelRow(w, b + 2, a, tx),
    tz,
  )
  const bank = (cover - 0.31) / 0.35
  const a0 = (1-tx)*(1-tz)*channel(w[i]), a1 = tx*(1-tz)*channel(w[i+1])
  const b0 = (1-tx)*tz*channel(w[i+width]), b1 = tx*tz*channel(w[i+width+1])
  const weight = a0 + a1 + b0 + b1
  const peak = weight ? (a0*nw + a1*ne + b0*sw + b1*se) / weight : 0
  const streamDepth = Math.min(h, bank * peak) * 0.1
  if (!lakeCell(w, i)) return streamDepth
  const s = lakeFade * lakeFade * (3 - 2 * lakeFade)
  return h * 0.1 + (streamDepth - h * 0.1) * s
}

export function inland(x: number, z: number) {
  return Math.max(0, signedInland(x, z))
}

export function runoff(x: number, z: number, followStream = false) {
  if (!region || Math.abs(x) >= limit || Math.abs(z) >= limit) return
  const u = (x + limit) / step, v = (z + limit) / step
  let col = Math.round(u), row = Math.round(v)
  // The reconstructed bank can be nearer a dry corner than either
  // stream node. Do not switch off the current halfway down each link.
  if (followStream && !channel(region.water[row * width + col])) {
    const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
    let best = Infinity
    for (let j = b; j <= b + 1; j++) for (let k = a; k <= a + 1; k++) {
      const d = (u-k)**2 + (v-j)**2
      if (d < best && channel(region.water[j*width+k])) {
        col = k
        row = j
        best = d
      }
    }
  }
  const water = region.water[row * width + col]
  const flow = region.flow[Math.min(wide - 1, row + 1 >> 1) * wide + Math.min(wide - 1, col + 1 >> 1)]
  return { angle: (flow & 7) * Math.PI / 4, area: 2 ** ((flow >> 3) / 2), stream: water > 220 && water < 255 }
}

// Bilinear lookup on the 20 m lattice. Two square-root densities
// share a byte. Interpolate after decoding so cover is linear across seams.
function density(data: Uint8Array, i: number, tx: number, tz: number, field: number) {
  const k = i + (field >> 1) * covers
  const shift = (field & 1) * 4
  const nw = (data[k] >> shift) & 15, ne = (data[k + 1] >> shift) & 15
  const sw = (data[k + wide] >> shift) & 15, se = (data[k + wide + 1] >> shift) & 15
  return ((1 - tz) * ((1 - tx) * nw * nw + tx * ne * ne)
    + tz * ((1 - tx) * sw * sw + tx * se * se)) / 225
}
/** How closed the trees stand, 0 to 1: the one part of the ecology that a wheel asks for at every step. */
export function canopyAt(x: number, z: number) {
  if (!region?.habitat.length || Math.abs(x) > limit || Math.abs(z) > limit) return 0
  const u = (x + limit) / broad, v = (z + limit) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  return density(region.habitat, b * wide + a, u - a, v - b, 11)
}
export function ecology(x: number, z: number) {
  if (!region?.habitat.length || Math.abs(x) > limit || Math.abs(z) > limit) return
  const u = (x + limit) / broad, v = (z + limit) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, tx = u - a, tz = v - b
  const data = region.habitat
  const sample = (field: number) => density(data, i, tx, tz, field)
  return {
    blackSpruce: sample(0), whiteSpruce: sample(1), birch: sample(2), aspen: sample(3),
    balsamPoplar: sample(4), willow: sample(5), alder: sample(6), dwarfBirch: sample(7),
    tussock: sample(8), heath: sample(9), scree: sample(10), canopy: sample(11),
    moisture: sample(12), wetness: sample(13), soil: sample(14), permafrost: sample(15),
    burnAge: data[i + (tx < 0.5 ? 0 : 1) + (tz < 0.5 ? 0 : wide) + 8 * covers],
  }
}
