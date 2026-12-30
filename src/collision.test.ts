import * as T from 'three'
import { expect, it } from 'vitest'
import { Against, collisions, standing } from './collision'
import { solid } from './places/solid'
import type { Obstacles } from './world'
import { walkMap } from './wildlife/paths'

const at = (x: number, z: number, y = 0) => new T.Vector3(x, y, z)
const board = (x: number, z: number, w: number, d: number, y = 1.2, h = 2.4, turn = 0) => ({
  half: [w / 2, h / 2, d / 2] as const,
  position: at(x, z, y),
  quaternion: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), turn),
})

it('meets a built shelter wall by wall, leaving its doorway and floor open', () => {
  const s = standing()
  // Three walls, a floor and a roof, 4 m square, open toward -z.
  s.setParts([board(-2, 0, 0.1, 4), board(2, 0, 0.1, 4), board(0, 2, 4, 0.1), board(0, 0, 4, 4, 0.02, 0.04), board(0, 0, 4, 4, 2.45, 0.1)])
  expect(s.clear(at(0, 0))).toBe(true)
  expect(s.clear(at(0, -2))).toBe(true)
  expect(s.clear(at(-1.8, 0))).toBe(false)
  expect(s.open(at(0, 4, 1), at(0, 1, 1))).toBe(0)
  expect(s.open(at(0, -4, 1), at(0, 1, 1))).toBe(1)
  s.setParts([])
  expect(s.open(at(0, 4, 1), at(0, 1, 1))).toBe(1)
})

it('blocks lines through buildings and turned boards, and thins them through trees', () => {
  const obstacles: Obstacles = [{ x: 40, z: 0, y: 0, w: 6, d: 0.2, h: 3 }]
  obstacles.nearby = (p, test) => Math.abs(p.x) < 9 && Math.abs(p.z) < 9 && test({ x: 0, z: 0, y: 0, w: 0.4, d: 0.4, h: 12 })
  const s = standing(obstacles)
  expect(s.open(at(40, -30, 1), at(40, 30, 1))).toBe(0)
  expect(s.open(at(40, -30, 4), at(40, 30, 4))).toBe(1)
  expect(s.open(at(0, -30, 1), at(0, 30, 1))).toBeCloseTo(0.6)
  expect(s.open(at(0, -1, 1), at(0, 1, 1), true)).toBe(0)
  expect(s.clear(at(0.5, 0))).toBe(false)
  s.setParts([board(80, 0, 4, 0.1, 1.2, 2.4, Math.PI / 4)])
  // Through where the board would be if it had not been turned.
  expect(s.open(at(81.2, 0.5, 1), at(81.2, -0.5, 1))).toBe(1)
  expect(s.open(at(81, 1, 1), at(79, -1, 1))).toBe(0)
  expect(s.open(at(80, 1, 1), at(80, -1, 1))).toBe(0)
})

it('walks round a building without cutting corners, climbing cliffs or wading deep', () => {
  const height = (x: number, z: number) => (x < -8 ? 6 : 0)
  const house = standing([{ x: 0, z: 0, y: 0, w: 8, d: 0.2, h: 3 }])
  const ways = walkMap({ height, depth: x => (x > 9 ? 1 : 0), clear: house.clear, open: house.open })
  const next = { x: 0, z: 0 }, p = at(0, 3), pilot = at(0.4, -0.5)
  let walked = 0
  for (let i = 0; i < 3000 && p.distanceTo(pilot) > 1; i++) {
    ways.update(1 / 60, pilot)
    const to = ways.toward(p.x, p.y, p.z, next) ? next : pilot
    const d = Math.hypot(to.x - p.x, to.z - p.z)
    // Still working it out: straight at the wall is all there is, so wait.
    const step = Math.min(d, 0.05)
    const was = p.clone()
    p.x += ((to.x - p.x) / d) * step
    p.z += ((to.z - p.z) / d) * step
    if (!house.clear(p, 0.4)) p.copy(was)
    else walked += step
    expect(p.x).toBeGreaterThan(-8)
    expect(p.x).toBeLessThan(9)
  }
  expect(p.distanceTo(pilot)).toBeLessThanOrEqual(1)
  expect(walked).toBeLessThan(16)
})

it('gives up on a pilot shut in on every side', () => {
  const room = standing([-2, 2].flatMap(k => [{ x: k, z: 0, y: 0, w: 0.2, d: 4.2, h: 3 }, { x: 0, z: k, y: 0, w: 4.2, d: 0.2, h: 3 }]))
  const ways = walkMap({ height: () => 0, clear: room.clear, open: room.open })
  const next = { x: 0, z: 0 }
  for (const pilot of [at(0, 0), at(1.6, 1.6)]) for (let i = 0; i < 200; i++) {
    ways.update(1 / 60, pilot)
    expect(ways.toward(0, 0, 8, next)).toBe(false)
  }
})

it('meets an angled building at its walls, not at the corners of its bounds', () => {
  // 20 m long and 4 m wide, turned 45 degrees: its bounds are 17 m square.
  const s = standing([solid(0, 0, 0, 20, 3, 4, Math.PI / 4)])
  expect(s.clear(at(0, 0))).toBe(false)
  expect(s.clear(at(5, 5))).toBe(false)
  // Open ground inside the bounds, on both sides of the house.
  expect(s.clear(at(6, -6))).toBe(true)
  expect(s.clear(at(-6, 6))).toBe(true)
  expect(s.open(at(8, -1, 1), at(1, -8, 1))).toBe(1)
  // Straight through the long walls, and through the gable ends.
  expect(s.open(at(6, -6, 1), at(-6, 6, 1))).toBe(0)
  expect(s.open(at(9, 9, 1), at(-9, -9, 1))).toBe(0)
})

it('stops the airplane at a wall, and lets it drive out of one it was put down in', async () => {
  const c = await collisions([{ x: 0, y: 0, z: 0, w: 1, d: 1, h: 6 }]), level = new T.Quaternion()
  // Half a metre a step toward or away from the wall, put back whenever it is stopped.
  const drive = (from: number, by: number) => {
    const against = new Against(), touches = (z: number) => !!c.struck(new T.Vector3(0, 1.5, z), level)
    let z = from
    for (let i = 0; i < 40; i++) {
      const was = z
      z += by
      if (against.stops(touches(z))) { z = was; against.settle(true, () => touches(z)) }
    }
    return z
  }
  expect(drive(10, -0.5)).toBeGreaterThan(2)
  expect(drive(10, -0.5)).toBeLessThan(4)
  expect(drive(0, 0.5)).toBeGreaterThan(15)
})
