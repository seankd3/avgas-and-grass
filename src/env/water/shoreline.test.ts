// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { altitude, contactHeight, river, smooth, waterWidth } from '../../land'
import { cells, row } from '../patch'
import { terrainPatch } from '../perimeter'
import { terrain } from '../terrain'
import { weather } from '../weather'
import { channelGeometry } from './channel'
import { vertexShader, fragmentShader } from './shader'
import { mixedShore, refineShore } from './shoreline'

it('extends only mixed tiles, with bounded range, hysteresis and a 64 m floor', () => {
  const tile = terrainPatch(0, 0, 512)
  const p = tile.attributes.position
  for (const y of [1, -12]) {
    for (let i = 0; i < p.count; i++) p.setY(i, i < row * row ? y : -80)
    expect(mixedShore(p.array, 512)).toBe(false)
  }
  p.setY(row * row - 1, 2)
  expect(mixedShore(p.array, 512)).toBe(true)
  expect(refineShore(512, 810, 320, false, false)).toBe(true)
  expect(refineShore(512, 920, 320, false, false)).toBe(false)
  expect(refineShore(512, 920, 320, true, false)).toBe(true)
  expect(refineShore(512, 0, 3000, true, false)).toBe(false)
  expect(refineShore(128, 1200, 625, false, true)).toBe(true)
  expect(refineShore(128, 1800, 625, true, true)).toBe(false)
  expect(refineShore(64, 0, 0, true, true)).toBe(false)
  tile.dispose()
})

it('shares rim samples across levels and uses the collision bed for signed depth', () => {
  const x = Math.floor((river(0) + waterWidth(0)) / 256) * 256
  const coarse = terrainPatch(x, -256, 256)
  const edge = coarse.attributes.position
  let wet = 0, dry = 0
  for (const start of [x, x + 128]) {
    const fine = terrainPatch(start, 0, 128)
    const p = fine.attributes.position
    for (let i = 0; i <= cells; i += 2) {
      const j = cells * row + (start - x) / 16 + i / 2
      expect(p.getY(i)).toBe(edge.getY(j))
      expect(p.getY(i)).toBe(Math.fround(contactHeight(p.getX(i), 0)))
    }
    const water = channelGeometry(fine, altitude)
    if (water) {
      const { position, flow } = water.attributes
      for (let i = 0; i < flow.count; i++) {
        if (flow.getW(i) < 0) continue
        expect(flow.getZ(i)).toBe(-Math.fround(altitude(position.getX(i), position.getZ(i))))
        if (flow.getZ(i) > 0) wet++
        else dry++
      }
      water.dispose()
    }
    fine.dispose()
  }
  expect(wet).toBeGreaterThan(0)
  expect(dry).toBeGreaterThan(0)
  coarse.dispose()
})

it('keeps dry samples clear and the omitted bed opaque through wave extrema', () => {
  const body = fragmentShader.match(/float edge = min\(\.17,[\s\S]*?float opacity = [^;]+;/)![0]
  const opacity = new Function('smoothstep', 'min', 'clamp', 'depth', 'depthPixel', 'chop', 'wave',
    body.replaceAll('float ', 'const ') + 'return opacity')
  for (const pixel of [0, .02, .6]) for (const b of [-.71, 0, .71]) {
    const alpha = (depth: number) => opacity(smooth, Math.min, T.MathUtils.clamp, depth, pixel, { b }, { b })
    expect(alpha(0)).toBe(0)
    expect(alpha(.24)).toBe(1)
    expect(alpha(.08)).toBeGreaterThan(alpha(.01))
  }
})

it('moves unresolved slopes monotonically into mirror blur and glint roughness', () => {
  const body = fragmentShader.match(/float unresolvedWaves\([^)]*\)\s*\{([^}]+)\}/)![1]
  const variance = new Function('smoothstep', 'max', 'dist', 'elevation', body)
  for (const elevation of [0, .1, .4, 1]) {
    const values = [0, 100, 400, 800, 2000, 8000].map(d => variance(smooth, Math.max, d, elevation))
    expect(values[0]).toBe(0)
    expect(values.at(-1)).toBe(1)
    expect(values.every((v, i) => Number.isFinite(v) && (!i || v >= values[i - 1]))).toBe(true)
  }
  expect(fragmentShader).toMatch(/float blur = .*\+ [\d.]+\*variance;/)
  expect(fragmentShader).toMatch(/float rough = .*\+ [\d.]+\*variance;/)
  for (const [, a, b] of fragmentShader.matchAll(/smoothstep\(([-.\d]+),([-.\d]+),/g))
    expect(Number(a)).toBeLessThan(Number(b))
})

// Keep both material hooks, stopping before the stream allocates its pools.
vi.mock('../tiles', () => ({
  stream(scene: T.Scene, material: T.Material) {
    const geometry = new T.BufferGeometry().setAttribute('biome', new T.Float32BufferAttribute([], 4))
    scene.add(new T.Mesh(geometry, material))
  },
}))
vi.mock('../tundra', () => ({ groundRelief: () => new T.Texture() }))
vi.mock('../alpine/joints', () => ({ jointMap: () => new T.Texture() }))

function patched() {
  const scene = new T.Scene(), field = new T.Texture()
  weather(scene, field).system.update(new T.PerspectiveCamera())
  terrain(scene, field, field, field, {} as Parameters<typeof terrain>[4])
  const ground = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('biome')) as T.Mesh
  const water = new T.ShaderMaterial({ vertexShader, fragmentShader })
  scene.add(new T.Mesh(new T.BufferGeometry().setAttribute('flow', new T.Float32BufferAttribute([], 4)), water))
  function compile(material: T.Material, source: Pick<T.ShaderMaterial, 'vertexShader' | 'fragmentShader'>) {
    const shader = { ...source, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    material.dispose()
    return shader
  }
  return [compile(ground.material as T.Material, T.ShaderLib.lambert), compile(water, { vertexShader, fragmentShader })]
}

it('cannot emit an unlit bed sample before weather and tone mapping at twilight', () => {
  const [land, river] = patched()
  const main = land.fragmentShader.slice(land.fragmentShader.lastIndexOf('void main'))
  expect(main).toContain('if(submerged)')
  expect(main.split('#include <opaque_fragment>')[0]).not.toMatch(/gl_FragColor|\breturn\b/)
  expect(main).toMatch(/<opaque_fragment>[\s\S]*wxIntegrate[\s\S]*<tonemapping_fragment>/)
  expect(river.fragmentShader).toContain('mix(body,sky/wxLight,fresnel)')
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[key]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  ('compiles both weather-patched shoreline programs in GLSL ES 3.00', () => {
    const [land, water] = patched()
    for (const shader of [land, water]) for (const fields of shader === land ? [false, true] : [false]) {
      for (const stage of ['vert', 'frag']) {
        const vertex = stage === 'vert'
        const input = `#version 300 es
          precision highp float;
          precision highp int;
          #define texture2D texture
          #define average threeAverage
          ${fields ? '#define TERRAIN_FIELDS 1' : ''}
          uniform mat4 viewMatrix;
          uniform vec3 cameraPosition;
          uniform bool isOrthographic;
          ${vertex ? `#define varying out
            #define attribute in
            in vec3 position, normal;
            in vec2 uv;
            uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
            uniform mat3 normalMatrix;` : `#define varying in
            #define gl_FragColor fragColor
            out vec4 fragColor;
            vec4 linearToOutputTexel(vec4 c){return c;}`}
          ${expand(vertex ? shader.vertexShader : shader.fragmentShader).replace(/\bNUM_\w+\b/g, '0')}
        `
        const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
        expect(result.status, result.stdout + result.stderr).toBe(0)
      }
    }
  })
