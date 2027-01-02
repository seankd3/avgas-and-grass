import { Data3DTexture, DataUtils } from 'three'
import { expect, it } from 'vitest'
import { glsl, matrix } from '../../../tests/glsl'
import { leeBench } from '../../../tests/spots'
import { Atmosphere } from '../../weather/atmosphere'
import { airFloor } from '../../weather/ridge'
import { localFlow } from '../../weather/woodwind'
import { Exposure } from './exposure'
import { PlantWind, plantMotion } from './wind'

// Run the actual shader against the uploaded half floats. Sample the
// texel centres and interpolate between neighbours in all three axes.
function textureLod(texture: Data3DTexture, uv: number[]) {
  const { width, height, depth, data } = texture.image
  const p = [width, height, depth].map((size, i) => uv[i] * size - .5)
  const [x, z, slice] = p.map(Math.floor)
  const [u, v, t] = p.map((n, i) => n - Math.floor(n))
  const result = [0, 0, 0, 0]
  for (const k of [0, 1]) for (const j of [0, 1]) for (const i of [0, 1]) {
    const weight = (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? t : 1 - t)
    if (!weight) continue
    const index = ((slice + k) * height + z + j) * width + x + i
    for (let c = 0; c < 4; c++) result[c] += weight * DataUtils.fromHalfFloat(data![index * 4 + c])
  }
  return result
}

const grove = { x: -160, z: -2600 }

it('matches both freshly surveyed bearings after diagonal shifts, partial overlaps and jumps', () => {
  const field = new Exposure()
  const bearings = (map: Exposure, frame: number) => {
    const data = map.texture.image.data!
    const start = map.depths[frame - 1] < .5 ? 0 : data.length / 2
    return data.subarray(start, start + data.length / 2)
  }
  let previous: Uint16Array | undefined
  for (const [x, z, angle] of [
    [0, 0, .01], [40, -80, .01], [-80, 40, -.01], [1200, 80, .01],
    [-120, 0, .01], [-160, -1280, 3.14], [-120, -1240, -3.14], [0, 1200, -3.14],
  ]) {
    const eye = { x: grove.x + x, z: grove.z + z }
    const wx = Math.cos(angle), wz = Math.sin(angle)
    const frame = field.update(eye, wx, wz)
    const fresh = new Exposure()
    const exact = bearings(fresh, fresh.update(eye, wx, wz))
    const current = bearings(field, frame)
    expect(current.every((n, i) => n === exact[i])).toBe(true)
    if (previous) {
      const prior = bearings(field, 3 - frame)
      expect(previous.every((n, i) => n === prior[i])).toBe(true)
    }
    previous = new Uint16Array(current)
    fresh.texture.dispose()
  }
  field.texture.dispose()
})

function setup() {
  const air = new Atmosphere()
  air.set({ wx: 14, wz: 0, gust: 0, cover: 0, convection: 0 }, 0)
  const wind = new PlantWind(air)
  wind.update(grove)
  const u = wind.uniforms
  const shader = glsl(plantMotion, {
    plantExposure: u.plantExposure.value, plantDepth: u.plantDepth.value,
    get plantWindow() { return u.plantWindow.value.map(p => p.toArray()) },
    textureLod,
  })
  const sample = (x: number, z: number, prior = false) =>
    shader.plantWind(matrix((prior ? u.plantAirBefore : u.plantAir).value), [x, airFloor(x, z), z], 0) as number[]
  return { air, wind, sample, u, shader }
}

it('shelters the grove and sends the same local wind to crowns, branches and their shadows', () => {
  const { air, sample, u, shader } = setup()
  const { x, z } = grove, y = airFloor(x, z)
  const wind = sample(x, z)
  const mast = air.windAt(x, y + 4, z)
  console.log('Sheltered spruce, regional / old / mast / rendered m/s', air.conditions.wx, 7, mast.x, wind[0])
  expect(wind[0]).toBeCloseTo(mast.x, 2)
  expect(wind[0]).toBeLessThan(.6 * 7)
  expect(wind[1]).toBeCloseTo(mast.z, 2)
  const pose = matrix(u.plantAir.value)
  const [,, lee, through] = shader.windAtRoot(pose, [x, z])
  const flow = localFlow(x, y + 4, z, y, air.conditions.wx, air.conditions.wz)
  expect(through).toBeCloseTo(flow.through, 3)
  expect(through).toBeLessThan(.8)
  expect(lee).toBeCloseTo(flow.lee, 3)
  const root = [x, y, z], id = 8
  const card = shader.trunkSway(pose, wind, id, root, 14, .85)
  const mesh = shader.treeMotion(pose, [id, 1, 0, 0], root, 14, 4, [0, .85, 0], 1)
  expect(mesh).toEqual([card[0], 0, card[1]])
  expect(Math.hypot(...card)).toBeLessThan(.6 * Math.hypot(...shader.trunkSway(pose, [7, 0], id, root, 14, .85)))
})

it('bends plants back towards a steep wall in the same return flow felt at the mast', () => {
  const { air, wind, sample } = setup()
  const spot = leeBench()
  wind.update(spot)
  const { x, z } = spot
  const mast = air.windAt(x, airFloor(x, z) + 4, z)
  const [east, south] = sample(x, z)
  expect(east).toBeLessThan(0)
  expect(east).toBeCloseTo(mast.x, 1)
  expect(south).toBeCloseTo(mast.z, 1)
})

it('carries a gust continuously across the boundary of a pocket of reversed flow', () => {
  const { air, wind, sample, shader, u } = setup()
  const { x, z } = leeBench()
  air.set({ gust: 4 }, 0)
  wind.update({ x, z })
  const pose = matrix(u.plantAir.value)
  const mean = (at: number) => shader.windAtRoot(pose, [at, z])[0]
  let a = x - 240, b = x
  expect(mean(a)).toBeGreaterThan(0)
  expect(mean(b)).toBeLessThan(0)
  for (let i = 0; i < 24; i++) {
    const mid = (a + b) / 2
    if (mean(mid) > 0) a = mid
    else b = mid
  }
  const before = sample(a - .001, z), after = sample(b + .001, z)
  const change = Math.hypot(before[0] - after[0], before[1] - after[1])
  console.log('Plant wind change over 2 mm at the reversal (m/s)', change)
  expect(change).toBeLessThan(.005)
})

it('keeps world roots fixed across grid shifts and preserves the previous frame through a wind reversal', () => {
  const { air, wind, sample, u } = setup()
  const root = [-142, -2577] as const
  const first = sample(...root)
  expect(sample(...root, true)).toEqual(first)
  wind.update({ x: -119, z: -2645 })
  // The same four texels now have different normalised coordinates.
  const shifted = sample(...root)
  expect(shifted[0]).toBeCloseTo(first[0], 12)
  expect(shifted[1]).toBeCloseTo(first[1], 12)
  air.set({ wx: -10, wz: 2 }, 0)
  wind.update(grove)
  expect(sample(...root, true)).toEqual(shifted)
  const next = sample(...root)
  expect(next[0]).toBeLessThan(0)
  wind.update({ x: 4300, z: 1800 })
  expect(sample(...root, true)).toEqual(next)
  expect(sample(...root)).toEqual([-5, 1])
  const version = u.plantExposure.value.version
  wind.motion = 0
  wind.update(grove)
  expect(u.plantExposure.value.version).toBe(version)
  expect(u.plantAir.value.elements[15]).toBe(0)
})

it('veers continuously across a sector boundary and reuses both bearings as the speed changes', () => {
  const { air, wind, sample, u } = setup()
  const { x, z } = grove
  const version = u.plantExposure.value.version
  air.set({ wx: 7, wz: .0001 }, 0)
  wind.update(grove)
  expect(u.plantExposure.value.version).toBe(version)
  const near = sample(x, z)
  expect(near[0]).toBeCloseTo(.5 * sample(x, z, true)[0], 3)
  air.set({ wx: 7, wz: -.0001 }, 0)
  wind.update(grove)
  const past = sample(x, z)
  expect(Math.hypot(past[0] - near[0], past[1] - near[1])).toBeLessThan(.001)
  expect(sample(x, z, true)).toEqual(near)
  air.set({ wx: 0, wz: 0 }, 0)
  wind.update(grove)
  expect(Math.hypot(...sample(x, z))).toBe(0)
})
