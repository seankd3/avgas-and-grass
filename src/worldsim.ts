// A tile includes the east and south edge of its neighbour. Assemble a single
// lattice before constructing the world so synchronous collision and worker
// samples agree, even on an LOD boundary.
const side = 441
const count = side * side
const width = 2201
export const surveyWidth = width
const cells = width * width
const limit = 22000
const blocks = Math.ceil(width / 8)

export class Region {
  head = new Uint16Array(cells)
  flow = new Uint8Array(cells)
  water = new Uint8Array(cells)
  habitat: Uint8Array
  constructor(chartOnly = false) {
    // The chart worker only prints elevation and water.
    this.habitat = new Uint8Array(chartOnly ? 0 : 9 * cells)
  }
  surface?: Uint8Array
  // Zero beside water, so nothing added here dams a stream or lifts a shore.
  // Dry land counts from 1, on gentle ground, up to 255 on an open face.
  crag?: Uint8Array
  indexCrags() {
    const crag = this.crag = new Uint8Array(cells)
    const { head, water } = this
    for (let z = 1; z < width - 1; z++)
      for (let i = z * width + 1, end = i + width - 2; i < end; i++) {
        const slope = Math.hypot(head[i + 1] - head[i - 1], head[i + width] - head[i - width]) / 400
        if (water[i] | water[i - 1] | water[i + 1] | water[i - width] | water[i + width] |
            water[i - width - 1] | water[i - width + 1] | water[i + width - 1] | water[i + width + 1]) continue
        const t = Math.max(0, Math.min(1, (slope - 0.42) / 0.5))
        crag[i] = 1 + Math.round(254 * t * t * (3 - 2 * t))
      }
  }

  // One bit of information per 160 m square avoids evaluating all three
  // analytic tidal systems at every inland terrain sample. Include a full
  // block of halo so sub-grid bends and the transition band stay exact.
  coast = new Uint8Array(blocks * blocks)
  freshwater = new Uint8Array(blocks * blocks)
  indexWater() {
    for (let z = 0; z < width; z++) {
      for (let x = 0; x < width; x++) {
        const water = this.water[z * width + x]
        if (!water) continue
        const block = (z >> 3) * blocks + (x >> 3)
        if (water === 255) this.coast[block] = 2
        else this.freshwater[block] = Math.max(this.freshwater[block], depth(water))
      }
    }
    for (let row = 0; row < blocks; row++) {
      for (let col = 0; col < blocks; col++) {
        if (this.coast[row * blocks + col] !== 2) continue
        for (let j = -1; j <= 1; j++) {
          const r = row + j
          if (r < 0 || r >= blocks) continue
          for (let k = -1; k <= 1; k++) {
            const c = col + k
            if (c < 0 || c >= blocks) continue
            const at = r * blocks + c
            if (this.coast[at] === 0) this.coast[at] = 1
          }
        }
      }
    }
  }
  nearTide(x: number, z: number) {
    const col = Math.floor((x + limit) / 160),
      row = Math.floor((z + limit) / 160)
    if (col < 0 || col >= blocks || row < 0 || row >= blocks) return 0
    return this.coast[row * blocks + col]
  }

  // Include both sides of the reconstruction kernel, also across tile seams.
  hasFreshwater(x: number, z: number, size: number, minDm: number) {
    const endX = Math.min(blocks - 1, Math.floor((x + size + limit + 40) / 160))
    const endZ = Math.min(blocks - 1, Math.floor((z + size + limit + 40) / 160))
    const startX = Math.max(0, Math.floor((x + limit - 40) / 160))
    const startZ = Math.max(0, Math.floor((z + limit - 40) / 160))
    for (let row = startZ; row <= endZ; row++)
      for (let col = startX; col <= endX; col++)
        if (this.freshwater[row * blocks + col] > minDm) return true
    return false
  }

  put(row: number, col: number, bytes: Uint8Array) {
    if (bytes.length !== 13 * count) throw Error('Invalid world tile')
    let k = 0
    for (let z = 0; z < side; z++) {
      let h = 0
      let i = (row * (side - 1) + z) * width + col * (side - 1)
      for (let p = 0; p * cells < this.habitat.length; p++) {
        const offset = (4 + p) * count + k
        this.habitat.set(bytes.subarray(offset, offset + side), p * cells + i)
      }
      for (let x = 0; x < side; x++, i++, k++) {
        h = (h + bytes[k] + (bytes[k + count] << 8)) & 65535
        this.head[i] = h
        this.flow[i] = bytes[k + 2 * count]
        this.water[i] = bytes[k + 3 * count]
      }
    }
  }
}

export let region: Region | undefined

export async function loadRegion(
  read: (row: number, col: number) => Promise<Uint8Array>,
  surface?: Promise<Uint8Array>,
  chartOnly = false,
) {
  const data = new Region(chartOnly)
  const tiles = Array.from({ length: 25 }, async (_, k) => {
    const row = Math.floor(k / 5), col = k % 5
    data.put(row, col, await read(row, col))
  })
  const [material] = await Promise.all([surface, ...tiles])
  data.surface = material
  data.indexWater()
  if (!chartOnly) data.indexCrags()
  region = data
}

const chartWorker = typeof self !== 'undefined' && typeof document === 'undefined' && self.name === 'world-sim-chart'
const requested = typeof location !== 'undefined' && (typeof document === 'undefined'
  ? chartWorker || self.name === 'world-sim'
  : new URLSearchParams(location.search).get('world') !== 'analytic')

async function readPlane(name: string) {
  const response = await fetch(`/worldsim/${name}.bin`)
  if (!response.ok || !response.body) throw Error(`Missing world survey data: ${name}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export const worldReady = requested ? loadRegion(
  (row, col) => readPlane(`${row}-${col}`),
  typeof document === 'undefined' ? undefined : readPlane('surface'),
  chartWorker,
) : undefined

// 255 denotes the tidal system, whose precise banks still come from land.ts.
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

// Round off the 20 m facets of dry land with a cubic through the same nodes,
// and report how much bare rock to add. Zero over the whole of any cell that
// touches water.
export function ruggedness(data: Region, x: number, z: number) {
  const none = { crag: 0, rise: 0 }
  if (!data.crag) return none
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.floor(u), b = Math.floor(v)
  if (a < 1 || b < 1 || a > width - 3 || b > width - 3) return none
  const i = b * width + a, tx = u - a, tz = v - b
  const c = data.crag
  const c0 = c[i], c1 = c[i + 1], c2 = c[i + width], c3 = c[i + width + 1]
  const mix = (p: number, q: number, r: number, s: number) =>
    (1 - tz) * ((1 - tx) * p + tx * q) + tz * ((1 - tx) * r + tx * s)
  const dry = mix(c0 && 1, c1 && 1, c2 && 1, c3 && 1)
  if (!dry) return none
  const crag = c0 + c1 + c2 + c3 > 4 ? (mix(c0, c1, c2, c3) - dry) / 254 : 0
  const h = data.head
  const across = (k: number) => {
    const p = h[k - 1], q = h[k], r = h[k + 1], s = h[k + 2]
    return q + 0.5 * tx * (r - p + tx * (2 * p - 5 * q + 4 * r - s + tx * (3 * (q - r) + s - p)))
  }
  const p = across(i - width), q = across(i), r = across(i + width), s = across(i + 2 * width)
  const curved = q + 0.5 * tz * (r - p + tz * (2 * p - 5 * q + 4 * r - s + tz * (3 * (q - r) + s - p)))
  const flat = mix(h[i], h[i + 1], h[i + width], h[i + width + 1])
  return { crag, rise: dry * (curved - flat) * 0.1 }
}

export function elevation(data: Region, x: number, z: number, waterDepth = Math.max(0, signedInland(x, z, data))) {
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.max(0, Math.min(width - 2, Math.floor(u)))
  const b = Math.max(0, Math.min(width - 2, Math.floor(v)))
  const i = b * width + a, tx = Math.max(0, Math.min(1, u - a)), tz = Math.max(0, Math.min(1, v - b))
  const terrain = ((1 - tz) * ((1 - tx) * bed(data, i) + tx * bed(data, i + 1))
    + tz * ((1 - tx) * bed(data, i + width) + tx * bed(data, i + width + 1))) * 0.1
  const w = data.water
  if (!(channel(w[i]) || channel(w[i+1]) || channel(w[i+width]) || channel(w[i+width+1]))) return terrain

  // A diagonal stream crosses a cell between two high, dry corners. Using
  // the bilinear bed there sends the river uphill every 20 m. Interpolate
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
  const a = Math.min(width - 2, Math.floor((x + limit) / 20))
  const b = Math.min(width - 2, Math.floor((z + limit) / 20))
  const i = b * width + a
  const w = region.water
  if (lakeCell(w, i)) return 'lake'
  if (channel(w[i]) || channel(w[i+1]) || channel(w[i+width]) || channel(w[i+width+1])) return 'stream'
}

// Continue the water plane below the bank. Clamping here would snap the
// shoreline to the next dry vertex of the terrain mesh.
export function signedInland(x: number, z: number, data = region) {
  if (!data || Math.abs(x) >= limit || Math.abs(z) >= limit) return -0.25
  const u = (x + limit) / 20, v = (z + limit) / 20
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
  const u = (x + limit) / 20, v = (z + limit) / 20
  let i = Math.round(v) * width + Math.round(u)
  // The reconstructed bank can be nearer a dry corner than either
  // stream node. Do not switch off the current halfway down each link.
  if (followStream && !channel(region.water[i])) {
    const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
    let best = Infinity
    for (let j = b; j <= b + 1; j++) for (let k = a; k <= a + 1; k++) {
      const d = (u-k)**2 + (v-j)**2
      if (d < best && channel(region.water[j*width+k])) {
        i = j*width+k
        best = d
      }
    }
  }
  const flow = region.flow[i], water = region.water[i]
  return { angle: (flow & 7) * Math.PI / 4, area: 2 ** ((flow >> 3) / 2), stream: water > 220 && water < 255 }
}

// Bilinear lookup in the same lattice as terrain. Two square-root densities
// share a byte. Interpolate after decoding so cover is linear across seams.
export function ecology(x: number, z: number) {
  if (!region?.habitat.length || Math.abs(x) > limit || Math.abs(z) > limit) return
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
  const i = b * width + a, tx = u - a, tz = v - b
  const data = region.habitat
  function sample(field: number) {
    const k = i + (field >> 1) * cells
    const shift = (field & 1) * 4
    const nw = (data[k] >> shift) & 15, ne = (data[k + 1] >> shift) & 15
    const sw = (data[k + width] >> shift) & 15, se = (data[k + width + 1] >> shift) & 15
    return ((1 - tz) * ((1 - tx) * nw * nw + tx * ne * ne)
      + tz * ((1 - tx) * sw * sw + tx * se * se)) / 225
  }
  return {
    blackSpruce: sample(0), whiteSpruce: sample(1), birch: sample(2), aspen: sample(3),
    balsamPoplar: sample(4), willow: sample(5), alder: sample(6), dwarfBirch: sample(7),
    tussock: sample(8), heath: sample(9), scree: sample(10), canopy: sample(11),
    moisture: sample(12), wetness: sample(13), soil: sample(14), permafrost: sample(15),
    burnAge: data[i + (tx < 0.5 ? 0 : 1) + (tz < 0.5 ? 0 : width) + 8 * cells],
  }
}
