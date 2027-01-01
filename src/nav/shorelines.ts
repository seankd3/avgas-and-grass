import { coverWidth, heldSize, surveyStep, surveyWidth, type Chart, type Region } from '../worldsim'

/** A bank, as x and z in turn, m. One that runs round water or an island is closed, with the water on its left. */
export type Shoreline = Float32Array
type Edge = { left: number; top: number; right: number; bottom: number }
const step = 2 * surveyStep

/**
 * The banks of the sea, the lakes and every river that drains at least `basin` km², as lines a chart
 * or a moving map can draw at any scale. A creek narrower than the survey keeps its two banks and
 * stays joined from end to end, which no sampling of a picture can promise.
 */
export function shorelines(land: Region, basin: number): Shoreline[] {
  const n = coverWidth, code = Math.floor(2 * Math.log2(Math.max(1, basin * 1e6 / (step * step))))
  // Metres to the shore where the sea is near, else one step in or out of the water.
  const field = new Int16Array(n * n)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const i = r * n + c, river = land.flow[i] >> 3 >= Math.min(31, code)
    let wet = false
    for (let a = 2 * r; a < Math.min(surveyWidth, 2 * r + 2); a++) for (let b = 2 * c; b < Math.min(surveyWidth, 2 * c + 2); b++) {
      const water = land.water[a * surveyWidth + b]
      wet ||= water > 0 && water < 255 && (water <= 220 || river)
    }
    field[i] = wet ? -100 : Math.max(-100, Math.min(100, land.shore[i] || 1))
    // Water that runs off the edge is closed there.
    if (!r || !c || r === n - 1 || c === n - 1) field[i] = 100
  }
  return trace(field, n).map(loop => {
    for (let i = 0; i < loop.length; i += 2) {
      loop[i] = land.left + loop[i] * step
      loop[i + 1] = land.top + loop[i + 1] * step
    }
    return loop
  })
}

const away = 1e6
/** The coast and the lakes of the whole map, from its 200 m chart. Sea that runs off it goes on out of sight. */
export function coast({ cols, rows, height, lake }: Pick<Chart, 'cols' | 'rows' | 'height' | 'lake'>, map: { west: number; north: number; cell: number }): Shoreline[] {
  const field = new Float32Array(cols * rows)
  for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++)
    field[i] = !r || !c || r === rows - 1 || c === cols - 1 ? 100 : lake[i] ? -30 : Math.max(-100, Math.min(100, height[i] || 1))
  return trace(field, cols, rows).map(loop => {
    for (let i = 0; i < loop.length; i += 2) {
      const c = loop[i], r = loop[i + 1]
      loop[i] = map.west + (c + 0.5) * map.cell + (c < 2 ? -away : c > cols - 3 ? away : 0)
      loop[i + 1] = map.north + (r + 0.5) * map.cell + (r < 2 ? -away : r > rows - 3 ? away : 0)
    }
    return loop
  })
}

export const within = ({ left, top, right, bottom }: Edge, x: number, z: number) => x > left && x < right && z > top && z < bottom
/** What there is to draw of closed lines where they are kept: at its edge a survey ends and the water does not. */
export function strands(lines: readonly Shoreline[], kept: (x: number, z: number) => boolean): Shoreline[] {
  const out: Shoreline[] = []
  for (const line of lines) {
    const n = line.length
    let run: number[] = [], from = 0
    // Start after a gap, so that no strand is cut where its loop happened to begin.
    while (from < n && kept(line[from], line[from + 1])) from += 2
    if (from === n) from = 0
    for (let k = 0; k <= n; k += 2) {
      const i = (from + k) % n, x = line[i], z = line[i + 1]
      if (kept(x, z)) run.push(x, z)
      if (k === n || !kept(x, z)) {
        if (run.length > 2) out.push(Float32Array.from(run))
        run = []
      }
    }
  }
  return out
}
/** The ground a survey answers for, less the strip where its water is closed off. */
export function surveyed(land: Pick<Region, 'left' | 'top'>, less = 3 * step): Edge {
  return { left: land.left + less, top: land.top + less, right: land.left + heldSize - less, bottom: land.top + heldSize - less }
}

/** Closed lines round everything below zero on a lattice `n` across, in lattice steps. */
export function trace(field: ArrayLike<number>, n: number, rows = n): Float32Array[] {
  // Each line crosses an edge of a cell once: 2i to the right of node i, 2i + 1 below it.
  const next = new Map<number, number>()
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < n - 1; c++) {
    const i = r * n + c
    const kind = +(field[i] < 0) | +(field[i + 1] < 0) << 1 | +(field[i + n + 1] < 0) << 2 | +(field[i + n] < 0) << 3
    if (!kind || kind === 15) continue
    const top = 2 * i, right = 2 * i + 3, bottom = 2 * (i + n), left = 2 * i + 1
    if (kind === 1 || kind === 3 || kind === 7 || kind === 5) next.set(left, kind === 1 ? top : kind === 3 ? right : bottom)
    if (kind === 2 || kind === 6 || kind === 14 || kind === 10) next.set(top, kind === 2 ? right : kind === 6 ? bottom : left)
    if (kind === 4 || kind === 12 || kind === 13 || kind === 5) next.set(right, kind === 4 ? bottom : kind === 12 ? left : top)
    if (kind === 8 || kind === 9 || kind === 11 || kind === 10) next.set(bottom, kind === 8 ? left : kind === 9 ? top : right)
  }
  const out: Float32Array[] = []
  while (next.size) {
    const start = next.keys().next().value!
    let line: number[] = []
    for (let edge = start; next.has(edge);) {
      const i = edge >> 1, down = edge & 1, a = field[i], b = field[down ? i + n : i + 1], t = a / (a - b)
      line.push(i % n + (down ? 0 : t), Math.floor(i / n) + (down ? t : 0))
      const to = next.get(edge)!
      next.delete(edge)
      edge = to
    }
    // The lattice shows as stairs along a slanting bank.
    const m = line.length
    for (let pass = 0; pass < 2; pass++) line = line.map((v, i) => (line[(i + m - 2) % m] + 2 * v + line[(i + 2) % m]) / 4)
    const kept: number[] = []
    for (let i = 0; i < m; i += 2) {
      const k = kept.length, x = line[(i + 2) % m], y = line[(i + 3) % m]
      if (k) {
        const dx = x - kept[k - 2], dy = y - kept[k - 1], off = Math.abs(dx * (line[i + 1] - kept[k - 1]) - dy * (line[i] - kept[k - 2])) / (Math.hypot(dx, dy) || 1)
        if (off < 0.12 && Math.hypot(dx, dy) < 12) continue
      }
      kept.push(line[i], line[i + 1])
    }
    if (kept.length >= 8) out.push(Float32Array.from(kept))
  }
  return out
}
