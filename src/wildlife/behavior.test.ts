import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { Behavior } from './behavior'
import { habitat, clearings, populate } from './habitat'
import { createWildlife } from './index'

function advance(b: Behavior, distance: number, seconds: number, engine = false) {
  let damage = 0
  for (let i = 0; i < seconds * 60; i++) damage += b.step(1 / 60, distance, engine)
  return damage
}

describe('defensive grizzly', () => {
  it('investigates upright, huffs and snaps its jaw before bluffing', () => {
    const b = new Behavior('bear', 0.2)
    advance(b, 22, 1)
    expect(b.rise).toBe(1)
    expect(b.call).toBe('huff')
    advance(b, 18, 1.5)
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
    advance(b, Infinity, 6)
    expect(b.action).toBe('walk')
  })
  it('slides around a tree instead of running in place during a charge', () => {
    const land = { altitude: (x: number) => 100 + Math.sin(x / 10) * 7, surface: () => 100 }
    const bear = Array.from({ length: 80 }, (_, i) => populate(i + 5, 0, 18, land, clearings())).find(
      (plot) => plot[0]?.brain.species === 'bear',
    )![0]
    const { x, z } = bear.p
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(60, 1, 0.1, 900)
    camera.position.set(x - 5, 101.68, z - 5)
    const wildlife = createWildlife(scene, {
      ...land,
      obstacles: [{ x: x - 4.55, z: z - 1.65, w: 2, d: 2, h: 14, y: 100 }],
    })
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
    const herd = Array.from({ length: 40 }, (_, i) => populate(i + 50, 0, 18, land, clearings())).find(
      (a) => a.length > 6,
    )!
    const p = herd[0].p
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(60, 1, 0.1, 900)
    camera.position.copy(p).add(new T.Vector3(0, 0.9, 4))
    const wildlife = createWildlife(scene, land)
    wildlife.update(0, camera, { x: 0, y: 0, z: 0, throttle: 0 }, false, 18)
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
