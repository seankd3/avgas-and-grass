import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { standing } from '../collision'
import type { Obstacles } from '../world'
import { Behavior, type Species, stature } from './behavior'
import { populate, type Animal } from './habitat'
import { elbow, gathering } from './herd'
import { blow } from './impact'
import { createWildlife } from './index'
import { carcassDays, readKills, vacantDays, type Kill } from './kills'
import { walkMap } from './paths'
import { footfall, perceive } from './senses'
import { strike } from './wounds'

const plane = { x: 0, y: 1e4, z: 0, throttle: 0 }
const flat = (y: number) => ({ altitude: () => y })
type Wildlife = ReturnType<typeof createWildlife>

/** A camera standing next to the first animal of a species on flat ground, and that animal. */
function find(species: Species, hour = 18) {
  const land = species === 'bear' ? { altitude: (x: number) => 100 + Math.sin(x / 10) * 7, surface: () => 100 } : flat(388)
  for (let i = 5; i < 200; i++) {
    const band = populate(i, 0, hour, land, () => true)
    if (band[0]?.brain.species === species) return { land, band, at: band[0].p.clone(), i }
  }
  throw new Error('No ' + species)
}
function stage(species: Species, options: Partial<Parameters<typeof createWildlife>[1]> = {}) {
  const { land, at, i } = find(species)
  const wildlife = createWildlife(new T.Scene(), { ...land, ...options })
  const camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
  camera.position.copy(at).add(new T.Vector3(0, 1.68, 150))
  wildlife.update(0, camera, plane, true, 18)
  return { wildlife, camera, i, at, animal: nearest(wildlife, at)! }
}
function nearest(wildlife: Wildlife, at: T.Vector3, range = 3) {
  let found: Animal | undefined
  wildlife.target.sight(at, range, (key) => {
    const a = key as Animal
    if (!found || a.p.distanceTo(at) < found.p.distanceTo(at)) found = a
  })
  return found
}

describe('walls', () => {
  // Without the reach test this did 210 damage in 8 s.
  it.each(['a wall of the land', 'a built shelter'])('keep a charging bear off through %s', (kind) => {
    const walls = [[0, 1, 4, 0.2], [0, -0.6, 4, 0.2], [1.9, 0, 0.2, 2], [-1.9, 0, 0.2, 2]]
    const obstacles: Obstacles = []
    const solids = standing(obstacles)
    const { wildlife, camera, animal } = stage('bear', kind === 'a built shelter' ? { solids } : { obstacles })
    const x = animal.p.x, z = animal.p.z + 12
    if (kind === 'a built shelter')
      solids.setParts(walls.map(([dx, dz, w, d]) => ({
        half: [w / 2, 1.2, d / 2] as const, position: new T.Vector3(x + dx, 101.2, z + dz), quaternion: new T.Quaternion(),
      })))
    else obstacles.nearby = (_, test) => walls.some(([dx, dz, w, d]) => test({ x: x + dx, z: z + dz, w, d, y: 100, h: 2.4 }))
    camera.position.set(x, 101.68, z)
    let damage = 0, closest = Infinity
    for (let i = 0; i < 60 * 8; i++) {
      if (!animal.brain.alert) {
        animal.brain.action = 'charge'
        animal.brain.age = 0
      }
      wildlife.update(1 / 60, camera, plane, true, 18)
      damage += wildlife.threat
      closest = Math.min(closest, Math.hypot(animal.p.x - x, animal.p.z - z))
    }
    expect(closest).toBeLessThan(1.65)
    expect(damage).toBe(0)
    wildlife.dispose()
  })
})

it('takes a charging bear round a house by the walking map, and not without it', () => {
  const charge = (mapped: boolean) => {
    const { at } = find('bear'), obstacles: Obstacles = [{ x: at.x, z: at.z + 8, y: 100, w: 14, d: 4, h: 3 }]
    const solids = standing(obstacles), ways = walkMap({ height: () => 100, clear: solids.clear, open: solids.open })
    const { wildlife, camera, animal } = stage('bear', { solids, ways: mapped ? ways : undefined })
    camera.position.set(at.x, 101.68, at.z + 13)
    const feet = camera.position.clone().setY(100)
    animal.brain.action = 'charge'
    animal.brain.age = 0
    animal.brain.alertness = 1
    let damage = 0
    for (let i = 0; i < 60 * 5; i++) {
      ways.update(1 / 60, feet)
      // It has the pilot's scent over the roof.
      wildlife.update(1 / 60, camera, plane, true, 18, { wind: { x: 0, z: -8 } })
      damage += wildlife.threat
    }
    wildlife.dispose()
    return damage
  }
  expect(charge(true)).toBeGreaterThan(0)
  expect(charge(false)).toBe(0)
})

describe('kills', () => {
  it('stay dead where they fell after the pilot leaves and comes back, until the ground is taken over', () => {
    const kills: Kill[] = []
    const { wildlife, camera, animal, at } = stage('caribou', { kills: () => kills })
    const home = camera.position.clone()
    animal.brain.shot(0)
    for (let i = 0; i < 60; i++) wildlife.update(1 / 60, camera, plane, true, 18, { day: 3 })
    // Shot on the run, away from where it was first seen.
    const direction = new T.Vector3(0, -1, 0)
    const above = animal.p.clone().add(new T.Vector3(0, 30, 0))
    expect(animal.p.distanceTo(at)).toBeGreaterThan(3)
    for (let i = 0; i < 4 && animal.brain.hp; i++) wildlife.hit(new T.Ray(above, direction), 70, 60)
    expect(animal.brain.hp).toBe(0)
    const fell = animal.p.clone()
    expect(kills).toHaveLength(1)
    const back = (day: number) => {
      camera.position.x += 1500
      wildlife.update(1 / 60, camera, plane, true, 18, { day })
      camera.position.copy(home)
      wildlife.update(1 / 60, camera, plane, true, 18, { day })
      const { i, j, k } = animal.id
      const same: Animal[] = []
      wildlife.target.sight(home, 600, (key) => {
        const a = key as Animal
        if (a.id.i === i && a.id.j === j && a.id.k === k) same.push(a)
      })
      return same
    }
    const [carcass, ...others] = back(4)
    expect(others).toHaveLength(0)
    expect(carcass.brain.hp).toBe(0)
    expect(carcass.p.distanceTo(fell)).toBeLessThan(0.01)
    expect(back(3 + carcassDays + 1)).toHaveLength(0)
    const [heir] = back(3 + vacantDays + 1)
    expect(heir.brain.hp).toBeGreaterThan(0)
    expect(kills).toHaveLength(0)
    wildlife.dispose()
  })
  it('belong to the career that is loaded, and survive a save', () => {
    let kills: Kill[] = []
    const { wildlife, camera, animal, at } = stage('moose', { kills: () => kills })
    animal.brain.shot(1000)
    wildlife.hit(new T.Ray(at.clone().setY(1000), new T.Vector3(0, 1, 0)), 0)
    const first = kills
    first.push({ ...animal.id, species: 'moose', x: at.x, z: at.z, yaw: 0, scale: 1, nerve: 0.5, day: 0 })
    kills = []
    wildlife.update(1 / 60, camera, plane, true, 18)
    expect(nearest(wildlife, at)!.brain.hp).toBeGreaterThan(0)
    kills = readKills(JSON.parse(JSON.stringify([...first, { i: 1 }, null, { ...first[0], species: 'yeti' }])))
    expect(kills).toEqual(first)
    wildlife.update(1 / 60, camera, plane, true, 18)
    expect(nearest(wildlife, at)!.brain.hp).toBe(0)
    expect(readKills('nonsense')).toEqual([])
    wildlife.dispose()
  })
})

describe('senses', () => {
  const wind = { x: 0, z: 6 }
  /** Walk in on a feeding animal from 100 m and return how close the pilot gets before it reacts. */
  function approach(species: Species, pace: number, sense: object, fps = 60) {
    const b = new Behavior(species, 0.3), seen = new Set<string>()
    let d = 100
    for (; d > 1; d -= pace / fps) {
      b.step(1 / fps, d, false, { noise: footfall(pace), approach: pace, ...sense })
      seen.add(b.action)
      if (b.alert || b.action === 'flee') break
    }
    return { d, seen }
  }
  const creep = { low: true, light: 0.5, wind, offset: { x: 0, z: -1 } }
  const rush = { wind, offset: { x: 0, z: 1 } }
  it.each(['bear', 'moose', 'caribou', 'sheep', 'fox'] as const)('let a crouched pilot with the wind right close on a %s', (s) => {
    const near = approach(s, 1.2, creep), far = approach(s, 6.6, rush)
    expect(near.d).toBeLessThan(far.d * 0.6)
    // The head comes up before anything else happens.
    expect(near.seen.has('listen')).toBe(true)
    expect(far.seen.has('listen')).toBe(true)
  })
  it('need light, a clear line and the right side of the animal to see', () => {
    const see = (sense: object) => perceive('bear', 20, sense)
    expect(see({ view: 0 })).toBeLessThan(0.05)
    expect(see({ light: 0.35 })).toBeLessThan(see({}) / 2)
    expect(see({ facing: -1 })).toBeLessThan(0.05)
    expect(perceive('caribou', 20, { facing: -0.5 })).toBeCloseTo(perceive('caribou', 20))
    // Scent and sound come through what hides the pilot.
    expect(perceive('bear', 20, { view: 0, ...rush })).toBeGreaterThan(0.6)
    expect(perceive('bear', 10, { view: 0, noise: 1 })).toBeGreaterThan(0.6)
  })
  it('build and fade alike at 30, 60 and 144 frames a second', () => {
    const at = [30, 60, 144].map((fps) => approach('moose', 2, {}, fps).d)
    expect(Math.max(...at) - Math.min(...at)).toBeLessThan(0.35)
    const level = [30, 60, 144].map((fps) => {
      const b = new Behavior('caribou', 0.5)
      for (let i = 0; i < fps; i++) b.step(1 / fps, 70, false)
      for (let i = 0; i < fps * 3; i++) b.step(1 / fps, Infinity, false)
      return b.alertness
    })
    expect(level[0]).toBeCloseTo(level[2], 6)
    expect(level[0]).toBeGreaterThan(0.03)
  })
  it('send a bear that loses the pilot to where it last had them, and then on its way', () => {
    const solids = standing()
    const { wildlife, camera, animal, at } = stage('bear', { solids })
    camera.position.copy(at).add(new T.Vector3(0, 1.68, 22))
    animal.yaw = 0
    const { brain } = animal
    const step = (seconds: number, until = () => false) => {
      let t = 0
      for (; t < seconds && !until(); t += 1 / 60) wildlife.update(1 / 60, camera, plane, true, 18, { wind: { x: 0, z: 6 } })
      return t
    }
    expect(step(4, () => brain.alert)).toBeLessThan(2)
    const last = camera.position.clone()
    // Slip away behind a long wall, with the wind from the bear.
    camera.position.x += 20
    solids.setParts([{ half: [0.1, 20, 400], position: last.clone().setX(last.x + 10), quaternion: new T.Quaternion() }])
    expect(step(10, () => brain.action === 'search')).toBeLessThan(4)
    const from = Math.hypot(animal.p.x - last.x, animal.p.z - last.z)
    let closest = from
    step(20, () => {
      closest = Math.min(closest, Math.hypot(animal.p.x - last.x, animal.p.z - last.z))
      return brain.action !== 'search'
    })
    expect(closest).toBeLessThan(Math.max(6, from * 0.6))
    expect(brain.action).toBe('walk')
    wildlife.dispose()
  })
})

describe('herds', () => {
  it('run as one from a shot, settle together and never stand in one another', () => {
    const { wildlife, camera, animal } = stage('caribou')
    const band = animal.band, p = new T.Vector3()
    expect(band.length).toBeGreaterThan(8)
    const radius = () => {
      const c = gathering(animal)!
      const d = band.map((a) => Math.hypot(a.p.x - c.x, a.p.z - c.z)).sort((a, b) => a - b)
      return { median: d[d.length >> 1], most: d.at(-1)! }
    }
    const before = radius()
    camera.position.copy(animal.p).add(new T.Vector3(0, 1.68, 90))
    wildlife.notifyShot(camera.position.x, camera.position.z)
    expect(band.every((a) => a.brain.action === 'flee')).toBe(true)
    let spread = 0
    for (let i = 0; i < 60 * 60; i++) {
      wildlife.update(1 / 60, camera, plane, true, 18)
      if (i === 60 * 4) {
        const heading = new T.Vector2()
        for (const a of band) heading.add(new T.Vector2(Math.sin(a.yaw), Math.cos(a.yaw)))
        expect(heading.length() / band.length).toBeGreaterThan(0.9)
        expect(band.every((a) => a.p.distanceTo(p.copy(camera.position)) > 90)).toBe(true)
      }
      if (i > 30) spread = Math.max(spread, radius().median)
      if (i % 15) continue
      for (const [n, a] of band.entries())
        for (const b of band.slice(n + 1))
          expect(Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z)).toBeGreaterThan(0.75 * (elbow(a) + elbow(b)))
    }
    expect(spread).toBeLessThan(before.median * 1.5)
    expect(radius().median).toBeLessThan(before.median * 1.5)
    expect(radius().most).toBeLessThan(before.most * 2)
    wildlife.dispose()
  })
})

describe('the airplane against an animal', () => {
  it('shares one blow by momentum', () => {
    const a = { vx: 2, vy: 0, vz: 0 }, b = { vx: -2, vy: 0, vz: 0 }
    const hit = blow(a, 1000, b, 1000)
    expect(hit.impulse).toBeCloseTo(2360)
    expect(b.vx - a.vx).toBeCloseTo(0.72)
    expect(a.vx + b.vx).toBeCloseTo(0)
  })
  const craft = (at: T.Vector3) => ({ position: at, quaternion: new T.Quaternion() })
  it('throws a moose once, leaves it where it lands and remembers it', () => {
    const kills: Kill[] = []
    const { wildlife, camera, animal } = stage('moose', { kills: () => kills })
    const start = animal.p.clone()
    // Rolling toward -z with the propeller a metre short of it.
    const c = craft(start.clone().add(new T.Vector3(0, 1, 4.4))), v = { vx: 0, vy: 0, vz: -22 }
    let hits = 0, hit: ReturnType<Wildlife['ram']>
    for (let i = 0; i < 60; i++) {
      const met = wildlife.ram(c, v, 800)
      if (met) (hit = met), hits++
      c.position.z += v.vz / 120
    }
    expect(hits).toBe(1)
    expect(hit!.what).toBe('cabin')
    expect(hit!.speed).toBeCloseTo(22, 0)
    expect(v.vz).toBeGreaterThan(-16)
    expect(v.vz).toBeLessThan(-8)
    expect(animal.brain.action).toBe('dead')
    for (let i = 0; i < 60 * 8; i++) wildlife.update(1 / 60, camera, plane, true, 18)
    expect(animal.loose!.still).toBe(true)
    expect(start.z - animal.p.z).toBeGreaterThan(4)
    expect(start.z - animal.p.z).toBeLessThan(40)
    expect(animal.p.y).toBeCloseTo(388)
    expect(kills).toHaveLength(1)
    expect(kills[0].z).toBe(animal.p.z)
    const lies = animal.p.clone()
    for (let i = 0; i < 60; i++) wildlife.update(1 / 60, camera, plane, true, 18)
    expect(animal.p).toEqual(lies)
    wildlife.dispose()
  })
  it('clips a moose with a wing, takes a caribou on a wheel, clears both overhead and nudges at a taxi', () => {
    const moose = stage('moose'), at = moose.animal.p
    const v = () => ({ vx: 0, vy: 0, vz: -20 })
    expect(moose.wildlife.ram(craft(at.clone().add(new T.Vector3(0, 1.01 * stature.moose * moose.animal.scale + 1.1, 0))), v(), 800)).toBeUndefined()
    expect(moose.wildlife.ram(craft(at.clone().add(new T.Vector3(-4, 1, 0))), { vx: 0, vy: 0, vz: -1 }, 800)).toBeUndefined()
    expect(moose.animal.brain.action).toBe('flee')
    expect(moose.wildlife.ram(craft(at.clone().add(new T.Vector3(-4, 1, 0))), v(), 800)?.what).toBe('right')
    moose.wildlife.dispose()
    const caribou = stage('caribou'), low = caribou.animal.p
    expect(caribou.wildlife.ram(craft(low.clone().add(new T.Vector3(-4, 1.2, 0))), v(), 800)).toBeUndefined()
    expect(caribou.wildlife.ram(craft(low.clone().add(new T.Vector3(-1.3, 1.9, 0))), v(), 800)?.wheel).toBe(1)
    caribou.wildlife.dispose()
  })
  it('lands in the same place at 30 and 120 frames a second', () => {
    const ends = [30, 120].map((fps) => {
      const { wildlife, camera, animal } = stage('moose')
      wildlife.ram(craft(animal.p.clone().add(new T.Vector3(0, 1, 2))), { vx: 1, vy: 0, vz: -25 }, 800)
      for (let i = 0; i < fps * 8; i++) wildlife.update(1 / fps, camera, plane, true, 18)
      wildlife.dispose()
      return animal.p.clone()
    })
    expect(ends[0].distanceTo(ends[1])).toBeLessThan(0.05)
  })
})

describe('shot placement', () => {
  const { band } = find('caribou')
  const animal = band[0]
  animal.yaw = 0
  const h = 1.45 * animal.scale
  // Aim at a point given along the body and up, from the side, front or rear.
  function shoot(along: number, up: number, from: [number, number, number]) {
    const at = animal.p.clone().add(new T.Vector3(0, up * h, along * h))
    const origin = at.clone().add(new T.Vector3(...from))
    return strike(new T.Ray(origin, at.sub(origin).normalize()), animal)
  }
  it('tells the lungs from the paunch and the brain from the jaw', () => {
    expect(shoot(0.2, 0.58, [20, 0, 0])).toMatchObject({ zone: 'vitals' })
    expect(shoot(-0.28, 0.64, [20, 0, 0])).toMatchObject({ zone: 'body', damage: 1 })
    expect(shoot(0.73, 0.86, [20, 0, 0])).toMatchObject({ zone: 'brain' })
    expect(shoot(0.75, 0.68, [20, 0, 0])).toMatchObject({ zone: 'skull' })
    expect(shoot(0, 2, [20, 0, 0])).toBeUndefined()
  })
  it('spends a shot from behind on the way to the vitals', () => {
    const side = shoot(0.2, 0.58, [20, 0, 0])!, rear = shoot(0.2, 0.58, [0, 0, -20])!
    expect(side.damage).toBeGreaterThan(2)
    expect(rear.zone).toBe('vitals')
    expect(rear.damage).toBeLessThan(side.damage - 0.3)
    expect(rear.damage).toBeGreaterThan(1)
  })
  it('takes the nearest of two animals in line', () => {
    const { wildlife, animal: near } = stage('caribou')
    const other = near.band.find((a) => a !== near)!
    const line = other.p.clone().sub(near.p).setY(0).normalize()
    other.p.copy(near.p).addScaledVector(line, 6)
    const up = new T.Vector3(0, 0.64 * 1.45 * near.scale, 0)
    const origin = near.p.clone().add(up).addScaledVector(line, -8)
    const was = other.brain.hp
    wildlife.hit(new T.Ray(origin, line), 30)
    expect(near.brain.hp).toBeLessThan(65)
    expect(other.brain.hp).toBe(was)
    wildlife.dispose()
  })
})

it('never sets an animal down on a pilot who has only just arrived', () => {
  const { land, at } = find('moose'), wildlife = createWildlife(new T.Scene(), land)
  const camera = new T.PerspectiveCamera(60, 1.6, 0.1, 5000)
  camera.position.set(at.x, 388 + 1.68, at.z)
  wildlife.update(0, camera, plane, true, 18)
  expect(nearest(wildlife, at, 15)).toBeUndefined()
  wildlife.dispose()
})

it('knows a moose from a bear when it is struck', () => {
  const { wildlife, camera, animal } = stage('moose')
  let damage = 0
  for (let i = 0; i < 60 * 6 && !damage; i++) {
    camera.position.set(animal.p.x + 1, 388 + 1.68, animal.p.z)
    wildlife.update(1 / 60, camera, plane, true, 18)
    damage = wildlife.threat
  }
  expect(damage).toBeGreaterThan(0)
  expect(wildlife.attacker).toBe('moose')
  wildlife.dispose()
})
