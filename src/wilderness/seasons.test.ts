import * as T from 'three'
import { crestSpray } from '../env/water/spray'
import { expect, it } from 'vitest'
import { altitude, contactHeight, strips } from '../land'
import { inland } from '../worldsim'
import { lake, sea, stream } from '../../tests/spots'
import { Atmosphere, presets } from '../weather/atmosphere'
import { sampleFront } from '../weather/fronts'
import { baseline, seasonModifiers } from './seasons'
import { generateSites } from './sites'
import { contact } from './water'

it('keeps normal autumn and summer at the handbook datum', () => {
  expect(baseline).toEqual({
    name: 'autumn',
    riverStageM: 0,
    frozenLakes: false,
    seasonalTempBiasC: 0,
    snowlineShiftM: 0,
    foliageTint: 0xffffff,
  })
  expect(seasonModifiers('summer').riverStageM).toBe(0)
  expect(() => seasonModifiers('monsoon' as never)).toThrow(RangeError)
  for (const { x, z } of [...strips, ...generateSites(), sea(), stream()]) {
    const h = contactHeight(x, z)
    expect(contact(x, z).height).toBe(h)
    expect(contact(x, z).top).toBeCloseTo(Math.max(0, h), 9)
  }
})

it('raises rivers at breakup, draws them down in autumn and leaves the sea and lakes alone', () => {
  const spring = seasonModifiers('spring-breakup'),
    low = seasonModifiers('autumn', true),
    winter = seasonModifiers('winter')
  const s = stream(), l = lake(), g = sea()
  const level = altitude(s.x, s.z) + inland(s.x, s.z)
  expect(contact(s.x, s.z).top).toBeCloseTo(level)
  expect(contact(s.x, s.z, spring).top).toBeCloseTo(level + 0.85)
  expect(contact(s.x, s.z, low).top).toBeCloseTo(level - 0.35)
  expect(contact(s.x, s.z, winter).ice).toBe(false)
  const still = altitude(l.x, l.z) + inland(l.x, l.z)
  expect(contact(l.x, l.z, spring).top).toBeCloseTo(still)
  expect(contact(l.x, l.z, winter)).toMatchObject({ ice: true })
  for (const season of [spring, low, winter]) expect(contact(g.x, g.z, season)).toMatchObject({ top: 0, ice: false })
})

it('shifts front precipitation and preset air without accumulating offsets', () => {
  const air = new Atmosphere(),
    winter = seasonModifiers('winter')
  air.set('clear', 0)
  air.setTemperatureBias(winter.seasonalTempBiasC)
  air.setTemperatureBias(winter.seasonalTempBiasC)
  expect(air.conditions.temp).toBe(presets.clear.temp - 22)
  air.set('rain', 0)
  expect(air.conditions.temp).toBe(presets.rain.temp - 22)
  air.setTemperatureBias(0)
  expect(air.conditions.temp).toBe(presets.rain.temp)
  const normal = sampleFront(14, 123, 0, 0, 0)
  const frozen = sampleFront(14, 123, 0, 0, 0, undefined, undefined, undefined, -22)
  expect(frozen.temperatureC).toBe(normal.temperatureC - 22)
  expect(frozen.rain).toBe(0)
})

it('keeps crest spray on the sea in every season', () => {
  const scene = new T.Scene()
  const water = new T.ShaderMaterial({ uniforms: { stageM: { value: 0 }, freeze: { value: false } } })
  const spray = crestSpray(scene, water)
  const mesh = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const { x, z } = sea()
  const eye = new T.Vector3(x, 1.5, z)
  try {
    for (const [stage, freeze] of [[0, false], [0.85, false], [0, true]] as const) {
      water.uniforms.stageM.value = stage
      water.uniforms.freeze.value = freeze
      spray(eye, true)
      expect(mesh.visible).toBe(true)
      expect(mesh.geometry.attributes.source.getZ(0)).toBe(0)
    }
  } finally {
    spray.dispose()
    water.dispose()
  }
})
