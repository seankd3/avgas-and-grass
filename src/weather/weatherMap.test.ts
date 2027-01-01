import * as T from 'three'
import { expect, it } from 'vitest'
import { shaderFunction } from '../../tests/shaderProbe'
import { Career, freshState } from '../career/model'
import { Atmosphere, presets, type Regional } from './atmosphere'
import { cloudExtinction, immersion } from './cloudField'
import { fallField } from './fall'
import { frontConditions, frontDepth } from './fronts'
import { curtain, lowHaze, WeatherMap } from './weatherMap'

const minutes = 1990, seed = 1997
const over: Regional = (x, z, y, out) => frontConditions(seed, minutes, x, z, y, undefined, 0, out)
const here = (x: number, z: number) => over(x, z, 0, { ...presets.clear })
function baked(at = new T.Vector3()) {
  const air = new Atmosphere(), map = new WeatherMap()
  air.regional = () => over
  Object.assign(air.conditions, over(at.x, at.z, at.y, { ...presets.clear }))
  map.update(at, air)
  return { air, map }
}

it('draws every place from the function that makes its forecast', () => {
  const { map } = baked()
  for (let i = 0; i < 600; i++) {
    const x = ((i * 7919) % 52000) - 26000, z = ((i * 104729) % 52000) - 26000
    const drawn = map.at(x, z), real = here(x, z)
    expect(Math.abs(drawn.base - real.base)).toBeLessThan(25)
    expect(Math.abs(drawn.cover - real.cover)).toBeLessThan(0.015)
    expect(Math.abs(drawn.fall - curtain(real.rain, real.snow, real.cover))).toBeLessThan(0.04)
    expect(map.thickness(drawn.base)).toBeCloseTo(frontDepth.at0 + frontDepth.perBase * drawn.base, 6)
  }
})

it('puts drawn cloud and flown cloud in the same place across a front', () => {
  const { map } = baked()
  let agree = 0, inside = 0
  const n = 1000
  for (let i = 0; i < n; i++) {
    const x = ((i * 7919) % 40000) - 20000, z = ((i * 104729) % 40000) - 20000, c = here(x, z)
    const y = c.base + ((i * 37) % 100) / 100 * c.depth, m = map.at(x, z)
    const shown = immersion(cloudExtinction({ base: m.base, depth: map.thickness(m.base), cover: m.cover, mist: c.mist }, x, y, z)) > 0.5
    const flown = immersion(cloudExtinction(c, x, y, z)) > 0.5
    if (shown === flown) agree++
    if (flown) inside++
  }
  expect(inside).toBeGreaterThan(200)
  expect(agree / n).toBeGreaterThan(0.97)
})

it('draws sleet as heavily as the rain and snow it is made of', () => {
  expect(curtain(0.5, 0.5, 1)).toBe(1)
  expect(curtain(1, 0, 1)).toBe(1)
  expect(curtain(0, 0, 0.3)).toBe(0)
})

it('shows a wall of rain from dry air, far enough off to turn round', () => {
  // Stand in the dry and look for the front. At 60 knots five kilometres is almost three minutes.
  let found: { x: number; z: number; far: number } | undefined
  for (let x = -20000; x <= 20000 && !found; x += 1000) for (let z = -20000; z <= 20000 && !found; z += 1000) {
    if (curtain(here(x, z).rain, here(x, z).snow, here(x, z).cover) > 0) continue
    for (let far = 5000; far <= 14000; far += 1000) {
      const storm = here(x, z - far)
      if (storm.rain + storm.snow > 0.5) { found = { x, z, far }; break }
    }
  }
  expect(found).toBeDefined()
  const { x, z, far } = found!, { map } = baked(new T.Vector3(x, 300, z))
  expect(map.at(x, z).fall).toBeLessThan(0.05)
  expect(map.bounds.w).toBeGreaterThan(0.5)
  // Contrast left in a ridge three kilometres behind the leading edge.
  let tau = 0
  for (let s = 0; s < far + 3000; s += 100) tau += 100 * Math.max(0, map.at(x, z - s).haze - lowHaze(here(x, z).range))
  expect(Math.exp(-tau)).toBeLessThan(0.2)
  // The first four kilometres stay open.
  tau = 0
  for (let s = 0; s < 4000; s += 100) tau += 100 * Math.max(0, map.at(x, z - s).haze - lowHaze(here(x, z).range))
  expect(Math.exp(-tau)).toBeGreaterThan(0.7)
})

it('takes its front from the career that writes the radio report', () => {
  const career = new Career([], freshState(seed), { altitude: () => 0 })
  career.state.minutes = minutes
  career.weatherCue('storm', 60)
  career.state.minutes += 20
  const at = { x: 4000, z: -6000, y: 120 }, report = career.weatherAt(at).conditions
  expect(career.frontOver(at.x, at.z, at.y, { ...presets.clear })).toEqual(report)
})

it('holds one weather everywhere under a preset and rebakes a moving front a few rows at a time', () => {
  const { air, map } = baked()
  let calls = 0
  air.regional = () => (x, z, y, out) => (calls++, over(x, z, y, out))
  air.time = 1
  map.update({ x: 0, y: 0, z: 0 }, air)
  expect(calls).toBe(0)
  air.time = 3
  map.update({ x: 0, y: 0, z: 0 }, air)
  expect(calls).toBe(256)
  const before = map.at(0, 0).base
  for (let i = 0; i < 15; i++) map.update({ x: 0, y: 0, z: 0 }, air)
  expect(map.at(0, 0).base).toBe(before)
  air.regional = () => undefined
  air.set('rain', 0)
  map.update({ x: 0, y: 0, z: 0 }, air)
  expect(map.frame.w).toBe(0)
  const read = shaderFunction(`vec4 none; float wxDepthOver(float base){ return wxThick.x+wxThick.y*base; }`, 'wxDepthOver', { wxThick: map.deck })
  expect(read(presets.rain.base)).toBe(presets.rain.depth)
  expect(map.bounds.z).toBe(presets.rain.base)
  expect(map.bounds.w).toBe(1)
})

it('keeps wind and the snow line with their own weather column until a new front is ready', () => {
  const { air, map } = baked()
  const frozen = shaderFunction(fallField, 'wxFrozenShare')
  const data = map.conditions.image.data as Uint16Array
  const read = (i: number) => T.DataUtils.fromHalfFloat(data[i])
  let rain = 0, sleet = 0, snow = 0
  for (let j = 0; j < 64; j += 3) for (let i = 0; i < 64; i += 3) {
    const k = 4 * (j * 64 + i), x = (i - 31.5) * 1000, z = (j - 31.5) * 1000
    const c = here(x, z)
    expect(read(k)).toBeCloseTo(c.wx, 1)
    expect(read(k + 1)).toBeCloseTo(c.wz, 1)
    for (const y of [0, 450, 900, 1400]) {
      const sample = over(x, z, y, c)
      if (sample.rain + sample.snow <= 0) continue
      const fraction = frozen(read(k + 2), y)
      expect(fraction).toBeCloseTo(sample.snow / (sample.rain + sample.snow), 2)
      if (!fraction) rain++
      else if (fraction === 1) snow++
      else sleet++
    }
  }
  console.log('Weather column checks by phase (rain / mixed / snow)', rain, sleet, snow)
  expect(Math.min(rain, sleet, snow)).toBeGreaterThan(0)
  const first = read(0)
  air.regional = () => (x, z, y, out) => Object.assign(over(x, z, y, out), { wx: -17 })
  air.time = 3
  for (let i = 0; i < 15; i++) map.update(new T.Vector3(), air)
  expect(read(0)).toBe(first)
  map.update(new T.Vector3(), air)
  expect(read(0)).toBe(-17)
  map.dispose()
})
