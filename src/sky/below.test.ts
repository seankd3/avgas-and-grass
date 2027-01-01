import { Color, Vector3 } from 'three'
import { afterEach, expect, it } from 'vitest'
import { snowUniforms } from '../env/snowCover'
import { altitude, barren, runway } from '../land'
import { contact } from '../wilderness/water'
import { baseline, seasonModifiers } from '../wilderness/seasons'
import { canopyAt } from '../worldsim'
import { Below, groundColour, land } from './below'

afterEach(() => {
  snowUniforms.snowFrame.value.w = 0
  land.season = baseline
})

/** The nearest place to Spruce Creek that a test accepts. */
function find(test: (x: number, z: number) => boolean) {
  for (let r = 0; r < 24000; r += 60) for (let a = 0; a < 6.28; a += 0.2) {
    const x = r * Math.cos(a), z = r * Math.sin(a)
    if (test(x, z)) return new Vector3(x, altitude(x, z), z)
  }
  throw new Error('no such place')
}
const wet = (x: number, z: number) => { const { top, bed } = contact(x, z); return top > bed + 0.5 }
const look = ({ x, z }: Vector3, wetness = 0) => groundColour(x, z, wetness, 0, new Color())

it('sends back grey from gravel, green from woods, little from water and most from snow', () => {
  const strip = look(find((x, z) => !!runway(x, z))), lake = find(wet), water = look(lake)
  const trees = find((x, z) => canopyAt(x, z) > 0.6 && !barren(x, z) && !runway(x, z) && !wet(x, z) && altitude(x, z) < 400), woods = look(trees)
  expect(strip.r - strip.b).toBeLessThan(0.35 * strip.r)
  expect(woods.g).toBeGreaterThan(1.1 * Math.max(woods.r, woods.b))
  expect(water.b).toBeGreaterThan(water.r)
  expect(water.g).toBeLessThan(0.4 * strip.g)
  expect(look(trees, 1).g).toBeLessThan(woods.g)
  snowUniforms.snowFrame.value.w = 0.2
  expect(look(trees).g).toBeGreaterThan(3 * woods.g)
  // Snow falls into open water, and lies on a lake once it is frozen.
  expect(look(lake).g).toBeCloseTo(water.g, 6)
  land.season = seasonModifiers('winter')
  expect(look(find((x, z) => contact(x, z, land.season).ice)).g).toBeGreaterThan(0.5)
})

it('follows a crossing from land to water slowly, holds still for an eye at rest, and cuts with the camera', () => {
  const below = new Below(), strip = find((x, z) => !!runway(x, z)), eye = strip.clone().setY(strip.y + 2)
  const ashore = below.update(eye, 0, 0, 1 / 60).g
  for (let i = 0; i < 100; i++) below.update(eye, 0, 0, 1 / 60)
  expect(below.colour.g).toBeCloseTo(ashore, 6)
  // New snow comes on over seconds, not in a frame.
  snowUniforms.snowFrame.value.w = 0.2
  let last = below.colour.g, step = 0
  for (let i = 0; i < 900; i++) {
    const { g } = below.update(eye, 0, 0, 1 / 60)
    step = Math.max(step, g - last)
    last = g
  }
  expect(step).toBeLessThan(0.01)
  expect(last).toBeGreaterThan(0.6)
  const lake = find((x, z) => wet(x, z) && Math.hypot(x - eye.x, z - eye.z) > 400)
  snowUniforms.snowFrame.value.w = 0
  expect(below.update(lake.setY(lake.y + 2), 0, 0, 1 / 60).g).toBeLessThan(0.7 * ashore)
})
