import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, strips } from '../land'
import { baseline } from '../wilderness/seasons'
import { fires } from './fires'
import * as S from './survival'

const { x, z } = strips[0]
function camp(air = { rain: 0, windX: 0, windZ: 0 }) {
  const scene = new T.Group(),
    made = fires(scene, () => air, () => baseline)
  return { scene, made, eye: new T.Vector3(x + 1.2, altitude(x, z) + 1.1, z) }
}

it('warms a cold, wet pilot beside it, at the rate the body model dries cloth', () => {
  const { made, eye } = camp()
  expect(made.build(x, z, 8, 0.1)).toBe(true)
  expect(made.radiantAt(eye)).toBe(0)
  made.light(made.views[0].id)
  for (let t = 0; t < 300; t += 0.05) made.update(0.05, eye)
  const radiantWm2 = made.radiantAt(eye)
  expect(radiantWm2).toBeGreaterThan(150)
  const cold = { ...S.sheltered(-5), windMs: 2 }
  let near: S.Survival = { ...S.fresh(), wetness: 0.8, chill: 0.8, coreTempC: 36.2 },
    away = near
  for (let t = 0; t < 300; t++) {
    near = S.stepSurvival(near, { ...cold, radiantWm2 }, 1)
    away = S.stepSurvival(away, { ...cold, radiantWm2: 0 }, 1)
  }
  expect(near.wetness).toBeLessThan(away.wetness - 0.15)
  expect(near.chill).toBeLessThan(away.chill)
  expect(near.coreTempC).toBeGreaterThan(away.coreTempC)
  // Drying from the heat is exactly the model's 4.5e-6 per W/m² each second, wet cloth being wet.
  expect(away.wetness - near.wetness).toBeCloseTo(4.5e-6 * radiantWm2 * 300, 2)
  made.dispose()
})

it('burns the same at 30 and 144 frames a second, and through a save', () => {
  const run = (hz: number) => {
    const { made, eye } = camp({ rain: 0, windX: 3, windZ: 1 })
    made.build(x, z, 8, 0.2)
    made.light(made.views[0].id)
    for (let f = 0; f < 120 * hz; f++) made.update(1 / hz, eye)
    return made
  }
  const a = run(30),
    b = run(144)
  expect(b.views[0].fuelKg).toBeCloseTo(a.views[0].fuelKg, 3)
  expect(b.views[0].flame).toBeCloseTo(a.views[0].flame, 1)
  const { made, scene } = camp()
  made.restore(JSON.parse(JSON.stringify(a.snapshot())))
  expect(made.views[0].fuelKg).toBeCloseTo(a.views[0].fuelKg, 9)
  expect(made.views[0].at.x).toBe(x)
  made.restore(undefined) // a save from before there were fires
  expect(made.views).toHaveLength(0)
  expect(scene.children).toHaveLength(0)
})
