// A tile includes the east and south edge of its neighbour. Assemble a single
// lattice before constructing the world so synchronous collision and worker
// samples agree, even on an LOD boundary.
const side = 441
const count = side * side
const across = 5
const width = across * (side - 1) + 1
const cells = width * width
const limit = 22000
const blocks = Math.ceil(width / 8)
const blockCount = blocks * blocks
const habitatOffset = 4 * cells + 2 * blockCount
const canShare = typeof document !== 'undefined' && globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'

export class Region {
  head: Uint16Array
  flow: Uint8Array
  water: Uint8Array
  habitat: Uint8Array
  coast: Uint8Array
  freshwater: Uint8Array
  constructor(chartOnly = false, survey?: SharedArrayBuffer) {
    // The game is the only writer. Publish the completed lattice to the
    // workers after indexing water. The chart never needs habitat or surface.
    const habitatBytes = chartOnly ? 0 : 9 * cells
    const bytes = habitatOffset + habitatBytes
    const store = survey ?? (canShare ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes))
    this.head = new Uint16Array(store, 0, cells)
    this.flow = new Uint8Array(store, 2 * cells, cells)
    this.water = new Uint8Array(store, 3 * cells, cells)
    this.coast = new Uint8Array(store, 4 * cells, blockCount)
    this.freshwater = new Uint8Array(store, 4 * cells + blockCount, blockCount)
    this.habitat = new Uint8Array(store, habitatOffset, habitatBytes)
  }
  surface?: Uint8Array

  // One bit of information per 160 m square avoids evaluating all three
  // analytic tidal systems at every inland terrain sample. Include a full
  // block of halo so sub-grid bends and the transition band stay exact.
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
    const start = (row * width + col) * (side - 1)
    const { head, flow, water, habitat } = this
    // Only head is delta coded. Reset at each row and let the Uint16
    // stores handle wraparound when a difference represents a descent.
    for (let k = 0, j = start; k < count; j += width) {
      let h = 0
      for (let x = 0; x < side; x++, k++) {
        h += bytes[k] | (bytes[k + count] << 8)
        head[j + x] = h
      }
    }
    // Copy one plane at a time, including both shared edges. Interleaving
    // all the fields would jump almost 5 MB between adjacent row copies.
    function copyPlane(target: Uint8Array, src: number, dst = start) {
      for (let z = 0; z < side; z++, src += side, dst += width)
        target.set(bytes.subarray(src, src + side), dst)
    }
    copyPlane(flow, 2 * count)
    copyPlane(water, 3 * count)
    for (let p = 0; p * cells < habitat.length; p++)
      copyPlane(habitat, (4 + p) * count, start + p * cells)
  }
}

export let region: Region | undefined

export async function loadRegion(
  read?: (row: number, col: number) => Promise<Uint8Array>,
  surface?: Promise<Uint8Array>,
  chartOnly = false,
) {
  const data = new Region(chartOnly)
  // Each built-in reader inflates a 2.5 MB tile. Bound the live streams
  // independently in the game and each worker. Custom readers continue
  // to own their I/O schedule and can resolve in any order.
  const total = across * across
  let next = 0, stopped = false
  function stop(error: unknown): never {
    stopped = true
    throw error
  }
  const material = surface?.catch(stop)
  const tiles = Array.from({ length: read ? total : 6 }, async () => {
    try {
      while (!stopped && next < total) {
        const k = next++, row = Math.floor(k / across), col = k % across
        const bytes = await (read ? read(row, col) : readPlane(`${row}-${col}`))
        if (!stopped) data.put(row, col, bytes)
      }
    } catch (error) {
      stop(error)
    }
  })
  const [extra] = await Promise.all([material, ...tiles])
  data.surface = extra
  data.indexWater()
  region = data
}

const workerName = typeof self !== 'undefined' && typeof document === 'undefined' ? self.name : ''
const chartWorker = workerName === 'world-sim-chart'
const requested = typeof location !== 'undefined' && (typeof document === 'undefined'
  ? chartWorker || workerName === 'world-sim'
  : new URLSearchParams(location.search).get('world') !== 'analytic')

async function readPlane(name: string) {
  const response = await fetch(`/worldsim/${name}.bin`)
  if (!response.ok || !response.body) throw Error(`Missing world survey data: ${name}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

type SurveyMessage = { survey: SharedArrayBuffer; chartOnly: boolean }

// In an isolated standalone window, send the decoded map before any jobs.
// Dev servers without isolation and early callers can still load their own.
export function worldWorker(create: (name: string) => Worker, chartOnly = false) {
  if (!worldReady) return create('')
  const survey = region?.head.buffer
  if (!canShare || !(survey instanceof SharedArrayBuffer)) return create(chartOnly ? 'world-sim-chart' : 'world-sim')
  const worker = create('shared-survey')
  worker.postMessage({ survey, chartOnly } satisfies SurveyMessage)
  return worker
}

function receiveSurvey() {
  return new Promise<void>((resolve, reject) => {
    self.addEventListener('message', (event: MessageEvent<SurveyMessage>) => {
      // This first message is private to the survey, not a terrain or tree job.
      event.stopImmediatePropagation()
      try {
        region = new Region(event.data.chartOnly, event.data.survey)
        resolve()
      } catch (error) {
        reject(error)
      }
    }, { once: true })
  })
}

export const worldReady = workerName === 'shared-survey' ? receiveSurvey() :
  requested ? loadRegion(undefined, typeof document === 'undefined' ? undefined : readPlane('surface'), chartWorker) : undefined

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

// Small footprints rarely touch water, even in a 160 m block containing a
// creek. Only the four corners of each overlapping 20 m cell can make
// signedInland differ from its dry value.
export function touchesFreshwater(x: number, z: number, radius: number) {
  if (!region?.hasFreshwater(x - radius, z - radius, 2 * radius, 0)) return false
  for (let u = Math.floor((x - radius) / 20) * 20; u <= x + radius; u += 20)
    for (let v = Math.floor((z - radius) / 20) * 20; v <= z + radius; v += 20)
      if (freshwaterKind(u + 10, v + 10)) return true
  return false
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
