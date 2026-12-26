import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { Behavior } from './behavior'
import type { Sense } from './senses'
import { habitat, populate, type Animal } from './habitat'
import { standing } from '../collision'
import { createWildlife } from './index'

function advance(b: Behavior, distance: number, seconds: number, engine = false, sense?: Sense) {
  let damage = 0
  for (let i = 0; i < seconds * 60; i++) damage += b.step(1 / 60, distance, engine, sense)
  return damage
}
// Close the gap the way the game does: the alert bear runs at the pilot, who moves at `approach`.
function encounter(b: Behavior, distance: number, seconds: number, approach: (b: Behavior) => number) {
  let damage = 0,
    closest = distance
  const seen = new Set<string>()
  for (let i = 0; i < seconds * 60; i++) {
    seen.add(b.action)
    const pace = approach(b)
    damage += b.step(1 / 60, distance, false, { approach: pace })
    distance = Math.max(1, distance - ((b.alert ? b.speed : -b.speed) + pace) / 60)
    closest = Math.min(closest, distance)
  }
  return { damage, closest, distance, seen }
}

describe('defensive grizzly', () => {
  it('investigates upright, huffs and snaps its jaw before bluffing', () => {
    const b = new Behavior('bear', 0.2)
    advance(b, 22, 1)
    expect(b.rise).toBe(1)
    expect(b.call).toBe('huff')
    advance(b, 18, 1.8)
    expect(b.call).toBe('snap')
    advance(b, 18, 1)
    expect(b.action).toBe('bluff')
    expect(advance(b, 1, 1)).toBe(0)
    expect(b.action).toBe('flee')
  })
  it('limits contact damage, breaks pursuit on boarding and never hits from range', () => {
    const b = new Behavior('bear', 0.91)
    expect(advance(b, 21, 4)).toBe(0)
    expect(b.action).toBe('charge')
    expect(advance(b, 1, 1)).toBe(35)
    expect(advance(b, 1, 0.5)).toBe(35)
    expect(advance(b, Infinity, 1)).toBe(0)
    expect(b.action).toBe('flee')
  })
  it('can retreat from a miss or die during a committed charge', () => {
    const b = new Behavior('bear', 0.9)
    advance(b, 8, 2)
    b.shot(70)
    expect(b.action).toBe('charge')
    b.shot(70)
    expect(b.action).toBe('flee')
    b.shot(70)
    expect(advance(b, 1, 10, true)).toBe(0)
    expect(b.action).toBe('dead')
    const timid = new Behavior('bear', 0.2)
    advance(timid, 7, 2)
    timid.shot(0)
    expect(timid.action).toBe('flee')
  })
})

describe('habitat and encounters', () => {
  it('resolves terrain features and time-dependent activity', () => {
    expect(habitat(2, 10, 0.1, 0.2, 18, 0.51)).toBe('bear')
    expect(habitat(2, 10, 0.1, 0.2, 12, 0.51)).toBeUndefined()
    expect(habitat(27, 58, 0.1, 0.6, 12, 0.3)).toBe('moose')
    expect(habitat(343, 200, 0.1, 0.2, 12, 0.12)).toBe('caribou')
    expect(habitat(773, 300, 0.4, 0.2, 12, 0.2)).toBe('sheep')
    expect(habitat(-1, -6, 0, 0, 18, 0.1)).toBeUndefined()
  })
  it('scatters a herd under a low pass and settles after it leaves', () => {
    const b = new Behavior('caribou', 0.3)
    advance(b, Infinity, 2, true)
    expect(b.speed).toBeGreaterThan(10)
    // It stops to look back, then feeds again.
    advance(b, Infinity, 4.5)
    expect(b.action).toBe('listen')
    advance(b, Infinity, 5)
    expect(['walk', 'graze']).toContain(b.action)
  })
  it('slides around a tree instead of running in place during a charge', () => {
    const land = { altitude: (x: number) => 100 + Math.sin(x / 10) * 7, surface: () => 100 }
    const bear = Array.from({ length: 80 }, (_, i) => populate(i + 5, 0, 18, land, standing().clear)).find(
      (plot) => plot[0]?.brain.species === 'bear',
    )![0]
    const { x, z } = bear.p
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(60, 1, 0.1, 900)
    const wildlife = createWildlife(scene, {
      ...land,
      obstacles: [{ x: x - 4.55, z: z - 1.65, w: 2, d: 2, h: 14, y: 100 }],
    })
    camera.position.set(x, 101.68, z + 100)
    wildlife.update(0, camera, { x: 0, y: 0, z: 0, throttle: 0 }, true, 18)
    camera.position.set(x - 5, 101.68, z - 5)
    let damage = 0
    for (let frame = 0; frame < 185; frame++) {
      wildlife.update(1 / 60, camera, { x: 0, y: 0, z: 0, throttle: 0 }, true, 18)
      damage += wildlife.threat
    }
    expect(damage).toBe(35)
    wildlife.dispose()
  })
  it('respects a nearer obstruction and releases scene resources', () => {
    const land = { altitude: () => 388 }
    const herd = Array.from({ length: 40 }, (_, i) => populate(i + 50, 0, 18, land, standing().clear)).find(
      (a) => a.length > 6,
    )!
    const p = herd[0].p
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(60, 1, 0.1, 900)
    const wildlife = createWildlife(scene, land)
    for (const back of [100, 4]) {
      camera.position.copy(p).add(new T.Vector3(0, 0.9, back))
      wildlife.update(0, camera, { x: 0, y: 0, z: 0, throttle: 0 }, false, 18)
    }
    const ray = new T.Ray(camera.position, new T.Vector3(0, 0, -1))
    expect(wildlife.hit(ray, 70, 1)).toBeNull()
    const { target, onHit } = wildlife
    expect(target.test(ray.origin, ray.direction, 5)).toBeLessThan(4)
    onHit({ target: 'cover', direction: ray.direction, damage: 70 })
    expect(target.test(ray.origin, ray.direction, 5)).toBeLessThan(4)
    onHit({ target: 'wildlife', direction: ray.direction, damage: 70 })
    expect(wildlife.hit(ray, 70, 5)).toBeNull()
    wildlife.dispose()
    expect(scene.children).toHaveLength(0)
  })
})

describe('bushcraft grizzly', () => {
  const wind = { x: 4, z: 0 }
  it('winds a pilot from far downwind but is surprised close in from upwind', () => {
    const downwind = new Behavior('bear', 0.3)
    advance(downwind, 58, 0.5, false, { wind, offset: { x: 58, z: 0 }, approach: 0 })
    expect(downwind.action).toBe('stand')
    expect(downwind.call).toBe('huff')
    // Having winded a pilot who keeps their distance, it moves off instead of closing.
    advance(downwind, 58, 2, false, { wind, offset: { x: 58, z: 0 }, approach: 0 })
    expect(downwind.action).toBe('flee')

    const calm = new Behavior('bear', 0.3)
    advance(calm, 58, 1, false, { offset: { x: 58, z: 0 } })
    expect(calm.alert).toBe(false)

    // Behind cover with the wind in their face, the pilot is on top of it before it knows.
    const upwind = new Behavior('bear', 0.3)
    advance(upwind, 30, 2, false, { wind, offset: { x: -30, z: 0 }, view: 0, noise: 0.2 })
    expect(upwind.alert).toBe(false)
    advance(upwind, 11, 0.3, false, { wind, offset: { x: -11, z: 0 } })
    expect(upwind.action).toBe('warn')
  })
  it('brakes a bluff short and breaks off for a pilot who holds their ground', () => {
    const b = new Behavior('bear', 0.5)
    const { damage, closest, seen } = encounter(b, 14, 9, () => 0)
    expect([...seen]).toEqual(expect.arrayContaining(['stand', 'warn', 'bluff']))
    expect(damage).toBe(0)
    expect(closest).toBeGreaterThan(4)
    expect(b.action).toBe('flee')
  })
  it('commits to a charge when the pilot turns and sprints or crowds in', () => {
    const sprint = new Behavior('bear', 0.5)
    const run = encounter(sprint, 14, 8, (b) => (b.action === 'bluff' || b.action === 'charge' ? -6.6 : 0))
    expect(run.seen.has('bluff')).toBe(true)
    expect(sprint.action).toBe('charge')
    expect(run.damage).toBeGreaterThan(0)

    const crowd = new Behavior('bear', 0.5)
    encounter(crowd, 20, 2, () => 2)
    expect(crowd.action).toBe('charge')
  })
  it('is turned by a warning shot unless it is bold and already coming', () => {
    const timid = new Behavior('bear', 0.4)
    advance(timid, 11, 0.5)
    expect(timid.action).toBe('warn')
    timid.startle(11)
    expect(timid.action).toBe('flee')

    const far = new Behavior('bear', 0.4)
    advance(far, 11, 0.5)
    far.startle(400)
    expect(far.action).toBe('warn')

    const bold = new Behavior('bear', 0.9)
    advance(bold, 11, 2)
    expect(bold.action).toBe('charge')
    bold.startle(11)
    expect(bold.action).toBe('charge')
    bold.shot(40)
    expect(bold.action).toBe('charge')
  })
  it('hesitates longer while a barking dog works between it and the pilot', () => {
    const alone = new Behavior('bear', 0.3),
      dogged = new Behavior('bear', 0.3)
    advance(alone, 25, 2.5)
    advance(dogged, 25, 2.5, false, { dog: 1 })
    expect(alone.action).toBe('warn')
    expect(dogged.action).toBe('stand')
    advance(dogged, 25, 1.5, false, { dog: 1 })
    expect(dogged.action).toBe('warn')
  })
})

describe('moose temper', () => {
  it('stands its ground, grunts a warning when crowded and settles when given room', () => {
    const b = new Behavior('moose', 0.3)
    advance(b, 15, 1, false, { approach: 0 })
    expect(b.action).toBe('stand')
    advance(b, 11, 0.5, false, { approach: 0 })
    expect(b.action).toBe('warn')
    expect(b.call).toBe('grunt')
    expect(b.speed).toBe(0)
    advance(b, 20, 0.5, false, { approach: -1.5 })
    expect(b.action).toBe('walk')
  })
  it('charges when pushed closer or crowded for long', () => {
    const pushed = new Behavior('moose', 0.3)
    advance(pushed, 11, 0.5, false, { approach: 0 })
    advance(pushed, 6, 0.1, false, { approach: 1 })
    expect(pushed.action).toBe('charge')
    expect(advance(pushed, 1, 1)).toBeGreaterThan(0)

    const crowded = new Behavior('moose', 0.3)
    advance(crowded, 11, 4, false, { approach: 0 })
    expect(crowded.action).toBe('charge')
  })
})

describe('herds, scavengers and robustness', () => {
  it('ignores invalid time and range without corrupting state', () => {
    const b = new Behavior('bear', 0.4)
    advance(b, 20, 1)
    const before = JSON.stringify(b)
    for (const dt of [NaN, 0, -1, -Infinity]) expect(b.step(dt, 20, false)).toBe(0)
    b.startle(NaN)
    b.startle(10, NaN)
    b.shot(NaN)
    expect(JSON.stringify(b)).toBe(before)
    b.step(Infinity, NaN, false, { wind: { x: NaN, z: 1 }, offset: { x: 0, z: 0 }, approach: NaN, dog: NaN })
    b.step(1 / 60, -5, false, { approach: Infinity })
    for (const v of [b.age, b.speed, b.stride, b.hp, b.cooldown, b.callDelay]) expect(Number.isFinite(v)).toBe(true)
  })
  it('croaks often over a carcass', () => {
    const croaks = (carcass?: number) => {
      const b = new Behavior('raven', 0.5)
      let n = 0
      for (let i = 0; i < 60 * 60; i++) {
        b.step(1 / 60, Infinity, false, { carcass })
        if (b.call === 'croak') n++
        b.call = undefined
      }
      return n
    }
    expect(croaks(40)).toBeGreaterThan(3 * croaks())
  })
  const land = { altitude: () => 388 }
  const scene = () => new T.Scene()
  const camera = () => new T.PerspectiveCamera(60, 1, 0.1, 900)
  const plane = { x: 0, y: 0, z: 0, throttle: 0 }
  function loaded(wildlife: ReturnType<typeof createWildlife>, origin: T.Vector3) {
    const all: Animal[] = []
    wildlife.target.sight(origin, 1e4, (key) => all.push(key as Animal))
    return all
  }
  it('bolts a caribou band together when the nearest one spooks', () => {
    const herd = Array.from({ length: 40 }, (_, i) => populate(i + 50, 0, 18, land, standing().clear)).find(
      (a) => a.length > 6 && a[0].brain.species === 'caribou',
    )!
    const centre = herd.reduce((c, a) => c.add(a.p), new T.Vector3()).divideScalar(herd.length)
    const edge = herd.reduce((a, b) => (a.p.distanceTo(centre) > b.p.distanceTo(centre) ? a : b))
    const out = edge.p.clone().sub(centre).setY(0).normalize()
    const view = camera()
    view.position.copy(edge.p).addScaledVector(out, 24).setY(edge.p.y + 1.7)
    const near = herd.filter((a) => Math.hypot(a.p.x - view.position.x, a.p.z - view.position.z) < 29)
    expect(near.length).toBeLessThan(herd.length)
    const wildlife = createWildlife(scene(), land)
    wildlife.update(1 / 60, view, plane, true, 18)
    const band = loaded(wildlife, view.position).filter((a) => a.p.distanceTo(centre) < 40)
    // Heads come up first. Nobody bolts at the first glimpse.
    expect(band.some((a) => a.brain.action === 'flee')).toBe(false)
    for (let i = 0; i < 90; i++) wildlife.update(1 / 60, view, plane, true, 18)
    expect(band.length).toBe(herd.length)
    expect(band.every((a) => a.brain.action === 'flee')).toBe(true)
    wildlife.dispose()
  })
  it('spooks a herd with a warning shot', () => {
    const herd = Array.from({ length: 40 }, (_, i) => populate(i + 50, 0, 18, land, standing().clear)).find(
      (a) => a.length > 6,
    )!
    const view = camera()
    view.position.copy(herd[0].p).add(new T.Vector3(0, 1.7, 90))
    const wildlife = createWildlife(scene(), land)
    wildlife.update(0, view, plane, true, 18)
    wildlife.notifyShot(herd[0].p.x + 60, herd[0].p.z)
    const band = loaded(wildlife, view.position).filter((a) => a.p.distanceTo(herd[0].p) < 40)
    expect(band.every((a) => a.brain.action === 'flee')).toBe(true)
    wildlife.dispose()
  })
  it('draws ravens in to circle a carcass', () => {
    let site: { ravens: Animal[]; prey: Animal } | undefined
    for (let i = 0; i < 600 && !site; i++) {
      const ravens = populate(i, 0, 23, land, standing().clear)
      if (ravens[0]?.brain.species !== 'raven') continue
      for (const [u, v] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const prey = populate(i + u, v, 23, land, standing().clear).find((a) => !a.flight)
        if (prey && Math.hypot(prey.p.x - ravens[0].p.x, prey.p.z - ravens[0].p.z) < 150) site = { ravens, prey }
      }
    }
    const { prey } = site!
    const view = camera()
    const wildlife = createWildlife(scene(), land)
    for (const back of [100, 0]) {
      view.position.copy(prey.p).add(new T.Vector3(0, 1.7, back))
      wildlife.update(0, view, plane, false, 23)
    }
    const all = loaded(wildlife, view.position)
    const carcass = all.find((a) => a.p.equals(prey.p))!
    carcass.brain.shot(Infinity)
    const ravens = all.filter((a) => a.brain.species === 'raven' && a.p.distanceTo(prey.p) < 180)
    expect(ravens.length).toBeGreaterThan(0)
    const reach = (a: Animal) => Math.hypot(a.p.x - prey.p.x, a.p.z - prey.p.z)
    const yaw = ravens.map((a) => a.yaw)
    let farthest = 0
    for (let t = 0; t < 70 * 30; t++) {
      wildlife.update(1 / 30, view, plane, false, 23)
      if (t === 40 * 30) ravens.forEach((a, k) => (yaw[k] = a.yaw))
      if (t > 40 * 30) farthest = Math.max(farthest, ...ravens.map(reach))
    }
    expect(farthest).toBeLessThan(45)
    // Wheeling, not hovering: each bird turns through more than a full circle.
    ravens.forEach((a, k) => expect(Math.abs(a.yaw - yaw[k])).toBeGreaterThan(Math.PI * 2))
    wildlife.dispose()
  })
  it('wraps continuous multi-day hours for daylight eagles and twilight spawns', () => {
    expect(habitat(20, 40, 0.05, 0.4, 19, 0.02)).toBe('eagle')
    expect(habitat(20, 40, 0.05, 0.4, 43, 0.02)).toBe('eagle')
    expect(habitat(20, 10, 0.05, 0.5, 19, 0.55)).toBe('bear')
    expect(habitat(20, 10, 0.05, 0.5, 43, 0.55)).toBe('bear')
  })
  it('waits for notifyShot rather than startling during pellet ray tests', () => {
    const herd = Array.from({ length: 40 }, (_, i) => populate(i + 50, 0, 18, land, standing().clear)).find(
      (a) => a.length > 6,
    )!
    const view = camera()
    view.position.copy(herd[0].p).add(new T.Vector3(0, 1.7, 90))
    const wildlife = createWildlife(scene(), land)
    wildlife.update(0, view, plane, true, 18)
    const origin = new T.Vector3(herd[0].p.x + 60, herd[0].p.y + 1.5, herd[0].p.z)
    wildlife.target.test(origin, new T.Vector3(0, 1, 0), 120)
    const band = loaded(wildlife, view.position).filter((a) => a.p.distanceTo(herd[0].p) < 40)
    expect(band.some((a) => a.brain.action === 'flee')).toBe(false)
    wildlife.notifyShot(origin.x, origin.z)
    expect(band.every((a) => a.brain.action === 'flee')).toBe(true)
    wildlife.dispose()
  })
})
