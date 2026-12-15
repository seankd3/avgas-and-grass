// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { terrain } from '../env/terrain'
import { weather } from '../env/weather'
import { smooth } from '../land'
import { groundDusting, groundRain } from './groundResponse'

// Stop at the streaming boundary. Keep both real onBeforeCompile hooks.
vi.mock('../env/tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../env/tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../env/alpine/joints', () => ({ jointMap: () => new T.Texture() }))

function fragment() {
  const scene = new T.Scene(), field = new T.Texture()
  weather(scene, field).system.update(new T.PerspectiveCamera())
  terrain(scene, field, field, field, {} as Parameters<typeof terrain>[4])
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  mesh.material.dispose()
  return shader.fragmentShader
}

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it('patches Lambert terrain before normals and after lighting, preserving the pool hook', () => {
  const source = fragment()
  expect(source).toContain(groundDusting)
  expect(source).toContain(groundRain)
  expect(source).toContain('wxBeam=wxDirect(cameraPosition+wxRay)')
  expect(source).toContain('reflectedLight.directDiffuse *= wxBeam')
  expect(source).not.toContain('reflectedLight.indirectDiffuse *= wxBeam')
  expect(source).toContain('pool*wxLight*vec3(')
  expect(source.indexOf(groundDusting)).toBeLessThan(source.indexOf('#include <normal_fragment_begin>'))
  expect(source.indexOf(groundRain)).toBeGreaterThan(source.indexOf('#include <opaque_fragment>'))
  expect(groundDusting + groundRain).not.toContain('texture')
})

// Match Three's WebGL2 aliases for a minimal Lambert program without lights.
it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each([false, true])('compiles the patched fragment with TERRAIN_FIELDS=%s', fields => {
    const input = `#version 300 es
      precision highp float;
      precision highp int;
      #define varying in
      #define texture2D texture
      // glslang reserves the name of Three common.glsl's average helper.
      #define average threeAverage
      #define gl_FragColor fragColor
      out vec4 fragColor;
      uniform mat4 viewMatrix;
      uniform vec3 cameraPosition;
      uniform bool isOrthographic;
      vec4 linearToOutputTexel(vec4 value){ return value; }
      ${fields ? '#define TERRAIN_FIELDS 1' : ''}
      ${expand(fragment()).replace(/\bNUM_\w+\b/g, '0')}
    `
    const result = spawnSync('glslangValidator', ['--stdin', '-S', 'frag'], { input, encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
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
