import * as T from 'three'
import { uniform } from 'three/tsl'
import { crestSpray } from '../env/water/spray'
import { expect, it } from 'vitest'
import { altitude, contactHeight, river, strips, waterWidth } from '../land'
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
  for (const { x, z } of [...strips, ...generateSites(), { x: river(0), z: 0 }]) {
    const h = contactHeight(x, z)
    expect(contact(x, z).height).toBe(h)
    expect(contact(x, z).top).toBe(Math.max(0, h))
  }
})

it('submerges the cutbank at breakup, exposes a wider bar at low water and leaves the Gulf open', () => {
  const { x, z } = generateSites()[3]
  const spring = seasonModifiers('spring-breakup'),
    low = seasonModifiers('autumn', true)
  expect(contact(x, z, spring).top).toBeCloseTo(0.85)
  expect(contact(x, z, spring).bed).toBeCloseTo(altitude(x, z))
  expect(contact(x, z).top).toBe(altitude(x, z))
  const shelf = river(z) + waterWidth(z) - 1
  expect(contact(shelf, z).top).toBe(0)
  expect(contact(shelf, z, low).top).toBe(altitude(shelf, z))
  expect(contact(river(z), z, low).top).toBeCloseTo(-0.35)
  expect(contact(0, 21100, spring).top).toBe(0)
  expect(contact(river(z), z, seasonModifiers('winter')).ice).toBe(false)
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

it('adjusts crest spray at a stationary camera and stops it over ice', () => {
  const scene = new T.Scene()
  const params = {
    field: new T.Texture(),
    waves: new T.Texture(),
    windDrift: new T.Vector2(),
    windMean: new T.Vector2(14, 0),
    time: uniform(0),
    direct: uniform(1),
    stageM: uniform(0),
    discharge: uniform(1),
    freeze: uniform(0),
  }
  const spray = crestSpray(scene, params)
  const mesh = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const eye = new T.Vector3(river(0), 1.5, 0)
  try {
    spray(eye, true)
    expect(mesh.geometry.attributes.source.getZ(0)).toBe(0)
    const buffers = ['source', 'rapid'].map(key => mesh.geometry.attributes[key] as T.InstancedBufferAttribute)
    const first = buffers.map(a => a.version)
    spray(eye, true)
    expect(buffers.map(a => a.version)).toEqual(first)
    for (const a of buffers) expect(a.usage).not.toBe(T.DynamicDrawUsage)
    params.stageM.value = 0.85
    spray(eye, true)
    buffers.forEach((a, i) => {
      expect(a.version).toBeGreaterThan(first[i])
      expect(a.updateRanges).toEqual([{ start: 0, count: mesh.geometry.instanceCount * a.itemSize }])
    })
    expect(mesh.geometry.attributes.source.getZ(0)).toBeCloseTo(0.85)
    eye.set(-8920, 1.5, -4650)
    spray(eye, true)
    expect(mesh.visible).toBe(true)
    expect(mesh.geometry.attributes.source.getZ(0)).toBe(0)
    params.freeze.value = 1
    spray(eye, true)
    expect(mesh.visible).toBe(false)
  } finally {
    spray.dispose()
  }
})
