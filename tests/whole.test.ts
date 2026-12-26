// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { afterAll, expect, it } from 'vitest'
import { approach, detail, localPoint, outposts, runway, stripDistance, strips, stripsBy, surveyAltitude, worldBounds } from '../src/land'
import { neutral, Plane } from '../src/flight'
import { squaresAbout } from '../src/roam'
import survey from '../src/survey.json'
import { trails } from '../src/wildlife/trails'
import { unfit } from '../tools/wildlife/trails.ts'
import { farHeight, inland, moveRegion, region, squareSize, signedInland, surveyWidth, towns, wayGap } from '../src/worldsim'

const read = async (name: string) => new Uint8Array(gunzipSync(await readFile(`public/worldsim/${name}.bin`)))
const visit = (at: { x: number; z: number }) => moveRegion(read, ...squaresAbout(at.x, at.z))
const slow = 900000
afterAll(() => moveRegion(read, 0, 0), slow)

it('covers the whole map with squares', () => {
  const have = new Set(survey.tiles)
  for (let x = worldBounds.minX; x < worldBounds.maxX; x += 1300)
    for (let z = worldBounds.minZ; z < worldBounds.maxZ; z += 1300)
      if (farHeight(x, z) > 40 && !have.has(`${Math.floor((z + 22000) / 8800)}_${Math.floor((x + 22000) / 8800)}`)) throw Error(`No land at ${x}, ${z}`)
})

it('gives settlements beyond home a level field with a dry road to it', async () => {
  expect(towns.length).toBeGreaterThan(35)
  expect(outposts.length).toBeGreaterThan(20)
  for (const s of outposts) {
    await visit(s)
    expect(detail(s.x, s.z), s.name).toBeGreaterThan(15000)
    expect(stripsBy(s.x, s.z), s.name).toContain(s)
    expect(runway(s.x, s.z), s.name).toBe(s)
    expect(approach(s.x, s.z), s.name).toBe(true)
    for (let k = -10; k <= 10; k++) for (const across of [-s.width / 2, 0, s.width / 2]) {
      const p = localPoint(s, across, s.length * k / 20)
      expect(surveyAltitude(p.x, p.z), s.name).toBeCloseTo(s.y, 4)
      expect(inland(p.x, p.z), s.name).toBe(0)
    }
    for (const end of s.oneWay ? [1] : [-1, 1]) for (let d = 0; d < 1400; d += 20) {
      const { x, z } = localPoint(s, 0, end * (s.length / 2 + d))
      if (surveyAltitude(x, z) > s.y + 4 + 0.075 * d) throw Error(`${s.name} is blocked ${d} m out`)
    }
    const road = survey.roads.find(r => stripDistance(s, r[0], r[1]) < 40)!
    expect(road, s.name).toBeDefined()
    const middle = Math.floor(road.length / 4) * 2
    expect(wayGap(road[middle], road[middle + 1]), s.name).toBeLessThan(0)
  }
}, slow)

it('lets a Cub touch down and stop on every one of them', async () => {
  for (const s of outposts) {
    await visit(s)
    const p = new Plane(), start = localPoint(s, 0, s.length / 2 - 40)
    p.place(start.x, start.z, s.heading)
    Object.assign(p, { y: p.y + 0.18, vy: -0.8, ground: false, vx: s.sin * 14, vz: -s.cos * 14 })
    for (let i = 0; i < 5000 && p.groundSpeed > 0.1; i++) p.tick({ ...neutral, pitch: 1, brake: true, engine: 0, rpm: 0 })
    expect(p.crash, s.name).toBe('')
    expect(p.groundSpeed, s.name).toBeLessThanOrEqual(0.1)
    expect(stripDistance(s, p.x, p.z), s.name).toBeLessThan(0)
  }
}, slow)

it('stands every house on dry, solid ground', async () => {
  for (const t of towns) {
    await visit(t)
    for (const s of t.streets) for (const l of s.lots) for (const p of l.outline) {
      if (inland(p.x, p.z) > 0) throw Error(`${t.name} floods at ${p.x}, ${p.z}`)
      if (surveyAltitude(p.x, p.z) < 0.5) throw Error(`${t.name} is in the sea at ${p.x}, ${p.z}`)
      if (approach(p.x, p.z)) throw Error(`${t.name} stands in an approach at ${p.x}, ${p.z}`)
    }
    for (const s of t.streets) for (const [x, , z, , tall] of s.solids) if (tall > 0.5 && wayGap(x, z) < 0.3) throw Error(`${t.name} has a wall on the road at ${x}, ${z}`)
  }
}, slow)

it('has game trails that fit the ground all over the map', async () => {
  const lines = Array.from({ length: trails!.count }, (_, k) => trails!.line(k)), key = (n: number) => Math.round(n / squareSize)
  const by = new Map<string, typeof lines>()
  for (const line of lines) {
    const id = `${key(line.z[0])},${key(line.x[0])}`
    by.set(id, [...by.get(id) ?? [], line])
  }
  // Every seventh square that has any.
  const places = [...by.values()].filter((_, k) => k % 7 === 0)
  expect(by.size).toBeGreaterThan(300)
  let points = 0
  for (const here of places) {
    await visit({ x: here[0].x[0], z: here[0].z[0] })
    for (const line of here) {
      points += line.x.length
      const bad = unfit(line)
      if (bad.length) throw Error(`Run node tools/wildlife/trails.mjs again: a trail does not fit at ${line.x[bad[0]]}, ${line.z[bad[0]]}`)
    }
  }
  expect(points).toBeGreaterThan(100000)
}, slow)

it('never lets the ground jump where one square meets the next', async () => {
  for (const at of [{ x: -3000, z: -205000 }, { x: -45000, z: -95000 }, { x: -130000, z: 24000 }]) {
    await visit(at)
    const { head, left, top } = region!, n = surveyWidth
    let worst = 0
    for (let c = 880; c < n - 1; c += 880) for (let r = 2; r < n - 2; r++) {
      const h = (k: number) => head[r * n + c + k]
      // A seam would show as a step far larger than its neighbours.
      const step = Math.abs(h(0) - h(-1)) + Math.abs(h(1) - h(0)), around = Math.abs(h(-1) - h(-2)) + Math.abs(h(2) - h(1))
      if (!signedInland(left + c * 10, top + r * 10) && step > 400 + 6 * around) worst = Math.max(worst, step)
    }
    expect(worst).toBe(0)
  }
  expect(strips[0].name).toBe('Spruce Creek')
}, slow)
