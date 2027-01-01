import survey from './survey.json'
import type { Town } from './clearings'
import { pave } from './ways'

// The land comes from tools/alaska. All of it is stored at 10 m in squares of
// 8.8 km, and once more at 200 m in a single chart. The game holds five by five
// squares, 44 km across, and swaps rows of them as the player travels (roam.ts).
// Around home they never leave, so whatever stands there keeps its ground.
//
// Each square includes the east and south edge of its neighbour. They are
// joined into single lattices, so collision and worker samples agree, even on
// an LOD boundary.
const step = 10, broad = 20
const side = 881, half = 441, across = 5
/** Metres along one stored square, and along all that is held at once. */
export const squareSize = 8800, heldSize = across * squareSize
const limit = heldSize / 2
export const surveyWidth = across * (side - 1) + 1
const width = surveyWidth
export const coverWidth = across * (half - 1) + 1
const wide = coverWidth
const cells = width * width, count = side * side
const covers = wide * wide, few = half * half
// One entry of the water index covers 16 cells, 160 m.
const block = 16, blocksAlong = (side - 1) / block
const blocks = across * blocksAlong
export const surveyStep = step

type Read = (name: string) => Promise<Uint8Array>
/** What a holder of land has use for. */
type Need = 'all' | 'surface' | 'chart'
const stored = new Set(survey.tiles)
const pause = () => new Promise<void>(done => setTimeout(done))

// Undo field.py `wrung`: steps along rows, then down them.
function unwring(bytes: Uint8Array, at: number, n: number, visit: (x: number, z: number, value: number) => void, rows = n) {
  const above = new Uint16Array(n), all = n * rows
  for (let z = 0, k = at; z < rows; z++)
    for (let x = 0, run = 0; x < n; x++, k++) {
      const code = bytes[k] | (bytes[k + all] << 8)
      run += (code >>> 1) ^ -(code & 1)
      visit(x, z, above[x] = above[x] + run)
    }
}

// Where the browser allows it the page and its workers read one copy of the
// land. Elsewhere each keeps its own, some 130 MB apiece. Sharing needs the two
// headers set in vite.config.ts.
export const sharing = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
const room = (bytes: number) => (sharing ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes)) as ArrayBuffer
const bytesFor = (n: number) => new Uint8Array(room(n))

/** The arrays of one piece of land. Shared ones can be handed to a worker as they are. */
export type Planes = ReturnType<typeof planesFor>
function planesFor(need: Need) {
  return {
    /** Height of the ground, or of the water over it, in decimetres. */
    head: new Uint16Array(room(2 * cells)),
    water: bytesFor(cells),
    /** Every second node: runoff, plants, glaciers and distance to the sea. */
    flow: bytesFor(covers),
    shore: new Int16Array(room(2 * covers)),
    glacier: bytesFor(covers),
    habitat: bytesFor(need === 'chart' ? 0 : 9 * covers),
    /** Side and distance of the nearest road or trail, then the width of its bed. */
    ways: need === 'chart' ? undefined : bytesFor(2 * covers),
    /** River gravel, then snow. Only the ground's colour needs them. */
    surface: need === 'surface' ? bytesFor(2 * covers) : undefined,
    /** Peak freshwater depth in each block, whether it is wet, and whether it or a neighbour is. */
    freshwater: bytesFor(blocks * blocks),
    wet: bytesFor(blocks * blocks),
    nearWater: bytesFor(blocks * blocks),
  }
}

/** 44 km of land at 10 m. `row` and `col` are its north-west square, counted from home's. */
export class Region {
  /** Metres from home to the first node. */
  readonly left: number
  readonly top: number
  readonly head: Uint16Array
  readonly water: Uint8Array
  readonly flow: Uint8Array
  readonly shore: Int16Array
  readonly glacier: Uint8Array
  readonly habitat: Uint8Array
  readonly ways?: Uint8Array
  readonly surface?: Uint8Array
  readonly freshwater: Uint8Array
  readonly nearWater: Uint8Array
  private readonly wet: Uint8Array
  constructor(readonly row = 0, readonly col = 0, need: Need = 'all', readonly planes: Planes = planesFor(need)) {
    this.left = col * squareSize - limit
    this.top = row * squareSize - limit
    this.head = planes.head
    this.water = planes.water
    this.flow = planes.flow
    this.shore = planes.shore
    this.glacier = planes.glacier
    this.habitat = planes.habitat
    this.ways = planes.ways
    this.surface = planes.surface
    this.freshwater = planes.freshwater
    this.nearWater = planes.nearWater
    this.wet = planes.wet
  }
  /** How far inside the edge a place lies, in metres. */
  within(x: number, z: number) {
    const u = x - this.left, v = z - this.top
    return Math.min(u, v, heldSize - u, heldSize - v)
  }

  private indexWater() {
    this.nearWater.fill(0)
    for (let row = 0; row < blocks; row++)
      for (let col = 0; col < blocks; col++) {
        if (!this.wet[row * blocks + col]) continue
        for (let r = Math.max(0, row - 1); r <= Math.min(blocks - 1, row + 1); r++)
          for (let c = Math.max(0, col - 1); c <= Math.min(blocks - 1, col + 1); c++) this.nearWater[r * blocks + c] = 1
      }
  }

  // Include both sides of the reconstruction kernel, also across tile seams.
  hasFreshwater(x: number, z: number, size: number, minDm: number) {
    const cell = block * step, reach = 2 * step
    const endX = Math.min(blocks - 1, Math.floor((x + size - this.left + reach) / cell))
    const endZ = Math.min(blocks - 1, Math.floor((z + size - this.top + reach) / cell))
    const startX = Math.max(0, Math.floor((x - this.left - reach) / cell))
    const startZ = Math.max(0, Math.floor((z - this.top - reach) / cell))
    for (let row = startZ; row <= endZ; row++)
      for (let col = startX; col <= endX; col++)
        if (this.freshwater[row * blocks + col] > minDm) return true
    return false
  }

  /** Unpack one stored square, `row` and `col` counted from this region's own corner. */
  private put(row: number, col: number, bytes: Uint8Array) {
    if (bytes.length !== 3 * count + 15 * few) throw Error('Invalid world tile')
    const first = row * (side - 1) * width + col * (side - 1)
    unwring(bytes, 0, side, (x, z, h) => { this.head[first + z * width + x] = h })
    const from = row * blocksAlong * blocks + col * blocksAlong, last = blocksAlong - 1
    for (let z = 0, k = 2 * count; z < side; z++) {
      const down = from + Math.min(last, Math.floor(z / block)) * blocks, i = first + z * width
      for (let x = 0; x < side; x++, k++) {
        const code = this.water[i + x] = bytes[k]
        if (!code) continue
        const at = down + Math.min(last, Math.floor(x / block))
        this.wet[at] = 1
        if (code !== 255) this.freshwater[at] = Math.max(this.freshwater[at], depth(code))
      }
    }
    this.settleStreams(first)
    const corner = row * (half - 1) * wide + col * (half - 1), planes = 3 * count
    unwring(bytes, planes, half, (x, z, d) => { this.shore[corner + z * wide + x] = d })
    this.openMouths(first, corner)
    this.joinThreads(first, corner)
    for (let z = 0; z < half; z++) {
      const i = corner + z * wide
      const plane = (p: number) => bytes.subarray(planes + p * few + z * half, planes + p * few + (z + 1) * half)
      this.flow.set(plane(2), i)
      this.glacier.set(plane(3), i)
      for (let p = 0; p * covers < this.habitat.length; p++) this.habitat.set(plane(4 + p), p * covers + i)
      if (this.surface) for (let p = 0; p < 2; p++) this.surface.set(plane(13 + p), p * covers + i)
    }
  }

  /**
   * A steep stream a few nodes wide came down node by node, so two that lie abreast can stand metres
   * apart, and the water folds over humps between them. Even them out along with their neighbours.
   * The edge nodes stay, for the next square holds them too. A real fall is a greater step, and stays.
   */
  private settleStreams(first: number) {
    const { head, water } = this, runs = (i: number) => water[i] > 220 && water[i] < 255
    const beside = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1], uneven = new Set<number>()
    for (let z = 1; z < side - 1; z++) for (let x = 1, i = first + z * width + 1; x < side - 1; x++, i++)
      if (runs(i) && beside.some(n => runs(i + n) ? Math.abs(head[i + n] - head[i]) > 8 : !water[i + n] && head[i + n] > head[i] + 25 && beside.filter(m => runs(i + n + m)).length >= 5)) uneven.add(i)
    // One dry node with the stream about it would stand as a hill that carries water on its sides. The rapids run over it.
    for (let more = true; more;) {
      const rocks = new Set<number>()
      for (const i of uneven) for (const n of beside) {
        const k = i + n, x = (k - first) % width, z = Math.floor((k - first) / width)
        if (x > 0 && z > 0 && x < side - 1 && z < side - 1 && !water[k] && beside.filter(m => runs(k + m)).length >= 5) rocks.add(k)
      }
      for (const k of rocks) {
        const about = beside.filter(m => runs(k + m))
        head[k] = Math.min(head[k], Math.round(about.reduce((sum, m) => sum + head[k + m], 0) / about.length))
      }
      // All at once, or one would count as water for the next.
      for (const k of rocks) {
        water[k] = 222
        uneven.add(k)
      }
      more = rocks.size > 0
    }
    const nodes = Int32Array.from(uneven), next = new Float32Array(nodes.length)
    // The water may sink as it likes, but never rise over a bank.
    const brim = Float32Array.from(nodes, i => beside.reduce((low, n) => water[i + n] ? low : Math.min(low, head[i + n]), Infinity))
    for (let pass = 0; pass < 8; pass++) {
      nodes.forEach((i, k) => {
        let sum = 2 * head[i], all = 2
        for (const n of beside) if (runs(i + n) && Math.abs(head[i + n] - head[i]) < 80) {
          sum += head[i + n]
          all++
        }
        next[k] = Math.min(sum / all, Math.max(head[i], brim[k]))
      })
      nodes.forEach((i, k) => { head[i] = Math.round(next[k]) })
    }
  }

  /**
   * Beaches reach out past the sea of the survey (seaWander). Where a stream ran into it, let the
   * stream run on over the sand, or it would end a stone's throw short of the water. The edge
   * nodes stay, for the next square holds them too.
   */
  private openMouths(first: number, corner: number) {
    const { shore, water, head } = this
    const out = (x: number, z: number) => {
      const i = corner + (z >> 1) * wide + (x >> 1), dx = x & 1, dz = (z & 1) * wide
      return shore[i] + shore[i + dx] + shore[i + dz] + shore[i + dz + dx]
    }
    const mouths: [number, number][] = []
    for (let z = 1; z < side - 1; z++) for (let x = 1, i = first + z * width + 1; x < side - 1; x++, i++)
      if (channel(water[i]) && (water[i - 1] === 255 || water[i + 1] === 255 || water[i - width] === 255 || water[i + width] === 255)) mouths.push([x, z])
    for (let [x, z] of mouths) for (let run = 0; run < 3; run++) {
      let next: [number, number] | undefined, low = Infinity
      for (let j = Math.max(1, z - 1); j <= Math.min(side - 2, z + 1); j++) for (let i = Math.max(1, x - 1); i <= Math.min(side - 2, x + 1); i++)
        if (water[first + j * width + i] === 255 && out(i, j) < low) {
          low = out(i, j)
          next = [i, j]
        }
      if (!next || low < -1200) break
      // Over the corner too where it runs askew, or it would pinch off between the nodes.
      for (const i of [first + next[1] * width + next[0], first + z * width + next[0], first + next[1] * width + x]) {
        if (water[i] !== 255) continue
        head[i] = 2
        this.flood(i, 224)
      }
      ;[x, z] = next
    }
  }

  /**
   * A river wider than a node comes down in threads that lie askew, with dry nodes left between them
   * that the shore already counts as water. Each would stand in the river as a heap of gravel. Close
   * to the sea, where every flood and tide levels the sand, let the river cover them. The edge nodes
   * stay, for the next square holds them too.
   */
  private joinThreads(first: number, corner: number) {
    const { head, water, shore } = this, sides = [-1, 1, -width, width], corners = [-width - 1, -width + 1, width - 1, width + 1]
    const joined = new Map<number, [level: number, deep: number]>()
    for (let z = 1; z < side - 1; z++) for (let x = 1, i = first + z * width + 1; x < side - 1; x++, i++) {
      if (!channel(water[i]) || shore[corner + (z >> 1) * wide + (x >> 1)] > 1500) continue
      for (const n of sides) {
        const k = i + n, col = (k - first) % width, row = Math.floor((k - first) / width)
        if (water[k] || joined.has(k) || col < 1 || row < 1 || col > side - 2 || row > side - 2) continue
        const beside = sides.filter(m => channel(water[k + m])), across = corners.filter(m => channel(water[k + m]))
        if (4 * beside.length + across.length < 12) continue
        const levels = beside.map(m => head[k + m]), low = Math.min(...levels)
        // Rocks in a steep stream stand out of it.
        if (Math.max(...levels, head[k]) - low > 12) continue
        joined.set(k, [Math.round(levels.reduce((a, b) => a + b) / levels.length), Math.round(beside.reduce((sum, m) => sum + depth(water[k + m]), 0) / beside.length)])
      }
    }
    for (const [i, [level, deep]] of joined) {
      head[i] = level
      this.flood(i, 220 + deep)
    }
  }

  /** Lay water of a code over a node that the survey left without any. */
  private flood(i: number, code: number) {
    const near = (n: number) => Math.min(blocks - 1, Math.floor(n / block)), at = near(Math.floor(i / width)) * blocks + near(i % width)
    this.water[i] = code
    this.wet[at] = 1
    this.freshwater[at] = Math.max(this.freshwater[at], depth(code))
  }

  /** Open water, far from any land. */
  private sea(row: number, col: number) {
    for (let z = 0; z < side; z++) this.water.fill(255, (row * (side - 1) + z) * width + col * (side - 1), (row * (side - 1) + z) * width + (col + 1) * (side - 1) + 1)
    for (let z = 0; z < half; z++) {
      const i = (row * (half - 1) + z) * wide + col * (half - 1)
      this.shore.fill(-3000, i, i + half)
    }
    for (let z = 0; z < blocksAlong; z++) {
      const i = (row * blocksAlong + z) * blocks + col * blocksAlong
      this.wet.fill(1, i, i + blocksAlong)
    }
  }

  /** Take over the square both regions hold. */
  private copy(row: number, col: number, old: Region, fromRow: number, fromCol: number) {
    const lay = (to: Uint8Array | Uint16Array | Int16Array, from: typeof to, line: number, size: number, base = 0) => {
      for (let z = 0; z < size; z++) {
        const i = base + (fromRow * (size - 1) + z) * line + fromCol * (size - 1)
        to.set(from.subarray(i, i + size) as never, base + (row * (size - 1) + z) * line + col * (size - 1))
      }
    }
    lay(this.head, old.head, width, side)
    lay(this.water, old.water, width, side)
    for (const name of ['flow', 'shore', 'glacier'] as const) lay(this[name], old[name], wide, half)
    for (let p = 0; p * covers < this.habitat.length; p++) lay(this.habitat, old.habitat, wide, half, p * covers)
    if (this.surface && old.surface) for (let p = 0; p < 2; p++) lay(this.surface, old.surface, wide, half, p * covers)
    for (const name of ['wet', 'freshwater'] as const)
      for (let z = 0; z < blocksAlong; z++) {
        const i = (fromRow * blocksAlong + z) * blocks + fromCol * blocksAlong
        this[name].set(old[name].subarray(i, i + blocksAlong), (row * blocksAlong + z) * blocks + col * blocksAlong)
      }
  }

  /** Fill every square, from `old` where it already has one. Rests between squares when asked. */
  async fill(read: Read, old?: Region, rest = false) {
    // The arrays may have held other land.
    for (const plane of Object.values(this.planes)) plane?.fill(0)
    const shared: [number, number][] = [], fresh: Promise<[number, number, Uint8Array?]>[] = []
    for (let row = 0; row < across; row++) for (let col = 0; col < across; col++) {
      const r = row + this.row - (old?.row ?? 0), c = col + this.col - (old?.col ?? 0)
      if (old && r >= 0 && c >= 0 && r < across && c < across) shared.push([row, col])
      else {
        const name = `${this.row + row}_${this.col + col}`
        fresh.push(stored.has(name) ? read(name).then(bytes => [row, col, bytes]) : Promise.resolve([row, col, undefined]))
      }
    }
    // The sea writes its whole edge, so land comes after it.
    const squares = (await Promise.all(fresh)).sort((a, b) => +!!a[2] - +!!b[2])
    for (const [row, col, bytes] of squares) if (!bytes) this.sea(row, col)
    for (const [row, col] of shared) {
      this.copy(row, col, old!, row + this.row - old!.row, col + this.col - old!.col)
      if (rest) await pause()
    }
    for (const [row, col, bytes] of squares) if (bytes) {
      this.put(row, col, bytes)
      if (rest) await pause()
    }
    this.indexWater()
    return this
  }

  /** Lay the roads: those about home, and those that settlements further out have made. */
  lay(home: Uint8Array) {
    const ways = this.ways!.fill(255, 0, covers).fill(0, covers)
    const right = (this.left + limit) / broad, down = (this.top + limit) / broad
    const from = Math.max(0, -right), to = Math.min(wide, wide - right)
    for (let z = Math.max(0, -down); from < to && z < Math.min(wide, wide - down); z++)
      for (const plane of [0, covers]) {
        const i = plane + (z + down) * wide + right
        ways.set(home.subarray(i + from, i + to), plane + z * wide + from)
      }
    pave(ways, wide, broad, this.left, this.top, survey.roads)
    return this
  }
}

/** The whole map at 200 m: ground, lakes, forest and ice. */
export type Chart = ReturnType<typeof readChart>
function readChart(bytes: Uint8Array, distant: Uint8Array) {
  const { cols, rows } = survey.map, n = cols * rows
  if (bytes.length !== 5 * n || distant.length !== 8 * n) throw Error('Invalid world chart')
  const height = new Float32Array(room(4 * n))
  for (let z = 0, i = 0; z < rows; z++)
    for (let x = 0, h = 0; x < cols; x++, i++) {
      h = (h + bytes[i] + (bytes[i + n] << 8)) & 65535
      height[i] = h * 0.1 - 1000
    }
  /** The ground again at twice the detail, in decimetres from 1000 m below the sea. Ranges on the horizon are drawn from it. */
  const far = new Uint16Array(room(8 * n))
  unwring(distant, 0, 2 * cols, (x, z, h) => { far[2 * z * cols + x] = h }, 2 * rows)
  const plane = (k: number) => {
    const out = bytesFor(n)
    out.set(bytes.subarray(k * n, (k + 1) * n))
    return out
  }
  return { cols, rows, height, far, lake: plane(2), canopy: plane(3), ice: plane(4) }
}

/** The land about the player, and the land about home, which is often the same. */
export let region: Region | undefined
export let homeRegion: Region | undefined
export let chart: Chart | undefined
let homeWays: Uint8Array
/** Towns, with every lot, walk and wall in place. */
export let towns: readonly Town[] = []

/** The detailed land that holds a place, if any does. */
export function landAt(x: number, z: number) {
  if (!region) return
  const here = region.within(x, z)
  // Where both reach, take the one that goes on further: cliffs need their neighbours.
  if (homeRegion && homeRegion !== region) {
    const there = homeRegion.within(x, z)
    if (there > here && there >= 0) return homeRegion
  }
  if (here >= 0) return region
}
/** Whether fresh water deeper than `minDm` may stand or run in a square. */
export function hasFreshwater(x: number, z: number, size: number, minDm = 0) {
  return !!landAt(x + size / 2, z + size / 2)?.hasFreshwater(x, z, size, minDm)
}

const readTowns = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as Town[]

export async function loadRegion(read: Read, surface = false, chartOnly = false, row = 0, col = 0) {
  const need = chartOnly ? 'chart' : surface ? 'surface' : 'all'
  const [map, far, roads, places, data] = await Promise.all([
    read('chart'), read('far'), chartOnly ? undefined : read('ways'), chartOnly ? undefined : read('towns'),
    new Region(row, col, need).fill(read)])
  if (roads) data.lay(homeWays = roads)
  if (places) towns = readTowns(places)
  chart = readChart(map, far)
  region = data
  // Only the page has places to look after. Workers build near the player.
  if (surface) homeRegion = data
}

/** Hold other squares. Nothing changes until all of them are here. */
export async function moveRegion(read: Read, row: number, col: number, rest = false) {
  const old = region!, need = old.surface ? 'surface' : 'all'
  if (old.row === row && old.col === col) return
  region = homeRegion?.row === row && homeRegion.col === col ? homeRegion : (await new Region(row, col, need).fill(read, old, rest)).lay(homeWays)
}

/**
 * Metres from the edge of the nearest road or trail, negative on its bed.
 * Nodes hold the distance with a sign for the side, so it stays straight
 * across the middle. Where two sides meet far from any bed the sign means
 * nothing and only the distance counts.
 */
export function wayGap(x: number, z: number) {
  const land = landAt(x, z), data = land?.ways
  if (!data) return Infinity
  const u = (x - land.left) / broad, v = (z - land.top) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, f = u - a, g = v - b
  const near = [data[i], data[i + 1], data[i + wide], data[i + wide + 1]]
  if (near.every(n => n === 255)) return Infinity
  const twisted = Math.max(...near) - Math.min(...near) > 60
  const [p, q, r, s] = near.map(n => twisted ? Math.abs(n - 128) / 2 : (n - 128) / 2)
  const half = Math.max(data[covers + i], data[covers + i + 1], data[covers + i + wide], data[covers + i + wide + 1]) / 50
  return Math.abs((p + (q - p) * f) * (1 - g) + (r + (s - r) * f) * g) - half
}

// A worker is told by its name what land to hold: 'world-sim' and the row and
// column of the first square, or 'world-sim-chart' for the paper map.
const onPage = typeof document !== 'undefined'
const [title, row, col] = !onPage && typeof self !== 'undefined' ? (self.name ?? '').split(' ') : []
const chartWorker = title === 'world-sim-chart'
const shared = title === 'world-sim-shared'
const requested = typeof location !== 'undefined' && (onPage || chartWorker || title?.startsWith('world-sim'))

export async function readPlane(name: string) {
  const response = await fetch(`/worldsim/${name}.bin`)
  if (!response.ok || !response.body) throw Error(`Missing world survey data: ${name}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Settles when the land asked for last is here. In a worker, await it before every job. */
export let worldReady = shared ? receiveLand() : requested ? loadRegion(readPlane, onPage || title === 'world-sim-colour', chartWorker, +(row ?? 0), +(col ?? 0)) : undefined
/** Name for a worker that starts out with the same land as this page. */
export const workerName = (title = sharing ? 'world-sim-shared' : 'world-sim') => worldReady ? `${title} ${region?.row ?? 0} ${region?.col ?? 0}` : ''

/** Land as one thread hands it to another without copying it. */
export type Held = { row: number; col: number; planes: Planes; chart: Chart }
export const held = (land = region!): Held => ({ row: land.row, col: land.col, planes: land.planes, chart: chart! })
/** Look at land that another thread has laid out. */
export function hold({ row, col, planes, chart: map }: Held) {
  region = new Region(row, col, 'all', planes)
  chart = map
}

/** Orders to hold other land: the land itself where it is shared, else where to find it. */
export type LandMove = { land: Held | [row: number, col: number] }
if (requested && !onPage) self.addEventListener('message', ({ data }: MessageEvent<LandMove | undefined>) => {
  const land = data?.land
  if (!land) return
  if (!Array.isArray(land)) return hold(land)
  // A square that will not load leaves the worker on the land it has.
  worldReady = worldReady!.then(() => moveRegion(readPlane, ...land)).catch(console.error)
})

/** A worker that shares the page's land only has the towns to read. Orders arrive in turn, so its first is for land. */
async function receiveLand() {
  towns = readTowns(await readPlane('towns'))
}

let spare: Planes | undefined
/** Arrays for land that is still to come, taken from land nobody looks at any more. */
export function spareLand() {
  const planes = spare ?? planesFor('surface')
  spare = undefined
  return planes
}
/** Go over to land that a worker has laid out in arrays of this page. */
export function takeLand(row: number, col: number, planes: Planes) {
  if (region !== homeRegion) spare = region!.planes
  region = new Region(row, col, 'surface', planes)
}
/** Lay out other land in the arrays given, starting from land that is shared. For a worker. */
export async function layLand(from: Held, home: Uint8Array, row: number, col: number, planes: Planes) {
  hold(from)
  region = (await new Region(row, col, 'surface', planes).fill(readPlane, region)).lay(home)
}
/** Go back to the land about home, which never leaves. */
export function returnHome() {
  if (region !== homeRegion) spare = region!.planes
  region = homeRegion
}

/** Cubic through the nodes of the whole map, metres above the sea. */
export function farHeight(x: number, z: number) {
  if (!chart) return 0
  const { far } = chart, cols = 2 * chart.cols, rows = 2 * chart.rows, { west, north } = survey.map, cell = survey.map.cell / 2
  const u = fold((x - west) / cell - 0.5, cols), v = clip((z - north) / cell - 0.5, 0, rows - 1.001)
  const a = Math.floor(u), b = Math.floor(v)
  const across = (row: number) => {
    const at = clip(row, 0, rows - 1) * cols
    return cubic(far[at + Math.max(0, a - 1)], far[at + a], far[at + Math.min(cols - 1, a + 1)],
      far[at + Math.min(cols - 1, a + 2)], u - a)
  }
  return cubic(across(b - 1), across(b), across(b + 1), across(b + 2), v - b) * 0.1 - 1000
}

function charted(plane: 'lake' | 'canopy' | 'ice', x: number, z: number) {
  if (!chart) return 0
  const { cols, rows } = chart, { cell, west, north } = survey.map
  const u = fold((x - west) / cell - 0.5, cols), v = clip((z - north) / cell - 0.5, 0, rows - 1.001)
  const a = Math.floor(u), b = Math.floor(v), i = b * cols + a, tx = u - a, tz = v - b
  const p = chart[plane]
  return (1 - tz) * ((1 - tx) * p[i] + tx * p[i + 1]) + tz * ((1 - tx) * p[i + cols] + tx * p[i + cols + 1])
}
/** Metres of lake on the 200 m map, whose heights are those of the water. */
export const chartDepth = (x: number, z: number) => charted('lake', x, z) * 0.1
/** Whether that map has a lake in a square. */
export function chartHasLake(x: number, z: number, size: number) {
  if (!chart) return false
  const { cols, rows, lake } = chart, { cell, west, north } = survey.map
  const at = (n: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(n / cell)))
  for (let r = at(z - north, rows); r <= at(z + size - north, rows); r++)
    for (let c = at(x - west, cols); c <= at(x + size - west, cols); c++) if (lake[r * cols + c]) return true
  return false
}
/** Forest and glacier beyond the square, each 0 to 1. */
export const farCanopy = (x: number, z: number) => charted('canopy', x, z) / 255
export const farIce = (x: number, z: number) => charted('ice', x, z) / 255

/** Past the east and west edges the land is its own mirror image. North and south there is only sea. */
const fold = (n: number, size: number) => clip(size - 1 - Math.abs(size - 1 - Math.abs(n)), 0, size - 1.001)
const clip = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)
const cubic = (p: number, q: number, r: number, s: number, t: number) =>
  q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)))

// Bilinear on the 20 m lattice, from metres off its corner.
function cover(plane: ArrayLike<number>, x: number, z: number) {
  const u = clip(x / broad, 0, wide - 1), v = clip(z / broad, 0, wide - 1)
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, tx = u - a, tz = v - b
  return (1 - tz) * ((1 - tx) * plane[i] + tx * plane[i + 1]) + tz * ((1 - tx) * plane[i + wide] + tx * plane[i + wide + 1])
}
/**
 * How far the sea's edge strays from the survey, in metres. Swell cuts bays and leaves points,
 * and on a beach the backwash sorts the shingle into cusps, all smaller than the nodes can hold.
 * It only lays land on, for houses, trails and roads stand by the old line.
 */
export function seaWander(x: number, z: number) {
  const u = 0.83 * x + 0.56 * z, v = 0.83 * z - 0.56 * x
  const bend = 1.9 * Math.sin(u * 0.0137 + 1.3 * Math.sin(v * 0.0091)), turn = 1.7 * Math.sin(v * 0.0163 - 1.6 * Math.sin(u * 0.0077))
  const bays = Math.sin(u * 0.047 + bend + turn) * Math.sin(v * 0.041 - bend + 0.9 * turn)
  const small = Math.sin(x * 0.131 + 2.2 * turn - bend) * Math.sin(z * 0.119 + 1.9 * bend)
  // Some reaches are ragged and some are swept clean.
  const ragged = 0.55 + 0.45 * Math.sin(x * 0.0043 + 1.4 * Math.sin(z * 0.0051))
  const cusps = Math.abs(Math.sin(x * 0.173 + z * 0.127 + bend)) * Math.abs(Math.sin(z * 0.181 - x * 0.113 + turn)) - 0.4
  return 9 + (0.35 + 0.65 * ragged) * (9 * bays + 3 * small) + 1.5 * (1 - 0.6 * ragged) * cusps
}

/** Metres to the sea, negative in it. Holds at 300 m inland and out. */
export function shoreDistance(data: Region, x: number, z: number) {
  const plane = data.shore, d = cover(plane, x - data.left, z - data.top) * 0.1
  if (d > 75 || d < -75) return d
  const u = (x - data.left) / broad, v = (z - data.top) / broad, a = Math.floor(u), b = Math.floor(v)
  if (a < 1 || b < 1 || a > wide - 3 || b > wide - 3) return d
  // Drawn straight from node to node the edge turns at hard corners. A curve through the same heights rounds them.
  const i = (b - 1) * wide + a, t = u - a
  const line = (k: number) => coverage(plane[k - 1], plane[k], plane[k + 1], plane[k + 2], t)
  const round = coverage(line(i), line(i + wide), line(i + 2 * wide), line(i + 3 * wide), v - b) * 0.1
  // It all fades away from the edge, and beside the roads people have laid by the water.
  const fade = 1 - Math.max(0, Math.abs(d) - 30) / 45, near = fade * fade * (3 - 2 * fade), gap = wayGap(x, z)
  const free = gap > 55 ? 1 : gap < 15 ? 0 : (gap - 15) / 40
  if (!free) return d
  // Swell keeps no beach under a cliff. Look some way in from the water's edge for how fast the land climbs.
  const { head, left, top } = data, reach = 40, at = (p: number, q: number) => cover(plane, p - left, q - top)
  const gx = at(x + broad, z) - at(x - broad, z), gz = at(x, z + broad) - at(x, z - broad), l = Math.hypot(gx, gz) || 1
  const p = clip((x + gx / l * (reach - d) - left) / step, 0, width - 1.001), q = clip((z + gz / l * (reach - d) - top) / step, 0, width - 1.001)
  const c = Math.floor(p), k = Math.floor(q) * width + c, f = p - c, g = q - Math.floor(q)
  const climb = ((1 - g) * ((1 - f) * head[k] + f * head[k + 1]) + g * ((1 - f) * head[k + width] + f * head[k + width + 1])) * 0.1 / reach
  const beach = Math.max(0, Math.min(1, (0.55 - climb) / 0.35))
  return d + near * free * beach * Math.max(0, round - d + seaWander(x, z))
}
export const glacierCover = (data: Region, x: number, z: number) => cover(data.glacier, x - data.left, z - data.top) / 255

// 255 denotes the sea, whose bank comes from shoreDistance.
// 1..220 are lake depths in dm, 221..254 are channel depths in dm + 220.
function depth(code: number) {
  return code === 255 ? 0 : code > 220 ? code - 220 : code
}

function bed(data: Region, i: number) {
  return data.head[i] - depth(data.water[i])
}

/** What ruggedness() asks of a node, kept for the thousands of questions that fall about the same few. */
const nodes = 1 << 13, heldNodes = new Int32Array(nodes).fill(-1), heldSteepness = new Float64Array(4 * nodes)
let heldHeads: Region['head'] | undefined, heldReach = 0
/** By node: how steep it is, how nearly a wall, how tall its mountainside is, and how far that stands over it. */
function steepness(h: Region['head'], reach: number) {
  if (h !== heldHeads || reach !== heldReach) {
    heldNodes.fill(-1)
    heldHeads = h
    heldReach = reach
  }
  const ease = (t: number) => t * t * (3 - 2 * t), down = reach * width
  return (k: number, what: 0 | 1 | 2 | 3) => {
    const slot = k & (nodes - 1), o = 4 * slot
    if (heldNodes[slot] !== k) {
      heldNodes[slot] = k
      const slope = Math.hypot(h[k + 1] - h[k - 1], h[k + width] - h[k - width]) / (20 * step)
      heldSteepness[o] = ease(clip((slope - 0.42) / 0.5, 0, 1))
      heldSteepness[o + 1] = ease(clip((slope - 1) / 0.35, 0, 1))
      const high = Math.max(h[k], h[k - reach], h[k + reach], h[k - down], h[k + down])
      heldSteepness[o + 2] = ease(clip((high - Math.min(h[k], h[k - reach], h[k + reach], h[k - down], h[k + down]) - 200) / 400, 0, 1))
      heldSteepness[o + 3] = high - h[k]
    }
    return heldSteepness[o + what]
  }
}

// Round off the facets of dry land with a cubic through the same nodes, and
// report how much bare rock to add, and where it is a wall past 45 degrees.
// Zero over the whole of any cell that touches water.
export function ruggedness(data: Region, x: number, z: number) {
  const none = { crag: 0, wall: 0, room: 0, rise: 0 }
  const u = (x - data.left) / step, v = (z - data.top) / step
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
  // Ease from node to node. A straight mix would crease a cliff along every line of the survey.
  const ease = (t: number) => t * t * (3 - 2 * t), ex = ease(tx), ez = ease(tz)
  const blend = (f: (k: number) => number) => (1 - ez) * ((1 - ex) * (c0 && f(i)) + ex * (c1 && f(i + 1))) +
    ez * ((1 - ex) * (c2 && f(i + width)) + ex * (c3 && f(i + width + 1)))
  // Ribs and beds need a mountainside. On a short steep bank they would stand as fangs.
  const at = steepness(h, Math.min(5, a, b, width - 3 - a, width - 3 - b))
  let crag = blend(k => at(k, 0))
  const wall = crag && blend(k => at(k, 1))
  /** Metres that the mountain stands over a place, within 50 m. */
  let room = 0
  if (crag) {
    crag *= blend(k => at(k, 2))
    room = blend(k => at(k, 3)) * 0.1
  }
  const across = (k: number) => cubic(h[k - 1], h[k], h[k + 1], h[k + 2], tx)
  const curved = cubic(across(i - width), across(i), across(i + width), across(i + 2 * width), tz)
  const flat = mix(h[i], h[i + 1], h[i + width], h[i + width + 1])
  return { crag, wall, room, rise: dry * (curved - flat) * 0.1 }
}

export function elevation(data: Region, x: number, z: number, waterDepth = Math.max(0, signedInland(x, z, data))) {
  const u = (x - data.left) / step, v = (z - data.top) / step
  const a = Math.max(0, Math.min(width - 2, Math.floor(u)))
  const b = Math.max(0, Math.min(width - 2, Math.floor(v)))
  const i = b * width + a, tx = Math.max(0, Math.min(1, u - a)), tz = Math.max(0, Math.min(1, v - b))
  const terrain = ((1 - tz) * ((1 - tx) * bed(data, i) + tx * bed(data, i + 1))
    + tz * ((1 - tx) * bed(data, i + width) + tx * bed(data, i + width + 1))) * 0.1
  const w = data.water
  if (!(wet(w[i]) || wet(w[i+1]) || wet(w[i+width]) || wet(w[i+width+1]))) return terrain

  // A diagonal stream crosses a cell between two high, dry corners. Using
  // the bilinear bed there sends the river uphill at every node, and draws
  // a lake up its own bank. Interpolate the water level only between wet
  // nodes, then cut the same signed bed used by contact and the renderer.
  // Ease back into the dry bank.
  const a0 = (1-tx)*(1-tz)*wet(w[i]), a1 = tx*(1-tz)*wet(w[i+1])
  const b0 = (1-tx)*tz*wet(w[i+width]), b1 = tx*tz*wet(w[i+width+1])
  const weight = a0 + a1 + b0 + b1
  if (!weight) return terrain
  const head = data.head
  const level = .1 * (a0*head[i] + a1*head[i+1] + b0*head[i+width] + b1*head[i+width+1]) / weight
  const t = Math.min(1, weight / .3)
  let ease = t*t*(3-2*t)
  // A lake lies level right up to its edge, even on the point of a cape.
  if (ease < 1 && waterDepth > 0) {
    const still = (a0*lake(w[i]) + a1*lake(w[i+1]) + b0*lake(w[i+width]) + b1*lake(w[i+width+1])) / weight
    ease += (1 - ease) * still * Math.min(1, waterDepth / .06)
  }
  return terrain + (level - waterDepth - terrain) * ease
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

/**
 * Where the shore lies in the smoothed cover of wet nodes. The nodes run in
 * straight lines and even steps, and no bank does, so it wanders a metre or
 * two. It only ever draws in, for roads and houses stand by the old line. src/env/water/farWater.ts draws the same line from afar.
 */
export function shoreCover(x: number, z: number) {
  return 0.355 + 0.018 * Math.sin(x * 0.127 + 2.1 * Math.sin(z * 0.061)) + 0.016 * Math.sin(z * 0.139 + 2.3 * Math.sin(x * 0.053))
    + 0.011 * Math.sin(x * 0.43 + z * 0.29 + 1.9 * Math.sin(z * 0.23 - x * 0.17))
}

function wetAt(w: Uint8Array, row: number, col: number) {
  const r = row < 0 ? 0 : row >= width ? width - 1 : row
  const c = col < 0 ? 0 : col >= width ? width - 1 : col
  return wet(w[r * width + c])
}

function wetRow(w: Uint8Array, row: number, col: number, t: number) {
  return coverage(
    wetAt(w, row, col - 1),
    wetAt(w, row, col),
    wetAt(w, row, col + 1),
    wetAt(w, row, col + 2),
    t,
  )
}

function lake(code: number) {
  return code > 0 && code <= 220 ? 1 : 0
}

/** Lake or stream, but not the sea. */
function wet(code: number) {
  return code > 0 && code < 255 ? 1 : 0
}

function lakeCell(w: Uint8Array, i: number) {
  return lake(w[i]) || lake(w[i+1]) || lake(w[i+width]) || lake(w[i+width+1])
}

// Match signedInland at mixed outlets.
export function freshwaterKind(x: number, z: number) {
  const data = landAt(x, z)
  if (!data) return chartDepth(x, z) > 0 ? 'lake' : undefined
  const a = Math.min(width - 2, Math.floor((x - data.left) / step))
  const b = Math.min(width - 2, Math.floor((z - data.top) / step))
  const i = b * width + a
  const w = data.water
  if (lakeCell(w, i)) return 'lake'
  if (channel(w[i]) || channel(w[i+1]) || channel(w[i+width]) || channel(w[i+width+1])) return 'stream'
}

// Continue the water plane below the bank. Clamping here would snap the
// shoreline to the next dry vertex of the terrain mesh.
export function signedInland(x: number, z: number, data = landAt(x, z)) {
  if (!data) return chartDepth(x, z) || -0.25
  const u = (x - data.left) / step, v = (z - data.top) / step
  const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
  const i = b * width + a, tx = Math.min(1, u - a), tz = Math.min(1, v - b)
  const w = data.water
  const nw = depth(w[i]), ne = depth(w[i+1]), sw = depth(w[i+width]), se = depth(w[i+width+1])
  if (!(nw || ne || sw || se)) return -0.25
  const h = (1-tz)*((1-tx)*nw+tx*ne) + tz*((1-tx)*sw+tx*se)
  // Well out in a lake every node about is wet, and the edge plays no part.
  if (a > 0 && b > 0 && a < width - 2 && b < width - 2) {
    let all = 1
    for (let k = i - width - 1, row = 0; all && row < 4; row++, k += width) all = wet(w[k]) & wet(w[k+1]) & wet(w[k+2]) & wet(w[k+3])
    if (all) return h * 0.1
  }
  // Nodes stand 10 m apart. A shore drawn from one to the next runs in steps,
  // so both lakes and streams end on a contour of the smoothed cover.
  const cover = coverage(
    wetRow(w, b - 1, a, tx),
    wetRow(w, b, a, tx),
    wetRow(w, b + 1, a, tx),
    wetRow(w, b + 2, a, tx),
    tz,
  )
  const a0 = (1-tx)*(1-tz)*wet(w[i]), a1 = tx*(1-tz)*wet(w[i+1])
  const b0 = (1-tx)*tz*wet(w[i+width]), b1 = tx*tz*wet(w[i+width+1])
  const weight = a0 + a1 + b0 + b1
  const edge = shoreCover(x, z)
  if (!weight) return Math.min(0, cover - edge)
  const peak = (a0*nw + a1*ne + b0*sw + b1*se) / weight
  const still = (a0*lake(w[i]) + a1*lake(w[i+1]) + b0*lake(w[i+width]) + b1*lake(w[i+width+1])) / weight
  let bank = (cover - edge) / 0.35
  // Waves cut a shelf along a lake. A current keeps its bank steep.
  bank *= 1 - still * (1 - Math.min(1, 0.3 + Math.max(0, bank)))
  return Math.min(h, bank * peak) * 0.1
}

/**
 * How far a place lies from fresh water: metres to the shore on dry land, 0
 * on the water, and undefined more than 12 m from any.
 */
export function shoreGap(x: number, z: number) {
  const data = landAt(x, z)
  if (!data) return
  const u = (x - data.left) / step, v = (z - data.top) / step
  const a = Math.floor(u), b = Math.floor(v), w = data.water
  if (a < 1 || b < 1 || a > width - 3 || b > width - 3) return
  if (!data.nearWater[Math.floor(b / block) * blocks + Math.floor(a / block)]) return
  const cover = coverage(wetRow(w, b - 1, a, u - a), wetRow(w, b, a, u - a), wetRow(w, b + 1, a, u - a), wetRow(w, b + 2, a, u - a), v - b)
  if (cover < 0.0015) return
  // Beside a straight bank the cover falls off as a cube.
  return Math.max(0, step * (Math.cbrt(6 * shoreCover(x, z)) - Math.cbrt(6 * cover)))
}

export function inland(x: number, z: number) {
  return Math.max(0, signedInland(x, z))
}

export function runoff(x: number, z: number, followStream = false) {
  const data = landAt(x, z)
  if (!data) return
  const u = (x - data.left) / step, v = (z - data.top) / step
  let col = Math.round(u), row = Math.round(v)
  // The reconstructed bank can be nearer a dry corner than either
  // stream node. Do not switch off the current halfway down each link.
  if (followStream && !channel(data.water[row * width + col])) {
    const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
    let best = Infinity
    for (let j = b; j <= b + 1; j++) for (let k = a; k <= a + 1; k++) {
      const d = (u-k)**2 + (v-j)**2
      if (d < best && channel(data.water[j*width+k])) {
        col = k
        row = j
        best = d
      }
    }
  }
  const water = data.water[row * width + col]
  const flow = data.flow[Math.min(wide - 1, row + 1 >> 1) * wide + Math.min(wide - 1, col + 1 >> 1)]
  return { angle: (flow & 7) * Math.PI / 4, area: 2 ** ((flow >> 3) / 2), stream: water > 220 && water < 255, level: data.head[row * width + col] * 0.1 }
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
  const land = landAt(x, z)
  if (!land?.habitat.length) return 0
  const u = (x - land.left) / broad, v = (z - land.top) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  return density(land.habitat, b * wide + a, u - a, v - b, 11)
}
export function ecology(x: number, z: number) {
  const land = landAt(x, z)
  if (!land?.habitat.length) return
  const u = (x - land.left) / broad, v = (z - land.top) / broad
  const a = Math.min(wide - 2, Math.floor(u)), b = Math.min(wide - 2, Math.floor(v))
  const i = b * wide + a, tx = u - a, tz = v - b
  const data = land.habitat
  const sample = (field: number) => density(data, i, tx, tz, field)
  return {
    blackSpruce: sample(0), whiteSpruce: sample(1), birch: sample(2), aspen: sample(3),
    balsamPoplar: sample(4), willow: sample(5), alder: sample(6), dwarfBirch: sample(7),
    tussock: sample(8), heath: sample(9), scree: sample(10), canopy: sample(11),
    moisture: sample(12), wetness: sample(13), soil: sample(14), permafrost: sample(15),
    burnAge: data[i + (tx < 0.5 ? 0 : 1) + (tz < 0.5 ? 0 : wide) + 8 * covers],
  }
}
