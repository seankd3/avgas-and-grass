import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude } from '../land'
import { signedInland } from '../worldsim'
import { createFlocks, settleFlock } from './flocks'

const all: ReturnType<typeof settleFlock> = []
for (let i = -30; i < 30; i++) for (let j = -20; j < 20; j++) all.push(...settleFlock(i, j, { altitude }))

it('puts each kind of bird where it lives', () => {
  for (const kind of ['gull', 'duck', 'goose', 'swan', 'crane'] as const) expect(all.some((f) => f.kind === kind), kind).toBe(true)
  for (const f of all) {
    if (f.passing) continue
    for (const { home } of f.birds) {
      if (f.kind === 'duck' || f.kind === 'swan') expect(signedInland(home.x, home.z)).toBeGreaterThan(0.2)
      else {
        expect(home.y).toBeCloseTo(altitude(home.x, home.z))
        expect(signedInland(home.x, home.z)).toBeLessThan(0.02)
      }
    }
  }
})

function stage(find: (f: (typeof all)[number]) => boolean, fps = 30) {
  const at = all.find(find)!, flocks = createFlocks({ altitude }), player = new T.Vector3(at.homeX + 60, altitude(at.homeX, at.homeZ) + 2, at.homeZ), plane = new T.Vector3(0, 1e5, 0)
  let time = 0
  const run = (seconds: number, noise = 0) => {
    for (let k = 0; k < seconds * fps; k++) flocks.update(1 / fps, (time += 1 / fps), player, true, plane, noise)
  }
  run(2)
  const flock = [...flocks.cells.values()].flat().find((f) => f.kind === at.kind && f.homeX === at.homeX && f.passing === at.passing)!
  return { flock, flocks, player, plane, run }
}

it('geese get up when an airplane comes low, form a V and come down again where they were', () => {
  const { flock, plane, run } = stage((f) => f.kind === 'goose' && !f.passing && f.birds.length > 6)
  expect(flock.birds.every((b) => !b.up)).toBe(true)
  plane.set(flock.homeX + 80, flock.birds[0].home.y + 40, flock.homeZ)
  run(4, 100)
  expect(flock.birds.every((b) => b.up)).toBe(true)
  plane.set(0, 1e5, 0)
  run(22)
  const ground = altitude(flock.x, flock.z), sin = Math.sin(flock.course), cos = Math.cos(flock.course)
  const places = flock.birds.map((b) => ({ ahead: (b.p.x - flock.x) * sin + (b.p.z - flock.z) * cos, side: (b.p.x - flock.x) * cos - (b.p.z - flock.z) * sin, high: b.p.y - ground }))
  for (const { high } of places) expect(high).toBeGreaterThan(8)
  // Both arms are flown, each bird behind the one before.
  expect(Math.max(...places.map((p) => p.side))).toBeGreaterThan(3)
  expect(Math.min(...places.map((p) => p.side))).toBeLessThan(-3)
  for (let k = 3; k < places.length; k++) expect(places[k].ahead).toBeLessThan(places[k - 2].ahead + 1)
  run(150)
  expect(flock.state).toBe('down')
  for (const b of flock.birds) expect(b.p.distanceTo(b.home)).toBeLessThan(0.01)
})

it('a passing skein keeps to the air and out of the way of an airplane', () => {
  const { flock, plane, run } = stage((f) => f.passing)
  let least = Infinity, moved = 0
  const from = flock.birds[0].p.clone()
  run(20)
  moved = flock.birds[0].p.distanceTo(from)
  expect(moved).toBeGreaterThan(200)
  for (let k = 0; k < 40; k++) {
    plane.set(flock.x + Math.sin(flock.course) * (100 - k * 5), flock.y, flock.z + Math.cos(flock.course) * (100 - k * 5))
    run(0.1, 100)
    for (const b of flock.birds) least = Math.min(least, b.p.distanceTo(plane))
  }
  expect(least).toBeGreaterThan(2.4)
  expect(flock.birds.every((b) => b.up && b.p.y > altitude(b.p.x, b.p.z) + 30)).toBe(true)
})

it('keeps a passing skein in the air until its birds are out of sight, however far it is from home', () => {
  const { flock, flocks, player, run } = stage((f) => f.passing), at = () => player.set(flock.x + 900, player.y, flock.z)
  const cells = () => [...flocks.cells.values()].flat()
  // In the end well over three cells from where it began, and still close to the pilot.
  for (let k = 0; k < 6; k++) {
    flock.x += 500
    for (const b of flock.birds) b.p.x += 500
    at()
    run(0.5)
    expect(cells()).toContain(flock)
  }
  player.x += 6000
  run(0.5)
  expect(cells()).not.toContain(flock)
})
