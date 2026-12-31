// Entry for tools/wildlife/trails.mjs: least-cost lines between good habitat.
//
// Feeding grounds, water and passes are picked across the land and joined to their neighbours by
// the cheapest walk an animal can find: gentle ground, dry feet, thin brush, a wide berth round
// people. A route that is already worn costs less, so the ways between many places merge into a
// few main trails, and streams are crossed where they are shallow.
//
// The land is held 44 km at a time, so the work goes tile by tile, each with the ground about it.
// Stops are found on all of them first, then the ways between are walked, then the lines finished.
import survey from '../../src/survey.json'
import { altitude, apron, bank, clamp, ecology, ice, noise, smooth, stripDistance, stripsBy, worldBounds } from '../../src/land'
import { farHeight, hasFreshwater, inland, loadRegion, moveRegion, squareSize, towns, wayGap } from '../../src/worldsim'
import { curve, pack, unit, type Line, type Route } from '../../src/wildlife/trails'

type Spot = { x: number; z: number }
export type Bounds = { west: number; north: number; east: number; south: number }
// The nodes of the survey, so a stream is always seen at its full depth.
const step = 10
// A tile is three squares of land with one more on every side, the first about home.
const tile = 3 * squareSize, corner = -1.5 * squareSize
const out = (n: number, up: (n: number) => number) => corner + up((n - corner) / tile) * tile
export const everywhere: Bounds = {
  west: out(worldBounds.minX, Math.floor), north: out(worldBounds.minZ, Math.floor),
  east: out(worldBounds.maxX, Math.ceil), south: out(worldBounds.maxZ, Math.ceil),
}

/** Deepest water an animal wades by choice, m. */
export const wade = 0.8
/** Steepest it climbs along its own trail, rise over run. */
export const steepest = 0.7
/** Metres it keeps from a street, a strip and a lonely cabin. */
export const berth = { town: 150, strip: 60, cabin: 50 }

/** The ground people keep animals off, as a square test over 50 m cells. */
export function people() {
  const near = new Map<string, number>(), size = 50
  const add = (x: number, z: number) => {
    const wide = Math.ceil((2 * berth.town + size) / size), i = Math.floor(x / size), j = Math.floor(z / size)
    for (let a = i - wide; a <= i + wide; a++)
      for (let b = j - wide; b <= j + wide; b++) {
        const d = Math.hypot((a + 0.5) * size - x, (b + 0.5) * size - z), id = `${a},${b}`
        if (d < (near.get(id) ?? 2 * berth.town)) near.set(id, d)
      }
  }
  for (const t of towns) for (const s of t.streets) {
    for (const p of s.road) add(p.x, p.z)
    for (const l of s.lots) for (const p of l.outline) add(p.x, p.z)
  }
  const cabins: Spot[] = Object.values(survey.sites)
  /** 0 where nobody lives, up to 1 at the berth animals keep, and Infinity inside it. */
  return (x: number, z: number) => {
    let fear = 0
    const shun = (d: number, keep: number, wary: number) => { fear = d < keep ? Infinity : Math.max(fear, 1 - (d - keep) / (wary - keep)) }
    const town = near.get(`${Math.floor(x / size)},${Math.floor(z / size)}`)
    // Cells are told apart to within half their diagonal.
    if (town !== undefined) shun(town - 36, berth.town, 2 * berth.town)
    if (fear < Infinity) shun(apron(x, z), berth.strip, 200)
    for (const s of stripsBy(x, z)) if (fear < Infinity) shun(stripDistance(s, x, z), berth.strip, 200)
    for (const c of cabins) if (fear < Infinity) shun(Math.hypot(c.x - x, c.z - z), berth.cabin, 150)
    return fear
  }
}

const turns = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
function lattice({ west, north, east, south }: Bounds, fear: ReturnType<typeof people>) {
  const cols = Math.round((east - west) / step) + 1, rows = Math.round((south - north) / step) + 1
  const x = (c: number) => west + c * step, z = (r: number) => north + r * step
  const heights = new Float32Array(cols * rows).fill(NaN), tolls = new Float32Array(cols * rows).fill(NaN)
  const height = (c: number, r: number) => {
    const i = r * cols + c, h = heights[i]
    return h === h ? h : (heights[i] = altitude(x(c), z(r)))
  }
  /** What each metre costs, before climbing. Infinite where no animal goes. */
  function price(c: number, r: number) {
    if (c < 1 || r < 1 || c >= cols - 1 || r >= rows - 1) return Infinity
    const u = x(c), v = z(r)
    if (u < worldBounds.minX || v < worldBounds.minZ || u > worldBounds.maxX || v > worldBounds.maxZ) return Infinity
    const y = height(c, r)
    // Bare rock and old snow above, the tide below.
    if (y < 0.7 || y > 830 || bank(u, v) < 6 || ice(u, v) > 0.1) return Infinity
    const deep = inland(u, v)
    if (deep > wade - 0.1) return Infinity
    const side = Math.hypot(height(c + 1, r) - height(c - 1, r), height(c, r + 1) - height(c, r - 1)) / (2 * step)
    if (side > 0.85) return Infinity
    const shy = fear(u, v)
    if (shy === Infinity) return Infinity
    let toll = 1 + (side / 0.3) ** 2 + 5 * shy
    // A crossing is worth going out of the way for, and more so the deeper it is.
    if (deep) toll += 3 + 14 * deep
    // They cross roads and keep off them.
    if (wayGap(u, v) < 12) toll += 1.5
    const e = ecology(u, v)
    if (e) toll += 4 * smooth(0.5, 0.95, e.wetness) + 0.5 * (e.willow + e.alder) + 0.4 * e.canopy + 0.8 * e.scree
    // The crest of a ridge and the lip of a bank are dry, open and level.
    const about = 6
    if (c >= about && r >= about && c < cols - about && r < rows - about) {
      const crest = y - (height(c - about, r) + height(c + about, r) + height(c, r - about) + height(c, r + about)) / 4
      toll *= 1 - 0.35 * smooth(1, 9, crest)
    }
    if (!deep && hasFreshwater(u - 30, v - 30, 60, 0) &&
      (inland(u + 30, v) || inland(u - 30, v) || inland(u, v + 30) || inland(u, v - 30))) toll *= 0.8
    // Windfalls, boulders and holes that no map shows.
    return toll * (0.7 + 0.8 * noise(u / 41, v / 41) + 0.3 * noise(u / 17 + 5, v / 17))
  }
  const toll = (c: number, r: number) => {
    const i = r * cols + c, t = tolls[i]
    return t === t ? t : (tolls[i] = price(c, r))
  }
  // Two bits for each step east or south of a node: looked at, and too steep.
  const looked = new Uint8Array(cols * rows)
  /** Whether broken ground hides a ledge between a node and its neighbour in direction `k`. */
  function ledge(c: number, r: number, k: number): boolean {
    if (k > 3) return ledge(c + turns[k][0], r + turns[k][1], k - 4)
    const i = r * cols + c, bits = (looked[i] >> (2 * k)) & 3
    if (bits) return bits === 3
    const [u, v] = turns[k], run = (Math.hypot(u, v) * step) / 2, middle = altitude(x(c + u / 2), z(r + v / 2))
    const steep = Math.max(Math.abs(middle - height(c, r)), Math.abs(height(c + u, r + v) - middle)) > run * (steepest - 0.1)
    looked[i] |= (steep ? 3 : 1) << (2 * k)
    return steep
  }
  return { cols, rows, x, z, height, toll, ledge }
}
type Lattice = ReturnType<typeof lattice>

type Stop = Spot
/** Somewhere to go: the best feeding in every square of the land, and the passes between valleys. */
function stops(g: Lattice, edge: number): Stop[] {
  const out: Stop[] = []
  const block = 110, every = 10
  for (let r0 = edge; r0 < g.rows - edge - 1; r0 += block)
    for (let c0 = edge; c0 < g.cols - edge - 1; c0 += block) {
      let best = 0.25, at: Stop | undefined, notch = 45, pass: Stop | undefined
      for (let r = r0 + every / 2; r < Math.min(r0 + block, g.rows - 1); r += every)
        for (let c = c0 + every / 2; c < Math.min(c0 + block, g.cols - 1); c += every) {
          const toll = g.toll(c, r)
          if (toll > 8) continue
          const x = g.x(c), z = g.z(r), y = g.height(c, r), e = ecology(x, z)!
          const browse = e.willow + 0.6 * e.alder + 0.4 * e.balsamPoplar + 0.2 * e.birch
          const lichen = (0.6 * e.heath + 0.5 * e.tussock + 0.4 * e.dwarfBirch) * (1 - e.canopy)
          const water = hasFreshwater(x - 40, z - 40, 80, 0) ? 0.35 : 0
          const score = Math.max(browse, lichen) + water - 0.08 * toll + 0.25 * noise(x / 90 + 3, z / 90)
          if (score > best) best = score, at = { x, z }
          // Low ground one way and high ground the other.
          for (const [u, v] of [[1, 0], [1, 1], [0, 1], [1, -1]]) {
            const k = Math.round(40 / Math.hypot(u, v)), rise = (a: number, b: number) =>
              c + a < 0 || r + b < 0 || c + a >= g.cols || r + b >= g.rows ? 0 : g.height(c + a, r + b) - y
            const depth = Math.min(rise(u * k, v * k), rise(-u * k, -v * k), -rise(-v * k, u * k), -rise(v * k, -u * k))
            if (depth > notch) notch = depth, pass = { x, z }
          }
        }
      if (at) out.push(at)
      if (pass && !(at && Math.hypot(at.x - pass.x, at.z - pass.z) < 500)) out.push(pass)
    }
  return out
}

/** Which stops are neighbours: no third one stands in the circle between them. */
function neighbours(list: readonly Stop[]) {
  const pairs: { a: Stop; b: Stop; d: number }[] = [], longest = 4200
  const about = new Map<string, number[]>(), key = (x: number, z: number) => `${Math.floor(x / longest)},${Math.floor(z / longest)}`
  list.forEach(({ x, z }, k) => {
    const id = key(x, z), here = about.get(id)
    if (here) here.push(k)
    else about.set(id, [k])
  })
  list.forEach((a, i) => {
    const near: number[] = []
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) near.push(...about.get(key(a.x + u * longest, a.z + v * longest)) ?? [])
    for (const j of near.sort((p, q) => p - q)) {
      const b = list[j], d = Math.hypot(a.x - b.x, a.z - b.z)
      if (j <= i || d > longest) continue
      const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2
      if (!near.some((n) => n !== i && n !== j && Math.hypot(list[n].x - x, list[n].z - z) < d / 2)) pairs.push({ a, b, d })
    }
  })
  return pairs.sort((p, q) => p.d - q.d)
}

/** Walks every pair and adds to how often each step between two nodes is taken. `whole` numbers a node over all the land. */
/** `known` are the steps worn before, near enough to be followed. Returns the new ones and how often each was taken. */
function wear(g: Lattice, pairs: ReturnType<typeof neighbours>, whole: Whole, known: Iterable<number>) {
  const steps = new Map<number, number>()
  const worn = new Uint8Array(g.cols * g.rows), node = (p: Stop) => ({ c: Math.round((p.x - g.x(0)) / step), r: Math.round((p.z - g.z(0)) / step) })
  const c0 = Math.round((g.x(0) - whole.x(0)) / step), r0 = Math.round((g.z(0) - whole.z(0)) / step)
  const id = (c: number, r: number) => (r + r0) * whole.cols + c + c0
  // What the tiles before this one have worn.
  for (const old of known) {
    const n = Math.floor(old / 4), k = old % 4, c = (n % whole.cols) - c0, r = Math.floor(n / whole.cols) - r0
    for (const [u, v] of [[c, r], [c + turns[k][0], r + turns[k][1]]]) if (u >= 0 && v >= 0 && u < g.cols && v < g.rows) worn[v * g.cols + u] = 1
  }
  let far = new Float64Array(0), back = new Int8Array(0)
  const keys: number[] = [], items: number[] = []
  function push(key: number, item: number) {
    let k = keys.length
    while (k) {
      const up = (k - 1) >> 1
      if (keys[up] <= key) break
      keys[k] = keys[up]
      items[k] = items[up]
      k = up
    }
    keys[k] = key
    items[k] = item
  }
  function pop() {
    const top = items[0], key = keys.pop()!, item = items.pop()!, n = keys.length
    if (!n) return top
    let k = 0
    for (;;) {
      let c = 2 * k + 1
      if (c >= n) break
      if (c + 1 < n && keys[c + 1] < keys[c]) c++
      if (keys[c] >= key) break
      keys[k] = keys[c]
      items[k] = items[c]
      k = c
    }
    keys[k] = key
    items[k] = item
    return top
  }
  let walked = 0
  for (const { a: p, b: q, d } of pairs) {
    const a = node(p), b = node(q)
    const room = Math.ceil(Math.max(700, 0.4 * d) / step)
    const c0 = Math.max(0, Math.min(a.c, b.c) - room), c1 = Math.min(g.cols - 1, Math.max(a.c, b.c) + room)
    const r0 = Math.max(0, Math.min(a.r, b.r) - room), r1 = Math.min(g.rows - 1, Math.max(a.r, b.r) + room)
    const w = c1 - c0 + 1, h = r1 - r0 + 1
    if (far.length < w * h) far = new Float64Array(w * h), back = new Int8Array(w * h)
    far.fill(Infinity, 0, w * h)
    keys.length = items.length = 0
    const from = (a.r - r0) * w + a.c - c0, to = (b.r - r0) * w + b.c - c0
    far[from] = 0
    push(0, from)
    while (keys.length) {
      const key = keys[0], i = pop()
      // Further round than this, and nobody walks between them.
      if (i === to || key > 9 * d) break
      if (key > far[i]) continue
      const c = i % w + c0, r = Math.floor(i / w) + r0, toll = g.toll(c, r), y = g.height(c, r)
      const known = worn[r * g.cols + c]
      for (let k = 0; k < 8; k++) {
        const u = c + turns[k][0], v = r + turns[k][1]
        if (u < c0 || v < r0 || u > c1 || v > r1) continue
        const next = g.toll(u, v)
        if (next === Infinity) continue
        const run = k & 1 ? step * Math.SQRT2 : step, climb = Math.abs(g.height(u, v) - y) / run
        if (climb > steepest - 0.1) continue
        const cost = key + run * (0.5 * (toll + next) + (climb / 0.17) ** 2) * (known && worn[v * g.cols + u] ? 0.4 : 1)
        const j = (v - r0) * w + u - c0
        if (cost >= far[j] || climb > 0.3 && g.ledge(c, r, k)) continue
        far[j] = cost
        back[j] = k
        push(cost, j)
      }
    }
    if (!(far[to] <= 9 * d)) continue
    walked++
    for (let c = b.c, r = b.r; c !== a.c || r !== a.r;) {
      const k = back[(r - r0) * w + c - c0], i = r * g.cols + c
      worn[i] = 1
      c -= turns[k][0]
      r -= turns[k][1]
      // Named from whichever of its two nodes looks east or south.
      const name = k < 4 ? id(c, r) * 4 + k : id(c + turns[k][0], r + turns[k][1]) * 4 + k - 4
      steps.set(name, (steps.get(name) ?? 0) + 1)
    }
    worn[a.r * g.cols + a.c] = 1
  }
  return { walked, steps }
}

/** Every node of all the land, numbered. */
const grid = ({ west, north, east }: Bounds) => ({ cols: Math.round((east - west) / step) + 1, x: (c: number) => west + c * step, z: (r: number) => north + r * step })
type Whole = ReturnType<typeof grid>

/** Most nodes in one line, so that none is drawn far beyond where it is seen. */
const longest = 300
/** Joins the steps into lines that run from fork to fork. */
function join(g: Whole, steps: Map<number, number>) {
  const at = new Map<number, number[]>()
  const other = (id: number, node: number) => {
    const a = Math.floor(id / 4), [u, v] = turns[id % 4], b = a + u + v * g.cols
    return node === a ? b : a
  }
  for (const id of steps.keys())
    for (const node of [Math.floor(id / 4), other(id, Math.floor(id / 4))]) {
      const list = at.get(node)
      if (list) list.push(id)
      else at.set(node, [id])
    }
  const done = new Set<number>(), lines: { nodes: number[]; walks: number }[] = []
  const follow = (start: number, first: number) => {
    let nodes = [start]
    let node = start, id: number | undefined = first, walks = 0
    while (id !== undefined && !done.has(id)) {
      done.add(id)
      walks += steps.get(id)!
      nodes.push((node = other(id, node)))
      const list: number[] = at.get(node)!
      id = list.length === 2 ? list.find((n) => !done.has(n)) : undefined
      if (nodes.length <= longest || id === undefined) continue
      lines.push({ nodes, walks: walks / (nodes.length - 1) })
      nodes = [node]
      walks = 0
    }
    lines.push({ nodes, walks: walks / (nodes.length - 1) })
  }
  for (const [node, list] of at) if (list.length !== 2) for (const id of list) if (!done.has(id)) follow(node, id)
  // What is left runs in rings.
  for (const id of steps.keys()) if (!done.has(id)) follow(Math.floor(id / 4), id)
  return lines
}

/** The points of a finished line that no animal would walk to from the ones before. */
export function unfit({ x, z }: Pick<Line, 'x' | 'z'>) {
  const bad: number[] = []
  for (let k = 0; k < x.length; k++) {
    // Over about six metres: a body's length either way, not one hummock.
    const b = Math.max(0, k - 2), run = Math.hypot(x[k] - x[b], z[k] - z[b]), y = altitude(x[k], z[k])
    if (inland(x[k], z[k]) > wade || y < 0.4 || Math.abs(y - altitude(x[b], z[b])) > steepest * run) bad.push(k)
  }
  return bad
}

/** Take the corners of the lattice off a line. */
function ease(line: Spot[]) {
  for (let pass = 0; pass < 3; pass++)
    line = line.map((p, k) => {
      if (!k || k === line.length - 1) return p
      const a = line[k - 1], b = line[k + 1], q = { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 }
      return inland(q.x, q.z) <= Math.max(0.5, inland(p.x, p.z)) ? q : p
    })
  return line
}

/** Leave out whatever does not fit the ground once the line has been rounded off as the game does. */
function sound(route: Route): Route[] {
  const line = curve(route), bad = new Set<number>()
  for (const k of unfit(line)) {
    let best = 0, nearest = Infinity
    route.points.forEach((p, n) => {
      const d = Math.hypot(p.x * unit - line.x[k], p.z * unit - line.z[k])
      if (d < nearest) nearest = d, best = n
    })
    bad.add(best)
  }
  if (!bad.size) return [route]
  const parts: Route[] = []
  let points: Route['points'] = []
  route.points.forEach((p, n) => {
    if (!bad.has(n)) return void points.push(p)
    parts.push({ points, use: route.use })
    points = []
  })
  parts.push({ points, use: route.use })
  // A scrap of trail leads nowhere.
  return parts.filter((r) => r.points.length > 8).flatMap(sound)
}

/** The tiles that make up a piece of land, clipped to it, each with the squares of land to hold for it. */
function tiles({ west, north, east, south }: Bounds) {
  const list: { inner: Bounds; row: number; col: number }[] = []
  const first = (n: number) => Math.floor((n - corner) / tile)
  for (let j = first(north); corner + j * tile < south; j++)
    for (let i = first(west); corner + i * tile < east; i++) {
      const x = corner + i * tile, z = corner + j * tile
      const inner = { west: Math.max(west, x), north: Math.max(north, z), east: Math.min(east, x + tile), south: Math.min(south, z + tile) }
      let land = false
      for (let u = inner.west; u <= inner.east && !land; u += 400) for (let v = inner.north; v <= inner.south && !land; v += 400) land = farHeight(u, v) > 0
      if (land) list.push({ inner, row: 3 * j, col: 3 * i })
    }
  return list
}
const grow = ({ west, north, east, south }: Bounds, by: number, most: Bounds): Bounds => ({
  west: Math.max(most.west, west - by), north: Math.max(most.north, north - by), east: Math.min(most.east, east + by), south: Math.min(most.south, south + by),
})

type Pairs = ReturnType<typeof neighbours>
/** What one tile has to have done, for whichever thread takes it. Each needs only the land about that tile. */
export type Job = { k: number } & ({ find: true } | { wear: Pairs; known: Float64Array } | { lay: Route[] })
export type Done = { stops: Stop[] } | { walked: number; ids: Float64Array; walks: Float64Array } | { routes: Route[] }
type Hold = (row: number, col: number) => Promise<void>

/** Does the jobs of any tile, one after the other. `hold` brings in the 44 km of land whose first square is given. */
export function hand(bounds: Bounds, hold: Hold) {
  const parts = tiles(bounds), whole = grid(bounds), fear = people()
  return async (job: Job): Promise<Done> => {
    const { inner, row, col } = parts[job.k]
    await hold(row, col)
    if ('find' in job) {
      // The passes look 400 m about them.
      const rim = 50, wide = { west: inner.west - rim * step, north: inner.north - rim * step, east: inner.east + rim * step, south: inner.south + rim * step }
      return { stops: stops(lattice(wide, fear), rim) }
    }
    if ('lay' in job) return { routes: job.lay.flatMap(({ points, use }) => sound({ points, use })) }
    const { walked, steps } = wear(lattice(grow(inner, 4000, bounds), fear), job.wear, whole, job.known)
    return { walked, ids: Float64Array.from(steps.keys()), walks: Float64Array.from(steps.values()) }
  }
}

/** `all` does a list of jobs, in any order and on any number of threads, and answers in the order of the list. */
export async function bake(bounds: Bounds, all: (jobs: Job[]) => Promise<Done[]>, say: (...words: unknown[]) => void = () => {}) {
  const parts = tiles(bounds), whole = grid(bounds)
  const inside = ({ x, z }: Spot, { west, north, east, south }: Bounds) => x >= west && x < east && z >= north && z < south
  const list = (await all(parts.map((_, k) => ({ k, find: true })))).flatMap(done => (done as { stops: Stop[] }).stops)
  const pairs = neighbours(list), steps = new Map<number, number>()
  say(parts.length, 'tiles,', list.length, 'feeding grounds and passes,', pairs.length, 'neighbours')
  let walked = 0
  // A walk follows what is worn already, up to 4 km past its own tile. So tiles that touch take turns, in four waves,
  // and those of one wave know nothing of each other. The outcome is the same however many threads share the work.
  for (let wave = 0; wave < 4; wave++) {
    const jobs: Job[] = []
    for (const [k, { inner, row, col }] of parts.entries()) {
      if ((Math.abs(row / 3) % 2) * 2 + (Math.abs(col / 3) % 2) !== wave) continue
      const here = pairs.filter(({ a, b }) => inside({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, inner))
      if (!here.length) continue
      const near = grow(inner, 4200, bounds)
      const known = Float64Array.from([...steps.keys()].filter(id => {
        const n = Math.floor(id / 4)
        return inside({ x: whole.x(n % whole.cols), z: whole.z(Math.floor(n / whole.cols)) }, near)
      }))
      jobs.push({ k, wear: here, known })
    }
    for (const done of await all(jobs) as { walked: number; ids: Float64Array; walks: Float64Array }[]) {
      walked += done.walked
      done.ids.forEach((id, n) => steps.set(id, (steps.get(id) ?? 0) + done.walks[n]))
    }
    say('wave', wave + 1, 'of 4 done,', walked, 'walked')
  }
  const lines = join(whole, steps).map(({ nodes, walks }) => ({
    points: nodes.map((n) => ({ x: whole.x(n % whole.cols), z: whole.z(Math.floor(n / whole.cols)) })), use: clamp((walks - 1) / 4),
  }))
  const lays: Job[] = []
  for (const [k, { inner }] of parts.entries()) {
    const here = lines.filter(({ points }) => inside(points[points.length >> 1], inner))
    if (here.length) lays.push({ k, lay: here.map(({ points, use }) => ({ points: ease(points).map((p) => ({ x: Math.round(p.x / unit), z: Math.round(p.z / unit) })), use })) })
  }
  const routes = (await all(lays)).flatMap(done => (done as { routes: Route[] }).routes)
  say(walked, 'walked,', Math.round((routes.reduce((n, r) => n + r.points.length, 0) * step * 1.2) / 1000), 'km of trail in', routes.length, 'lines')
  return pack(routes)
}

/** The hand of one thread, with land of its own. */
export async function ready(read: (name: string) => Promise<Uint8Array>, bounds = everywhere) {
  await loadRegion(read)
  return hand(bounds, (row, col) => moveRegion(read, row, col))
}
export async function run(read: (name: string) => Promise<Uint8Array>, say: (...words: unknown[]) => void, bounds = everywhere, all?: (jobs: Job[]) => Promise<Done[]>) {
  const own = await ready(read, bounds)
  return bake(bounds, all ?? (async jobs => { const done: Done[] = []; for (const job of jobs) done.push(await own(job)); return done }), say)
}
