import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { terrain } from '../env/terrain'
import { weather } from '../env/weather'
import { smooth, strips } from '../land'
import { groundDusting, groundRain } from './groundResponse'

// Stop at the streaming boundary.
vi.mock('../env/tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../env/tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../env/alpine/joints', () => ({ jointMap: () => new T.Texture() }))

function terrainProgram(withWeather = true) {
  const scene = new T.Scene(), field = new T.Texture()
  const light = withWeather ? weather(scene, field) : undefined
  light?.system.update(new T.PerspectiveCamera())
  terrain(scene, field, field, field, {} as Parameters<typeof terrain>[4])
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh
  const material = mesh.material as T.Material
  return { material, light }
}

it('builds native TSL terrain NodeMaterial with weather and ground response support', () => {
  for (const withWeather of [false, true]) {
    const { material } = terrainProgram(withWeather)
    expect((material as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true)
    expect(groundDusting + groundRain).not.toContain('texture')
    material.dispose()
  }
})

// Execute the actual groundDusting GLSL composite over a terrain pixel with moss, crown, barShore and rock.
function compositeShader({ moss = 0.1, tree = 0.8, stone = 0.4, canopy = 0, rock = 0, shore = 0,
  barMoss = 0, wxSnow = 0, curvature = 0.8, slope = 1, exposure = 1 } = {}) {
  const shadeScale = exposure
  const mixedMoss = moss + (tree - moss) * canopy
  const barOut = 0.25 * (1 - barMoss) + mixedMoss * barMoss
  const shored = mixedMoss + (barOut - mixedMoss) * shore
  const soil = shored + (stone - shored) * rock
  const crownWeight = canopy * (1 + (barMoss - 1) * shore) * (1 - rock)
  const body = groundDusting
    .replace(/\b(float|vec3)\s+/g, 'let ')
    .replace(/\bdiffuseColor\.rgb\b/g, 'diffuse')
  const run = new Function(
    's', 'smoothstep', 'mix', 'vec3', 'dot',
    `const { max } = Math;
     let { diffuse, wxSnow, wet, pool, ground, species, axis, rock, wxSun, rough, broad, grain, slope,
           snow, land, exposure, crownWeight, crown, shadeScale } = s;
     ${body}
     return { diffuse, wxDust };`,
  )
  return run(
    {
      diffuse: soil * shadeScale,
      wxSnow,
      wet: 0,
      pool: 0,
      ground: { y: 100 },
      species: { z: curvature },
      axis: { x: 0, y: slope, z: 0 },
      rock,
      wxSun: { x: 0, y: 1, z: 0 },
      rough: { b: 0.5 },
      broad: { b: 0.5 },
      grain: { b: 0.5 },
      slope,
      snow: 0,
      land: { w: 0 },
      exposure,
      crownWeight,
      crown: tree,
      shadeScale,
    },
    smooth,
    (a: number, b: number, t: number) => a + (b - a) * t,
    (r: number) => r,
    (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
      a.x * b.x + a.y * b.y + a.z * b.z,
  ) as { diffuse: number; wxDust: number }
}

// Scalar mirror at neutral grain and broad relief, with the sun overhead.
function response({ rain = 0, flurry = 0, gravel = 0, curvature = 0, rough = .5,
  rock = 0, slope = 1, east = 0, canopy = 0, pool = 0, wet = 0, height = 100,
  snow = 0, ice = 0, exposure = 1 } = {}) {
  const pocket = smooth(.025, .72, curvature), crest = smooth(.05, .82, -curvature)
  const lip = crest * smooth(-.14, .47, east) * rock
  const shelter = .68 * rough + .16 + .28 * pocket + .19 * lip - .22 * (crest - lip) - .14 * exposure * slope
  const bench = smooth(.56, .94, slope + .09 * pocket + .06 * lip)
  const catchment = smooth(.53, .78, shelter + .37 * flurry - .18 * rock * (1 - bench))
  const bare = 1 - Math.max(snow, ice)
  const dust = wet || pool || height <= .1 ? 0 : .62 * flurry * bench * catchment * bare
  const retention = T.MathUtils.clamp(.58 * rough + .21 + .42 * curvature + .24 * (1 - exposure), 0, 1)
  const drain = gravel * (1 - retention)
  const film = smooth(.42 * drain, 1, rain)
  const absorption = .14 + .16 * retention + .05 * rock - .05 * drain
  const crownWeight = canopy * (1 - rock)
  const visibleDust = dust * (1 - crownWeight)
  return {
    dust,
    visibleDust,
    tint: 1 + .065 * lip,
    gain: 1 - film * absorption * bare * (1 - visibleDust) * (1 - pool),
  }
}

it('leaves dry ground alone and dries high gravel before hollows without adding light', () => {
  expect(response()).toMatchObject({ dust: 0, gain: 1 })
  const high = { gravel: 1, curvature: -.9 }
  expect(response({ ...high, rain: .3 }).gain).toBe(1)
  expect(response({ ...high, rain: 1 }).gain).toBeLessThan(1)
  expect(response({ gravel: 1, curvature: .9, rain: .3 }).gain).toBeLessThan(1)
  expect(response({ rock: 1, rain: 1 }).gain).toBeCloseTo(.73)
})

it('keeps water, old snow, ice and autumn crowns clear while preserving dry rock weights', () => {
  const bench = { curvature: .8, flurry: 1 }
  expect(response(bench).dust).toBeCloseTo(.62)
  for (const mask of [{ wet: .001 }, { pool: .001 }, { height: .1 }, { snow: 1 }, { ice: 1 }])
    expect(response({ ...bench, ...mask }).dust).toBe(0)
  // Dry composite preserves exact 50% rock / 35% crown / 15% moss weights at canopy=0.70, rock=0.50.
  const dryRock = compositeShader({ moss: 0, tree: 0, stone: 1, canopy: 0.7, rock: 0.5, wxSnow: 0 })
  expect(dryRock.diffuse).toBeCloseTo(0.5)
  const dryTree = compositeShader({ moss: 0, tree: 1, stone: 0, canopy: 0.7, rock: 0.5, wxSnow: 0 })
  expect(dryTree.diffuse).toBeCloseTo(0.35)
  // Under full snow, changing tree color shifts output by exact crownWeight (zero powder leak onto crown),
  // including older bars and swales where barShore retains a fraction of crown-bearing moss.
  for (const [canopy, rock, shore, barMoss, expected] of [
    [0.7, 0, 0, 0, 0.7],
    [0.7, 0.5, 0, 0, 0.35],
    [0.99, 0, 0, 0, 0.99],
    [0.7, 0, 0.8, 0.3, 0.7 * (0.2 + 0.8 * 0.3)],
  ] as const) {
    const a = compositeShader({ moss: 0.1, tree: 0.2, stone: 0.4, canopy, rock, shore, barMoss, wxSnow: 1 })
    const b = compositeShader({ moss: 0.1, tree: 0.9, stone: 0.4, canopy, rock, shore, barMoss, wxSnow: 1 })
    expect(a.wxDust).toBeGreaterThan(0.5)
    expect((b.diffuse - a.diffuse) / 0.7).toBeCloseTo(expected, 5)
  }
})

it('loads sheltered benches gradually, scours ribs and lights the lee lip', () => {
  const rock = { rock: 1, slope: .86, east: .5, curvature: -.9, flurry: 1 }
  const lee = response(rock)
  expect(lee.tint).toBeCloseTo(1.065)
  expect(lee.dust).toBeGreaterThan(response({ ...rock, east: -.5 }).dust)
  expect(response({ ...rock, slope: .5 }).dust).toBe(0)
  let previous = 0
  for (let i = 0; i <= 100; i++) {
    const flurry = i / 100
    const dust = response({ curvature: .8, flurry }).dust
    expect(dust).toBeGreaterThanOrEqual(previous)
    expect(dust - previous).toBeLessThan(.02)
    expect(dust).toBeGreaterThanOrEqual(response({ flurry }).dust)
    previous = dust
  }
})

it('tracks the Split Tail 20:12 sunset sun vector for ridge occlusion', () => {
  const { material, light } = terrainProgram()
  const strip = strips.find(s => s.name === 'Split Tail')!
  light!.system.clock.setTime(20 + 12 / 60)
  light!(new T.Vector3(strip.x, strip.y, strip.z))
  const sunDir = light!.system.clock.sun
  expect(sunDir.y).toBeCloseTo(.0591, 4)
  const azimuth = Math.hypot(sunDir.x, sunDir.z)
  // Ridge horizon angle check: a 13.1% rise hides the 0.0591 sun disc completely.
  expect(smooth(azimuth * 0.131 - 0.02, azimuth * 0.131 + 0.02, sunDir.y)).toBe(0)
  expect(smooth(-0.02, 0.02, sunDir.y)).toBeGreaterThan(0)
  material.dispose()
})
