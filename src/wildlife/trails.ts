// Game trails: narrow lines worn by moose, caribou and bears where the walking is easiest.
// tools/wildlife/trails.mjs works out the routes from the land and packs them with `pack`.
// Everything that shows or follows a trail reads it here.
import { noise } from '../land'
import { cacheGet, cacheSet } from '../bootCache'
import { onWorkerMessage } from '../worldsim'

/** One stretch of trail between two forks. */
export type Line = {
  x: Float32Array
  z: Float32Array
  /** Metres walked from its start to each point. */
  at: Float32Array
  /** How much it is used, 0..1. */
  use: number
}
/** Points as they are stored, in quarter metres. */
export type Route = { points: { x: number; z: number }[]; use: number }

/** Metres in one stored unit. */
export const unit = 0.25
const step = 127 * unit
// How far from a trail `gap` still answers, m.
const reach = 6
const cell = 64, block = 16 * cell
// How far a line may swing out past its stored points, and be asked about from, m.
const room = 24

export function pack(routes: readonly Route[]) {
  const count = routes.reduce((n, r) => n + r.points.length, 0)
  const bytes = new Uint8Array(4 + 11 * routes.length + 2 * (count - routes.length)), data = new DataView(bytes.buffer)
  data.setUint32(0, routes.length)
  let o = 4
  for (const { points, use } of routes) {
    data.setUint16(o, points.length)
    data.setUint8(o + 2, Math.round(use * 255))
    data.setInt32(o + 3, points[0].x)
    data.setInt32(o + 7, points[0].z)
    o += 11
  }
  // All the eastward steps, then all the southward ones: they pack smaller apart.
  for (const axis of ['x', 'z'] as const)
    for (const { points } of routes)
      for (let k = 1; k < points.length; k++) {
        const d = points[k][axis] - points[k - 1][axis]
        if (Math.abs(d) > 127) throw Error(`Trail points stand more than ${step} m apart`)
        data.setInt8(o++, d)
      }
  return bytes
}

// Every trail as it is stored, and the points of any one of them.
function unpack(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count = data.getUint32(0)
  const first = new Uint32Array(count + 1), x = new Int32Array(count), z = new Int32Array(count), use = new Float32Array(count)
  for (let k = 0, o = 4; k < count; k++, o += 11) {
    first[k + 1] = first[k] + data.getUint16(o) - 1
    use[k] = data.getUint8(o + 2) / 255
    x[k] = data.getInt32(o + 3)
    z[k] = data.getInt32(o + 7)
  }
  const total = first[count], steps = new Int8Array(bytes.buffer, bytes.byteOffset + 4 + 11 * count, 2 * total)
  return {
    count,
    /** Calls `visit` with each point of a route in turn. */
    walk(k: number, visit: (x: number, z: number) => void) {
      let u = x[k], v = z[k]
      visit(u, v)
      for (let n = first[k]; n < first[k + 1]; n++) visit(u += steps[n], v += steps[n + total])
    },
    use: (k: number) => use[k],
  }
}

// An animal's foot never falls quite on the line. The same at one place on every line, so that
// trails still meet where they fork.
const sway = (x: number, z: number) => 1.4 * (noise(x / 11, z / 11) - 0.5) + 0.5 * (noise(x / 4.3 + 7, z / 4.3) - 0.5)

/** Round the stored points off into a curve with a point about every 3 m. */
export function curve({ points, use }: Route): Line {
  const xs: number[] = [], zs: number[] = []
  const add = (x: number, z: number) => {
    xs.push(x + sway(x, z))
    zs.push(z + sway(z - 317, x + 911))
  }
  const p = (k: number) => points[Math.max(0, Math.min(points.length - 1, k))]
  const cubic = (a: number, b: number, c: number, d: number, t: number) =>
    b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  for (let k = 0; k + 1 < points.length; k++) {
    const a = p(k - 1), b = p(k), c = p(k + 1), d = p(k + 2)
    const n = Math.max(1, Math.round((Math.hypot(c.x - b.x, c.z - b.z) * unit) / 3))
    for (let i = 0; i < n; i++) add(cubic(a.x, b.x, c.x, d.x, i / n) * unit, cubic(a.z, b.z, c.z, d.z, i / n) * unit)
  }
  add(points.at(-1)!.x * unit, points.at(-1)!.z * unit)
  const x = Float32Array.from(xs), z = Float32Array.from(zs), at = new Float32Array(x.length)
  for (let k = 1; k < at.length; k++) at[k] = at[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1])
  return { x, z, at, use }
}

/** Half the width of the bare tread, m. */
export const tread = (use: number) => 0.17 + 0.2 * use

export type Near = { line: number; at: number; distance: number }

export class Trails {
  private readonly routes: ReturnType<typeof unpack>
  private readonly drawn: (Line | undefined)[] = []
  // The trails near each large square, and the squares whose trails are ready. All of Alaska's at
  // once would fill 100 MB, so a trail is only rounded off when somebody comes by.
  private readonly blocks = new Map<number, number[]>()
  private readonly ready = new Set<number>()
  // Every piece of line between two points, by the squares of ground it may be asked about from.
  private readonly cells = new Map<number, number[]>()
  private readonly forks = new Map<string, { line: number; end: boolean }[]>()
  private readonly ends: [string, string][] = []
  constructor(bytes: Uint8Array) {
    this.routes = unpack(bytes)
    for (let line = 0; line < this.count; line++) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, first = '', x = 0, z = 0
      this.routes.walk(line, (u, v) => {
        first ||= `${u},${v}`
        x0 = Math.min(x0, u), x1 = Math.max(x1, u), z0 = Math.min(z0, v), z1 = Math.max(z1, v)
        x = u, z = v
      })
      this.ends.push([first, `${x},${z}`])
      for (const end of [false, true]) {
        const id = this.ends[line][+end], list = this.forks.get(id)
        if (list) list.push({ line, end })
        else this.forks.set(id, [{ line, end }])
      }
      const of = (n: number, by: number) => Math.floor((n * unit + by) / block)
      for (let i = of(x0, -room); i <= of(x1, room); i++)
        for (let j = of(z0, -room); j <= of(z1, room); j++) {
          const id = i * 65536 + j, list = this.blocks.get(id)
          if (list) list.push(line)
          else this.blocks.set(id, [line])
        }
    }
  }
  get count() {
    return this.routes.count
  }
  line(k: number): Line {
    const known = this.drawn[k]
    if (known) return known
    const points: Route['points'] = []
    this.routes.walk(k, (x, z) => points.push({ x, z }))
    return (this.drawn[k] = curve({ points, use: this.routes.use(k) }))
  }
  /** What there is in a cell. */
  private at(i: number, j: number) {
    const id = Math.floor((i * cell) / block) * 65536 + Math.floor((j * cell) / block)
    if (!this.ready.has(id)) {
      this.ready.add(id)
      for (const line of this.blocks.get(id) ?? []) if (!this.listed.has(line)) this.list(line)
    }
    return this.cells.get(i * 65536 + j)
  }
  private readonly listed = new Set<number>()
  private list(line: number) {
    this.listed.add(line)
    const { x, z } = this.line(line)
    for (let k = 0; k + 1 < x.length; k++) {
      const i1 = Math.floor((Math.max(x[k], x[k + 1]) + reach) / cell), j1 = Math.floor((Math.max(z[k], z[k + 1]) + reach) / cell)
      for (let i = Math.floor((Math.min(x[k], x[k + 1]) - reach) / cell); i <= i1; i++)
        for (let j = Math.floor((Math.min(z[k], z[k + 1]) - reach) / cell); j <= j1; j++) {
          const id = i * 65536 + j, list = this.cells.get(id)
          if (list) list.push(line, k)
          else this.cells.set(id, [line, k])
        }
    }
  }
  /** The other lines that meet this one at one of its ends, and which end of theirs does. */
  meeting(line: number, end: boolean) {
    return this.forks.get(this.ends[line][+end])!.filter((m) => m.line !== line || m.end !== end)
  }

  /** Metres from the edge of the nearest tread, negative on it. Infinite beyond a few metres. */
  gap(x: number, z: number) {
    const list = this.at(Math.floor(x / cell), Math.floor(z / cell))
    if (!list) return Infinity
    let gap = Infinity
    for (let n = 0; n < list.length; n += 2) {
      const l = this.line(list[n]), k = list[n + 1]
      gap = Math.min(gap, Math.sqrt(apart(l, k, x, z)) - tread(l.use))
    }
    return gap < reach - 1 ? gap : Infinity
  }

  /** The nearest trail within `range`, and how far along it the nearest point is. */
  near(x: number, z: number, range: number, out: Near) {
    let best = range * range, found = false
    for (let i = Math.floor((x - range) / cell); i <= Math.floor((x + range) / cell); i++)
      for (let j = Math.floor((z - range) / cell); j <= Math.floor((z + range) / cell); j++) {
        const list = this.at(i, j)
        if (!list) continue
        for (let n = 0; n < list.length; n += 2) {
          const l = this.line(list[n]), k = list[n + 1], d = apart(l, k, x, z)
          if (d >= best) continue
          best = d
          out.line = list[n]
          out.at = l.at[k] + along * (l.at[k + 1] - l.at[k])
          found = true
        }
      }
    out.distance = Math.sqrt(best)
    return found
  }

  /** Calls `visit` with each piece of trail that may reach into a square, once. */
  within(x0: number, z0: number, x1: number, z1: number, visit: (line: Line, piece: number) => void) {
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++)
      for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
        const list = this.at(i, j)
        if (!list) continue
        for (let n = 0; n < list.length; n += 2) {
          const l = this.line(list[n]), k = list[n + 1]
          // It is in the lists of several squares. It belongs to the one its first point is in, or
          // to the edge of what was asked for.
          const u = Math.max(Math.floor(x0 / cell), Math.min(Math.floor(x1 / cell), Math.floor(l.x[k] / cell))),
            v = Math.max(Math.floor(z0 / cell), Math.min(Math.floor(z1 / cell), Math.floor(l.z[k] / cell)))
          if (u === i && v === j) visit(l, k)
        }
      }
  }
}

// Distance squared from a point to one piece of a line. Leaves how far along the piece it is, 0..1.
let along = 0
function apart(l: Line, k: number, x: number, z: number) {
  const ax = l.x[k], az = l.z[k], dx = l.x[k + 1] - ax, dz = l.z[k + 1] - az
  along = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
  const u = ax + dx * along - x, v = az + dz * along - z
  return u * u + v * v
}

export let trails: Trails | undefined
export async function loadTrails(read: () => Promise<Uint8Array>) {
  trails = new Trails(await read())
}
/** `gap` of the trails the game ships. */
export const trailGap = (x: number, z: number) => trails ? trails.gap(x, z) : Infinity

// Workers receive trails bytes once from the page via LandMove instead of each worker
// independently fetching & gunzipping trails.bin on startup.
onWorkerMessage.add((msg) => {
  if (msg.trailsBytes && !trails) {
    try {
      trails = new Trails(msg.trailsBytes)
    } catch {
      /* ignore corrupt message */
    }
  }
})

let trailsLoadPromise: Promise<Uint8Array | undefined> | undefined
/** Fetch & index game trails asynchronously after Frame 0 (cached in IndexedDB for repeat loads). */
export function startTrailsLoading(onBytes?: (bytes: Uint8Array) => void): Promise<Uint8Array | undefined> {
  if (trailsLoadPromise) return trailsLoadPromise
  trailsLoadPromise = (async () => {
    try {
      let bytes: Uint8Array | undefined
      const hit = await cacheGet('wildlife:trails')
      if (hit && hit.byteLength > 4) {
        try {
          const candidate = new Uint8Array(hit)
          trails = new Trails(candidate)
          bytes = candidate
        } catch {
          bytes = undefined
        }
      }
      if (!bytes) {
        const response = await fetch(`${import.meta.env.BASE_URL}wildlife/trails.bin`)
        if (!response.ok || !response.body) throw Error('Missing game trails')
        bytes = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
        trails = new Trails(bytes)
        void cacheSet('wildlife:trails', bytes)
      }
      onBytes?.(bytes)
      return bytes
    } catch (err) {
      console.error('Could not load game trails', err)
      return undefined
    }
  })()
  return trailsLoadPromise
}

/** Kept as an immediate resolved promise so workers never stall frame 0 waiting for trails.bin. */
export const trailsReady: Promise<void> | undefined = undefined
