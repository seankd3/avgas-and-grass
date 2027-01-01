import { describe, expect, it } from 'vitest'
import { bake, berth, hand, people, unfit, wade, type Done, type Job } from '../../tools/wildlife/trails.ts'
import { altitude, bank, ice, stripDistance, strips } from '../land'
import { inland } from '../worldsim'
import { plant } from '../env/plant'
import { pack, trailGap, trails, Trails, tread, type Near } from './trails'

const all = trails!
const every = (t: Trails) => Array.from({ length: t.count }, (_, k) => t.line(k))
// The land that tests stand on is home's. tests/whole.test.ts looks at trails elsewhere.
const home = every(all).filter(({ x, z }) => [...x, ...z].every((n) => Math.abs(n) < 21600))
const again = 'Run node tools/wildlife/trails.mjs again: the land has changed under the trails'

describe('the trails the game ships', () => {
  it('fit the land as it is now: nowhere steep, under deep water, on ice or in the sea', () => {
    expect(home.length).toBeGreaterThan(300)
    let bad = 0, points = 0
    for (const line of home) {
      bad += unfit(line).length
      points += line.x.length
      for (let k = 0; k < line.x.length; k += 4) if (bank(line.x[k], line.z[k]) < 2 || ice(line.x[k], line.z[k]) > 0.3) bad++
    }
    expect(points).toBeGreaterThan(50000)
    expect(bad, again).toBe(0)
  })
  it('keep away from towns, strips and cabins', () => {
    const fear = people()
    let near = 0
    for (const { x, z } of home)
      for (let k = 0; k < x.length; k += 4) {
        // The line sways a few metres off the nodes it was routed over.
        if (fear(x[k], z[k]) === Infinity && fear(x[k] + 15, z[k]) === Infinity && fear(x[k] - 15, z[k]) === Infinity) near++
        if (strips.some((s) => stripDistance(s, x[k], z[k]) < berth.strip - 10)) near++
      }
    expect(near, again).toBe(0)
  })
  it('cross water where it is shallow, now and then', () => {
    let fords = 0, deepest = 0
    for (const { x, z } of home)
      for (let k = 1; k < x.length; k++) {
        deepest = Math.max(deepest, inland(x[k], z[k]))
        if (inland(x[k], z[k]) > 0.1 && inland(x[k - 1], z[k - 1]) <= 0.1) fords++
      }
    expect(fords).toBeGreaterThan(50)
    expect(deepest).toBeLessThanOrEqual(wade)
  })
  it('leave no trunk in the way', () => {
    let trees = 0
    for (const { x, z } of home.slice(0, 60)) {
      const k = x.length >> 1
      for (const t of plant(Math.floor(x[k] / 192), Math.floor(z[k] / 192))) {
        trees++
        // Room for a body between the trunk and the middle of the tread.
        if (trailGap(t.x, t.z) < t.w / 2 + 0.55) throw Error(`A tree stands on the trail at ${t.x}, ${t.z}`)
      }
    }
    expect(trees).toBeGreaterThan(500)
  })
})

it('gives the same bytes from the same land', async () => {
  const west = -4000, north = -4000, box = { west, north, east: west + 4400, south: north + 4400 }
  const own = hand(box, async () => {})
  // Threads finish in any order. The second time the last job is done first.
  const inTurn = (order: (n: number) => number) => async (jobs: Job[]) => {
    const done: Done[] = []
    for (let n = 0; n < jobs.length; n++) done[order(n) < 0 ? jobs.length + order(n) : n] = await own(jobs[order(n) < 0 ? jobs.length + order(n) : n])
    return done
  }
  const one = await bake(box, inTurn(n => n)), two = await bake(box, inTurn(n => -1 - n))
  expect(one.length).toBeGreaterThan(1000)
  expect(two).toEqual(one)
}, 180000)

describe('reading trails', () => {
  const route = (points: number[][], use = 0.5) => ({ use, points: points.map(([x, z]) => ({ x: x * 4, z: z * 4 })) })
  const cross = new Trails(pack([
    route([[-60, 0], [-30, 0], [0, 0]]), route([[0, 0], [30, 2], [60, 0]]), route([[0, 0], [0, 25], [4, 50]]),
  ])), lines = every(cross)
  it('stores lines to a quarter metre and joins them at their forks', () => {
    expect(lines).toHaveLength(3)
    expect(cross.meeting(0, true).map((m) => m.line).sort()).toEqual([1, 2])
    expect(cross.meeting(0, false)).toEqual([])
    for (const { at, x, z } of lines) {
      expect(at.at(-1)).toBeGreaterThan(48)
      for (let k = 1; k < x.length; k++) expect(Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1])).toBeLessThan(5)
    }
  })
  it('measures from the edge of the tread and finds the nearest line', () => {
    const { x, z, use } = lines[1], k = x.length >> 1
    expect(cross.gap(x[k], z[k])).toBeCloseTo(-tread(use), 3)
    expect(cross.gap(x[k], z[k] - 3)).toBeCloseTo(3 - tread(use), 0)
    expect(cross.gap(x[k], z[k] - 40)).toBe(Infinity)
    const out: Near = { line: -1, at: 0, distance: 0 }
    expect(cross.near(x[k], z[k] - 20, 60, out)).toBe(true)
    expect(out.line).toBe(1)
    expect(out.distance).toBeGreaterThan(18)
    expect(out.distance).toBeLessThan(21)
    expect(cross.near(x[k], z[k] - 90, 60, out)).toBe(false)
  })
  it('lists each piece in a square once', () => {
    const seen = new Set<string>()
    cross.within(-100, -100, 100, 100, (line, k) => {
      const id = `${lines.indexOf(line)}:${k}`
      expect(seen.has(id)).toBe(false)
      seen.add(id)
    })
    expect(seen.size).toBe(lines.reduce((n, l) => n + l.x.length - 1, 0))
  })
  it('shows an unfit line for what it is', () => {
    const s = strips[0]
    expect(altitude(s.x, s.z)).toBeGreaterThan(0)
    expect(unfit({ x: Float32Array.of(0, 3, 6), z: Float32Array.of(21000, 21000, 21000) }).length).toBeGreaterThan(0)
  })
})
