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
  terrain(scene, field, field, { atlas: field, branches: field }, {} as Parameters<typeof terrain>[4])
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  mesh.material.dispose()
  return shader.fragmentShader
}

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it('patches Lambert terrain before crown compositing and after lighting, preserving the pool hook', () => {
  const source = fragment()
  expect(source).toContain(groundDusting)
  expect(source).toContain(groundRain)
  expect(source).toContain('pool*wxLight*vec3(')
  expect(source.indexOf(groundDusting)).toBeLessThan(source.indexOf('crown * shadeScale'))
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
  const visibleDust = dust * (1 - canopy)
  // Dust blends into the ground floor before crown compositing, so crown RGB takes zero powder.
  const floor = 0.1, crown = 0.8, powder = 0.7
  const dustedFloor = floor + (powder - floor) * dust
  const composite = dustedFloor + (crown - dustedFloor) * canopy
  const crownPowderLeak = composite - ((1 - canopy) * dustedFloor + canopy * crown)
  return {
    dust,
    visibleDust,
    crownPowderLeak,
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

it('keeps water, old snow, ice and autumn crowns clear even on a sheltered bench', () => {
  const bench = { curvature: .8, flurry: 1 }
  expect(response(bench).dust).toBeCloseTo(.62)
  for (const mask of [{ wet: .001 }, { pool: .001 }, { height: .1 }, { snow: 1 }, { ice: 1 }])
    expect(response({ ...bench, ...mask }).dust).toBe(0)
  // At 94 m (canopy ~0.70) and distant (0.99), crown RGB gets zero powder because dust runs pre-composite.
  for (const canopy of [0.7, 0.99]) {
    const r = response({ ...bench, canopy })
    expect(r.crownPowderLeak).toBeCloseTo(0)
    expect(r.visibleDust).toBeCloseTo(0.62 * (1 - canopy))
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
