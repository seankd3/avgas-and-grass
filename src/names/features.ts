import { surveyLimit } from '../land'
import type { Ground } from './ground'

export type Point = { x: number; z: number }
export type Kind = 'river' | 'lake' | 'glacier' | 'pass' | 'peak' | 'bay' | 'island' | 'range'

/** What a stranger would notice first, each 0 to 1 and free of sudden steps. */
export interface Traits {
  wood: number
  ice: number
  coast: number
  high: number
  big: number
  long: number
  round: number
  crooked: number
  fast: number
  sharp: number
  bare: number
}

export interface Feature extends Point {
  kind: Kind
  /** Kilometres of length, square kilometres or metres of rise, by kind. Never compared across kinds. */
  size: number
  /** 0 to 1. What a map maker with little room would print first. */
  rank: number
  /** Down the middle of rivers, glaciers and ranges, a sampling of the area of everything else. */
  shape: Point[]
  line: boolean
  traits: Traits
  /** The water this joins, drains into or stands at the head of. */
  of?: Feature
  /** Set on a branch nearly as strong as the river it joins: which side it comes from. */
  fork?: 'North' | 'East' | 'South' | 'West'
}

// People name every creek they walk and only the great rivers beyond.
// Square kilometres for rivers, lakes, bays and islands. Metres of rise for peaks and passes.
const least = {
  near: { river: 6, glacier: 9, lake: 0.3, bay: 1.5, island: 0.15, peak: 190, pass: 90 },
  far: { river: 260, glacier: 260, lake: 7, bay: 60, island: 12, peak: 750, pass: 330 },
}
/** The size at which a feature is as important as any of its kind. */
const great = { river: 900, glacier: 400, lake: 300, bay: 400, island: 200, peak: 2200, pass: 900, range: 1 }

const clamp = (n: number) => Math.max(0, Math.min(1, n))

/** Fills one shared list with the cells that touch a cell, the four straight ones first. */
function touching(cols: number, rows: number) {
  const list = new Int32Array(8)
  const find = (i: number) => {
    const c = i % cols, w = c > 0, e = c < cols - 1, n = i >= cols, s = i < cols * (rows - 1)
    let k = 0
    if (e) list[k++] = i + 1
    if (s) list[k++] = i + cols
    if (w) list[k++] = i - 1
    if (n) list[k++] = i - cols
    if (e && s) list[k++] = i + cols + 1
    if (w && s) list[k++] = i + cols - 1
    if (w && n) list[k++] = i - cols - 1
    if (e && n) list[k++] = i - cols + 1
    return k
  }
  return { list, find }
}

/** Rain finds its way from every cell to the sea, filling what stands in its way. */
export function drain(g: Ground) {
  const { cols, rows, height } = g, n = cols * rows
  const receiver = new Int32Array(n).fill(-1), order = new Int32Array(n), level = new Int32Array(n).fill(-1)
  let top = 1
  for (let i = 0; i < n; i++) top = Math.max(top, Math.ceil(height[i] * 10) + 1)
  // Levels only ever rise, so one queue per decimetre keeps the cells sorted.
  const first = new Int32Array(top + 1).fill(-1), last = new Int32Array(top + 1).fill(-1), next = new Int32Array(n).fill(-1)
  const push = (i: number, h: number) => {
    level[i] = h
    if (first[h] < 0) first[h] = i
    else next[last[h]] = i
    last[h] = i
  }
  for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++)
    if (height[i] <= 0) push(i, 0)
    else if (!r || !c || r === rows - 1 || c === cols - 1) push(i, Math.ceil(height[i] * 10))
  const rank = new Int32Array(n).fill(n), beside = touching(cols, rows)
  let count = 0
  for (let h = 0; h <= top; h++) for (let i = first[h]; i >= 0; i = next[i]) {
    order[count] = i
    rank[i] = count++
    let steepest = 0
    for (let k = beside.find(i) - 1; k >= 0; k--) {
      const j = beside.list[k], step = Math.abs(i - j)
      if (level[j] < 0) {
        receiver[j] = i
        push(j, Math.max(h, Math.ceil(height[j] * 10)))
      } else if (rank[j] < rank[i] && receiver[i] >= 0) {
        const fall = (h - level[j]) / (step === 1 || step === cols ? 1 : Math.SQRT2)
        if (fall > steepest) {
          steepest = fall
          receiver[i] = j
        }
      }
    }
  }
  const area = new Float32Array(n).fill(1), main = new Int32Array(n).fill(-1)
  for (let k = n - 1; k >= 0; k--) {
    const i = order[k], j = receiver[i]
    if (j < 0) continue
    area[j] += area[i]
    if (main[j] < 0 || area[i] > area[main[j]]) main[j] = i
  }
  return { receiver, order, area, main }
}

/** Cells to the nearest marked one, near enough to a true circle. */
function spread(marked: (i: number) => boolean, cols: number, rows: number) {
  const d = new Float32Array(cols * rows)
  const near = (i: number, j: number, step: number) => { if (d[j] + step < d[i]) d[i] = d[j] + step }
  for (let i = 0; i < d.length; i++) d[i] = marked(i) ? 0 : 1e6
  const pass = (from: number, to: number, way: number) => {
    for (let r = from; r !== to; r += way) for (let k = 0; k < cols; k++) {
      const c = way > 0 ? k : cols - 1 - k, i = r * cols + c, back = i - way * cols
      const behind = way > 0 ? c > 0 : c < cols - 1, ahead = way > 0 ? c < cols - 1 : c > 0
      if (behind) near(i, i - way, 1)
      if (r === from) continue
      near(i, back, 1)
      if (behind) near(i, back - way, Math.SQRT2)
      if (ahead) near(i, back + way, Math.SQRT2)
    }
  }
  pass(0, rows, 1)
  pass(rows - 1, -1, -1)
  return d
}

function patches(inside: (i: number) => boolean, cols: number, rows: number) {
  const seen = new Uint8Array(cols * rows), found: number[][] = [], beside = touching(cols, rows)
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || !inside(i)) continue
    seen[i] = 1
    const cells = [i]
    for (let k = 0; k < cells.length; k++) {
      for (let b = beside.find(cells[k]) - 1; b >= 0; b--) {
        const j = beside.list[b]
        if (seen[j] || !inside(j)) continue
        seen[j] = 1
        cells.push(j)
      }
    }
    found.push(cells)
  }
  return found
}

/** Peaks by how far a climber must drop before going higher, and the saddle where each one ends. */
function summits(g: Ground) {
  const { cols, rows, height } = g, n = cols * rows
  const bins = new Int32Array(60002), sorted = new Int32Array(n)
  const bin = (i: number) => Math.min(60000, Math.ceil(height[i] * 10))
  let land = 0
  for (let i = 0; i < n; i++) if (height[i] > 0) {
    bins[60001 - bin(i)]++
    land++
  }
  for (let k = 1; k < bins.length; k++) bins[k] += bins[k - 1]
  for (let i = 0; i < n; i++) if (height[i] > 0) sorted[bins[60000 - bin(i)]++] = i
  const root = new Int32Array(n).fill(-1), beside = touching(cols, rows)
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  const found: { peak: number; saddle: number; rise: number }[] = []
  for (let k = 0; k < land; k++) {
    const i = sorted[k]
    root[i] = i
    for (let s = beside.find(i) - 1; s >= 0; s--) {
      const j = beside.list[s]
      if (root[j] < 0) continue
      const a = find(i), b = find(j)
      if (a === b) continue
      // A component is known by its summit.
      const [high, low] = height[a] > height[b] || (height[a] === height[b] && a < b) ? [a, b] : [b, a]
      root[low] = high
      if (height[low] - height[i] > 60) found.push({ peak: low, saddle: i, rise: height[low] - height[i] })
    }
  }
  for (let i = 0; i < n; i++) if (root[i] === i && height[i] > 60) found.push({ peak: i, saddle: -1, rise: height[i] })
  return found
}

export function findFeatures(g: Ground): Feature[] {
  const { cols, rows, cell, height, ice, lake } = g
  const km = cell / 1000, grain = km * km
  const at = (i: number): Point => ({ x: g.west + (i % cols + 0.5) * cell, z: g.north + (Math.floor(i / cols) + 0.5) * cell })
  const home = (i: number) => {
    const { x, z } = at(i)
    return Math.max(Math.abs(x), Math.abs(z)) < surveyLimit
  }
  const enough = (i: number) => least[home(i) ? 'near' : 'far']
  const { receiver, order, area, main } = drain(g)
  const toSea = spread(i => height[i] <= 0, cols, rows)
  const mean = (plane: ArrayLike<number>, i: number, reach: number) => {
    let sum = 0, count = 0
    const c = i % cols, r = Math.floor(i / cols)
    for (let b = Math.max(0, r - reach); b <= Math.min(rows - 1, r + reach); b++)
      for (let a = Math.max(0, c - reach); a <= Math.min(cols - 1, c + reach); a++, count++) sum += plane[b * cols + a]
    return sum / count
  }
  const out: Feature[] = []
  function add(kind: Kind, i: number, size: number, cells: number[], line: boolean, more: Partial<Traits> = {}) {
    const step = Math.max(1, line ? 2 : Math.ceil(cells.length / 90))
    const shape = cells.filter((_, k) => k % step === 0 || k === cells.length - 1).map(at)
    const rank = clamp(Math.log(1 + 40 * size / great[kind]) / Math.log(41))
    const wood = mean(g.canopy, i, 7) / 255, frozen = mean(ice, i, 12)
    const f: Feature = {
      kind, ...at(i), size, rank, shape, line,
      traits: {
        wood, ice: frozen, coast: Math.exp(-toSea[i] * km / 4), high: clamp(height[i] / 2200), big: rank,
        long: 0, round: 0, crooked: 0, fast: 0, sharp: 0, bare: clamp(1 - wood - frozen), ...more,
      },
    }
    out.push(f)
    return f
  }

  // Follow each river up its strongest branch. What it passes on the way becomes a river of its own.
  const owner = new Map<number, Feature>()
  for (let k = 0; k < order.length; k++) {
    const mouth = order[k], to = receiver[mouth]
    if (to < 0 || (height[to] > 0 && main[to] === mouth)) continue
    const need = enough(mouth)
    if (area[mouth] * grain < need.river) continue
    const path = [mouth]
    for (let i = main[mouth]; i >= 0 && area[i] * grain > need.river * 0.3; i = main[i]) path.push(i)
    let snout = path.findIndex((_, a) => a + 3 < path.length && [0, 1, 2, 3].every(b => ice[path[a + b]]))
    if (snout < 0) snout = path.length
    const water = path.slice(0, snout), frozen = path.slice(snout)
    const parent = owner.get(to)
    let river: Feature | undefined
    if (water.length * km >= 2) {
      const a = at(mouth), b = at(water.at(-1)!), length = water.length * km
      const straight = Math.hypot(a.x - b.x, a.z - b.z) / 1000
      river = add('river', water[Math.floor(water.length / 3)], area[mouth] * grain, water, true, {
        long: clamp(length / 60), crooked: clamp((length / Math.max(straight, 1) - 1) * 1.6),
        fast: clamp((height[water.at(-1)!] - height[mouth]) / length / 60),
      })
      if (parent) river.of = parent
      const rival = main[to]
      if (parent?.kind === 'river' && !parent.fork && rival >= 0 && area[mouth] > 0.35 * area[rival]) {
        const reach = (i: number) => {
          for (let s = 0; s < 14 && main[i] >= 0; s++) i = main[i]
          return at(i)
        }
        const u = reach(mouth), v = reach(rival), dx = u.x - v.x, dz = u.z - v.z
        river.fork = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'East' : 'West') : dz > 0 ? 'South' : 'North'
      }
      for (const i of water) owner.set(i, river)
    }
    if (!frozen.length) continue
    if (area[frozen[0]] * grain < need.glacier || frozen.length * km < 2.4) continue
    const glacier = add('glacier', frozen[Math.floor(frozen.length / 4)], area[frozen[0]] * grain, frozen, true, { long: clamp(frozen.length * km / 40) })
    glacier.of = river ?? parent
    for (const i of frozen) owner.set(i, glacier)
  }

  for (const cells of patches(i => lake[i] > 0 && !ice[i] && height[i] > 0, cols, rows)) {
    const size = cells.length * grain, middle = centre(cells, cols)
    if (size < enough(middle).lake) continue
    const outlet = cells.reduce((a, b) => (area[b] > area[a] ? b : a))
    const f = add('lake', middle, size, cells, false, outline(cells, cols))
    f.of = owner.get(outlet) ?? owner.get(receiver[outlet])
  }

  // A bay is water where a circle four kilometres across will not fit between the shores.
  const wide = 2 / km
  const toLand = spread(i => height[i] > 0, cols, rows)
  const toOpen = spread(i => toLand[i] > wide, cols, rows)
  for (const cells of patches(i => height[i] <= 0 && toOpen[i] > wide, cols, rows)) {
    const size = cells.length * grain, middle = centre(cells, cols)
    if (size >= enough(middle).bay) add('bay', middle, size, cells, false, outline(cells, cols))
  }
  const lands = patches(i => height[i] > 0, cols, rows)
  const mainland = lands.reduce((a, b) => (b.length > a.length ? b : a), [])
  for (const cells of lands) {
    const size = cells.length * grain, middle = centre(cells, cols)
    if (cells !== mainland && size >= enough(middle).island) add('island', middle, size, cells, false, outline(cells, cols))
  }

  const heights = summits(g)
  const peaks = heights.filter(p => p.rise >= enough(p.peak).peak).map(p =>
    add('peak', p.peak, p.rise, [p.peak], false, { sharp: clamp((height[p.peak] - mean(height, p.peak, 5)) / 450) }))
  for (const { saddle, rise } of heights) {
    // Nobody names every dip in an icefield.
    if (saddle < 0 || rise < enough(saddle).pass || mean(ice, saddle, 3) > 0.4) continue
    // Water must run off both ways, down into two different valleys.
    const c = saddle % cols, r = Math.floor(saddle / cols), feet: number[] = []
    for (let b = Math.max(0, r - 2); b <= Math.min(rows - 1, r + 2); b++) for (let a = Math.max(0, c - 2); a <= Math.min(cols - 1, c + 2); a++) {
      let i = b * cols + a
      for (let s = 0; s < 14 && receiver[i] >= 0 && height[receiver[i]] > 0; s++) i = receiver[i]
      if (height[saddle] - height[i] > 80) feet.push(i)
    }
    const from = feet[0], to = feet.find(i => Math.hypot(i % cols - from % cols, Math.floor(i / cols) - Math.floor(from / cols)) * km > 2.2)
    if (to === undefined) continue
    let below: Feature | undefined
    for (let i = receiver[saddle], s = 0; i >= 0 && !below && s < 40; i = receiver[i], s++) below = owner.get(i)
    add('pass', saddle, rise, [saddle], false).of = below
  }

  // Peaks that stand together make a range, led by the highest left.
  const left = [...peaks].sort((a, b) => b.size - a.size || a.x - b.x || a.z - b.z)
  while (left.length) {
    const group = left.filter(p => Math.hypot(p.x - left[0].x, p.z - left[0].z) < 15000)
    for (const p of group) left.splice(left.indexOf(p), 1)
    if (group.length < 4) continue
    const x = group.reduce((s, p) => s + p.x, 0) / group.length, z = group.reduce((s, p) => s + p.z, 0) / group.length
    const col = Math.round((x - g.west) / cell - 0.5), row = Math.round((z - g.north) / cell - 0.5)
    // The high ground gives the way it runs. A handful of summits would swing about.
    const high: (Point & { w: number })[] = []
    for (let b = -72; b <= 72; b += 6) for (let a = -72; a <= 72; a += 6) {
      const c = col + a, r = row + b
      if (Math.hypot(a, b) <= 72 && c >= 0 && r >= 0 && c < cols && r < rows)
        high.push({ x: a, z: b, w: Math.max(0, height[r * cols + c]) ** 2 })
    }
    const { angle, long } = lie(high), reach = 9000
    const range = add('range', row * cols + col, group.reduce((s, p) => s + p.rank, 0) / 12, [], true, { long })
    range.shape = [-1, 0, 1].map(k => ({ x: x + k * reach * Math.cos(angle), z: z + k * reach * Math.sin(angle) }))
    for (const p of group) p.of = range
  }
  return out
}

/** The way a scatter of points runs, and how narrow it is. */
function lie(points: readonly (Point & { w?: number })[]) {
  const all = points.reduce((s, { w = 1 }) => s + w, 0)
  const x = points.reduce((s, { x, w = 1 }) => s + x * w, 0) / all, z = points.reduce((s, { z, w = 1 }) => s + z * w, 0) / all
  let a = 0, b = 0, c = 0
  for (const p of points) {
    const { w = 1 } = p
    a += w * (p.x - x) ** 2
    b += w * (p.x - x) * (p.z - z)
    c += w * (p.z - z) ** 2
  }
  const spread = Math.hypot(a - c, 2 * b)
  return { angle: Math.atan2(2 * b, a - c) / 2, long: 1 - Math.sqrt(Math.max(0, a + c - spread) / (a + c + spread || 1)) }
}
const cellsAt = (cells: readonly number[], cols: number) => cells.map(i => ({ x: i % cols, z: Math.floor(i / cols) }))
function outline(cells: readonly number[], cols: number) {
  const { long } = lie(cellsAt(cells, cols))
  return { long, round: 1 - long }
}
/** The cell of a patch nearest its middle. */
function centre(cells: readonly number[], cols: number) {
  const at = cellsAt(cells, cols)
  const x = at.reduce((s, p) => s + p.x, 0) / at.length, z = at.reduce((s, p) => s + p.z, 0) / at.length
  let best = 0
  for (let k = 1; k < at.length; k++)
    if ((at[k].x - x) ** 2 + (at[k].z - z) ** 2 < (at[best].x - x) ** 2 + (at[best].z - z) ** 2) best = k
  return cells[best]
}
