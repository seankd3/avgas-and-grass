import { expect, it } from 'vitest'
import * as T from 'three'
import { walkMap } from '../wildlife/paths'
import { Companion, type Frame, type Ground } from './behavior'

function walk(overrides: Partial<Ground> = {}) {
  const dog = new Companion()
  const ground: Ground = {
    height: () => 8, depth: () => 0, clear: () => true, shelter: () => undefined, ...overrides,
  }
  const frame: Frame = {
    player: { x: 0, z: 0 }, exit: { x: 1, z: 0 }, walking: true,
    weather: { temp: 10, rain: 0, snow: 0 },
  }
  const advance = (frames = 1) => {
    for (let i = 0; i < frames; i++) dog.step(1 / 30, frame, ground)
  }
  expect(dog.mode).toBe('aboard')
  advance()
  expect(dog.mode).toBe('following')
  return { dog, frame, ground, advance }
}

it('explores, points at a nearby animal and calls once, then returns to the plane', () => {
  const { dog, frame, advance } = walk()
  advance(135)
  expect(dog.mode).toBe('exploring')
  frame.danger = { x: dog.x + 56, z: dog.z }
  advance()
  expect(dog.mode).toBe('exploring')
  frame.danger = { x: dog.x - 40, z: dog.z + 30 }
  advance()
  expect(dog.mode).toBe('alert')
  expect(dog.speed).toBe(0)
  expect(dog.bark).toBe(true)
  // It swings round to face it instead of finding itself turned.
  let last = dog.yaw
  for (let i = 0; i < 45; i++) {
    advance()
    expect(Math.abs(dog.yaw - last)).toBeLessThan(0.25)
    last = dog.yaw
  }
  expect(Math.cos(dog.yaw - Math.atan2(frame.danger.x - dog.x, frame.danger.z - dog.z))).toBeGreaterThan(0.99)
  expect(dog.bark).toBe(false)
  frame.walking = false
  advance()
  expect(dog.mode).toBe('aboard')
  frame.walking = true
  frame.danger = undefined
  advance()
  expect(dog.mode).toBe('following')
})

it('noses round a few places while the pilot stands about, then sits and in the end lies down', () => {
  const { dog, frame, advance } = walk(), seen = new Set<string>()
  let still = 0, wandered = 0
  for (let i = 0; i < 30 * 22; i++) {
    advance()
    if (dog.mode !== 'exploring') continue
    seen.add(dog.pastime)
    if (dog.speed) wandered++
    else still++
    expect(dog.speed).toBeLessThan(1.2)
  }
  expect([...seen].sort()).toEqual(['look', 'sniff', 'wander'])
  expect(wandered).toBeGreaterThan(30)
  expect(still).toBeGreaterThan(wandered)
  advance(30 * 12)
  expect(dog.pastime).toBe('sit')
  advance(30 * 26)
  expect(dog.pastime).toBe('lie')
  expect(dog.speed).toBe(0)
  frame.player = { x: 4, z: 0 }
  advance()
  expect(dog.mode).toBe('following')
})

it('sits on command, stays when left behind, and runs back to a whistle', () => {
  const { dog, frame, advance } = walk()
  dog.whistle(frame.player)
  frame.player.x = 15
  advance(200)
  expect(dog.mode).toBe('resting')
  expect(dog.x).toBe(1)
  dog.whistle(frame.player)
  advance()
  expect(dog.speed).toBeGreaterThan(5)
  advance(140)
  expect(dog.mode).toBe('following')
  expect(frame.player.x - dog.x).toBeCloseTo(0.95, 1)
  dog.whistle(frame.player)
  expect(dog.stay).toBe(true)
  dog.whistle(frame.player)
  expect(dog.stay).toBe(false)
})

it.each(['water', 'rain'])('shakes once after leaving %s, then dries', source => {
  const { dog, frame, advance, ground } = walk()
  if (source === 'rain') frame.weather.rain = 1
  else ground.depth = () => 0.13
  advance(90)
  expect(dog.wetness).toBeGreaterThan(0.55)
  expect(dog.mode).not.toBe('shaking')
  ground.depth = () => 0
  frame.weather.rain = 0
  advance()
  expect(dog.mode).toBe('shaking')
  advance(50)
  expect(dog.mode).not.toBe('shaking')
  expect(dog.wetness).toBeLessThan(0.36)
})

it.each([{ temp: -6, rain: 0 }, { temp: 9, rain: 0.75 }])('settles by a sheltered wall in $temp C', weather => {
  const bed = { x: -4, z: 2 }
  const { dog, frame, advance } = walk({ shelter: () => bed })
  Object.assign(frame.weather, weather)
  advance(510)
  expect(dog.mode).toBe('resting')
  expect(Math.hypot(dog.x - bed.x, dog.z - bed.z)).toBeLessThan(0.26)
  frame.player.x = 9
  advance()
  expect(dog.mode).toBe('following')
})

it('grounds every step on the slope, going around a trunk and refusing deep water', () => {
  const height = (x: number, z: number) => 5 + 0.3 * x + 0.15 * z
  const clear = (x: number, z: number) => Math.hypot(x - 3, z) > 0.85
  const { dog, frame, advance } = walk({ height, clear, depth: x => x > 7 ? 0.7 : 0 })
  frame.player.x = 14
  for (let i = 0; i < 110; i++) {
    advance()
    expect(dog.y).toBe(height(dog.x, dog.z))
    expect(clear(dog.x, dog.z)).toBe(true)
    expect(dog.x).toBeLessThanOrEqual(7)
  }
  expect(dog.x).toBeGreaterThan(6)
})

// A wall 6 m wide with two 4 m sides, closed toward the player: the dog must turn its back on them.
it('finds its way out of a U-shaped wall to a player on the other side', () => {
  const wall = (x: number, z: number, room: number) =>
    (Math.abs(z) < 0.1 + room && Math.abs(x) < 3.1 + room) || (Math.abs(Math.abs(x) - 3) < 0.1 + room && z < room && z > -4 - room)
  const ways = walkMap({ height: () => 8, clear: (p, room) => !wall(p.x, p.z, room) })
  const clear = (x: number, z: number) => !wall(x, z, 0.55)
  const { dog, frame, advance } = walk({ clear, toward: ways.toward })
  dog.x = 0
  dog.z = -1.5
  const feet = new T.Vector3(0, 8, 0)
  let seconds = 0
  for (; seconds < 60 && Math.hypot(dog.x - frame.player.x, dog.z - frame.player.z) > 2; seconds += 1 / 30) {
    frame.player = { x: 0.3 * Math.sin(seconds), z: 8 }
    ways.update(1 / 30, feet.set(frame.player.x, 8, 8))
    advance()
    expect(clear(dog.x, dog.z)).toBe(true)
  }
  expect(seconds).toBeLessThan(15)
})

it('goes round a shrub on its way, and through a thicket that has no way round', () => {
  const walk = (thicket: (x: number, z: number) => boolean) => {
    const dog = new Companion(), ground = { height: () => 5, depth: () => 0, clear: () => true, shelter: () => undefined, thicket }
    dog.mode = 'following'
    dog.y = 5
    const frame = { player: { x: 0, y: 6, z: 10 }, exit: { x: 0, y: 5, z: 0 }, walking: true, weather: { temp: 12, rain: 0, snow: 0 } }
    let inside = 0
    for (let i = 0; i < 60 * 8; i++) {
      dog.step(1 / 60, frame, ground)
      if (thicket(dog.x, dog.z)) inside++
    }
    return { inside, left: Math.hypot(dog.x, 10 - dog.z) }
  }
  const one = walk((x, z) => Math.hypot(x - 0.05, z - 4) < 0.6)
  expect(one.inside).toBe(0)
  expect(one.left).toBeLessThan(3)
  const hedge = walk((_, z) => Math.abs(z - 4) < 0.5)
  expect(hedge.inside).toBeGreaterThan(0)
  expect(hedge.left).toBeLessThan(3)
})
