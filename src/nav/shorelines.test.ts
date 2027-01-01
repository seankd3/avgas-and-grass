import { expect, it } from 'vitest'
import { region } from '../worldsim'
import { coast, shorelines, strands, surveyed, trace, within } from './shorelines'

const n = 40
/** Water where `wet` says so, one step in or out. */
const land = (wet: (c: number, r: number) => boolean) => Float32Array.from({ length: n * n }, (_, i) => wet(i % n, Math.floor(i / n)) ? -1 : 1)
const area = (line: Float32Array) => {
  let sum = 0
  for (let i = 0; i < line.length; i += 2) {
    const j = (i + 2) % line.length
    sum += line[i] * line[j + 1] - line[j] * line[i + 1]
  }
  return sum / 2
}

it('keeps a creek one node wide in one piece as it runs across the lattice', () => {
  const lines = trace(land((c, r) => c === r && c > 4 && c < 35), n)
  expect(lines).toHaveLength(1)
  const xs = lines[0].filter((_, i) => !(i % 2))
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(28)
})

it('turns the other way round an island than round the water about it', () => {
  const lines = trace(land((c, r) => Math.hypot(c - 20, r - 20) < 14 && Math.hypot(c - 20, r - 20) > 5), n)
  const [island, lake] = lines.map(area).sort((a, b) => Math.abs(a) - Math.abs(b))
  expect(Math.sign(island)).toBe(-Math.sign(lake))
  expect(Math.abs(lake)).toBeGreaterThan(Math.PI * 12.5 ** 2)
})

it('draws the greater rivers alone from further off', () => {
  const length = (lines: Float32Array[]) => lines.reduce((sum, l) => sum + l.length, 0)
  const all = length(shorelines(region!, 1.2)), main = length(shorelines(region!, 18))
  expect(main).toBeGreaterThan(500)
  expect(all).toBeGreaterThan(main * 1.2)
  expect(all).toBeLessThan(600000)
}, 60000)

it('draws no bank where the survey ends, only where the water does', () => {
  const all = shorelines(region!, 18), edge = surveyed(region!), drawn = strands(all, (x, z) => within(edge, x, z))
  const near = (l: Float32Array, k: 0 | 1, at: number) => l.filter((_, i) => i % 2 === k).some(v => Math.abs(v - at) < 40)
  // The sea off the south coast runs out of the survey.
  expect(all.some(l => near(l, 1, edge.bottom + 50))).toBe(true)
  for (const l of drawn) for (let i = 0; i < l.length; i += 2) {
    expect(l[i] > edge.left && l[i] < edge.right).toBe(true)
    expect(l[i + 1] > edge.top && l[i + 1] < edge.bottom).toBe(true)
  }
  // A line that never meets the edge comes back whole and closed.
  const ring = trace(land((c, r) => Math.hypot(c - 20, r - 20) < 8), n), square = { left: 0, top: 0, right: 40, bottom: 40 }
  const [whole] = strands(ring, (x, z) => within(square, x, z))
  expect(whole.length).toBe(ring[0].length + 2)
  expect([...whole.slice(0, 2)]).toEqual([...whole.slice(-2)])
  // One that crosses it comes back open.
  const [half] = strands(ring, x => x < 20)
  expect(Math.max(...half.filter((_, i) => !(i % 2)))).toBeLessThan(20)
}, 60000)

it('runs the sea on past the edge of the map, and closes a lake within it', () => {
  // Sea down the east side and a lake in the middle.
  const at = (f: (c: number, r: number) => number) => Float32Array.from({ length: n * n }, (_, i) => f(i % n, Math.floor(i / n)))
  const lake = Uint8Array.from(at((c, r) => +(Math.hypot(c - 15, r - 20) < 6)))
  const lines = coast({ cols: n, rows: n, height: at(c => c > 30 ? -50 : 60), lake }, { west: 0, north: 0, cell: 200 })
  expect(lines).toHaveLength(2)
  const reach = lines.map(l => Math.max(...l.filter((_, i) => !(i % 2)))).sort((a, b) => a - b)
  expect(reach[0]).toBeLessThan(5000)
  expect(reach[1]).toBeGreaterThan(100000)
})
