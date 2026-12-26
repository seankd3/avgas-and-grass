import * as T from 'three'
import { expect, it } from 'vitest'
import { strips } from '../land'
import { Atmosphere } from '../weather/atmosphere'
import { frontConditions } from '../weather/fronts'
import { dustDevils, whirling } from './dust'
import { whirl } from './particles'

const strip = strips.find((s) => s.surface === 'sand')!
function rig(set: Partial<Atmosphere['conditions']> = {}) {
  const scene = new T.Scene(), air = new Atmosphere(), dust = dustDevils(scene, new T.Texture())
  Object.assign(air.conditions, { temp: 16, cover: 0.28, wx: 0.6, wz: 0, gust: 0.3, rain: 0, snow: 0, convection: 0 }, set)
  const eye = new T.Vector3(strip.x, strip.y + 1.7, strip.z)
  const geometry = (scene.children[0] as T.Mesh<T.InstancedBufferGeometry>).geometry
  const kinds = () => Array.from({ length: geometry.instanceCount }, (_, i) => geometry.attributes.shape.getZ(i))
  const run = (seconds: number, sun = 0.75, each?: () => void) => {
    for (let t = 0; t < seconds; t += 0.1) {
      air.time += 0.1
      dust.update(0.1, eye, air, sun)
      each?.()
    }
  }
  return { air, dust, eye, kinds, run, mesh: scene.children[0] }
}

it('spins up a dust devil on a hot still afternoon, off to one side, and lets it die', () => {
  const { dust, eye, kinds, run } = rig()
  const seen: { x: number; z: number; life: number }[] = []
  let living = 0, was = 0, spun = false
  run(1800, 0.75, () => {
    const { life, x, z } = dust.devil
    if (life && !was) {
      seen.push({ x, z, life })
      expect(Math.hypot(x - eye.x, z - eye.z)).toBeGreaterThan(40)
    }
    was = life
    if (!life) return
    living++
    spun ||= living % 30 === 0 && kinds().includes(whirl)
  })
  expect(seen.length).toBeGreaterThan(1)
  expect(spun).toBe(true)
  // A rare sight, not a fixture.
  expect(living / 18000).toBeLessThan(0.45)
  dust.reset()
  expect(dust.devil.life).toBe(0)
})

it('leaves wet, frozen and overcast ground alone', () => {
  for (const set of [{ rain: 0.4 }, { temp: -4 }, { cover: 1 }]) {
    const { dust, mesh, run } = rig(set)
    run(300, 0.75, () => expect(dust.devil.life).toBe(0))
    expect(mesh.visible).toBe(false)
  }
})

it('needs sun, warmth, broken cloud and slack wind for a devil', () => {
  const { air } = rig()
  expect(whirling(air, 0.75)).toBeGreaterThan(0.8)
  expect(whirling(air, 0.3)).toBe(0)
  for (const set of [{ temp: 5 }, { cover: 0.9 }, { wx: 9 }, { rain: 0.5 }]) expect(whirling(rig(set).air, 0.75)).toBe(0)
})

it('happens in the weather the game really has', () => {
  // A summer's worth of afternoons at the bar, with no story front and an ordinary season.
  let whirls = 0, n = 0
  const out = { ...new Atmosphere().conditions }
  for (let day = 0; day < 90; day++) for (let hour = 11; hour < 19; hour++, n++) {
    const c = frontConditions(1997, (day * 24 + hour) * 60, strip.x, strip.z, strip.y, undefined, 2, out)
    if (whirling({ conditions: c, wetness: 0, slush: 0 }, 0.7) > 0.3) whirls++
  }
  expect(whirls / n).toBeGreaterThan(0.05)
})
