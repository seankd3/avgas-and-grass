// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { altitude, contactHeight, river, smooth, waterWidth } from '../../land'
import { loadRegion, signedInland } from '../../worldsim'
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
    for (let i = 0; i <= cells; i++) {
      expect(p.getY(i)).toBe(Math.fround(contactHeight(p.getX(i), 0)))
      if (i % 2 === 0) {
        const j = cells * row + (start - x) / 16 + i / 2
        expect(p.getY(i)).toBe(edge.getY(j))
      } else {
        const j = cells * row + (start - x) / 16 + (i - 1) / 2
        const coarseInterp = 0.5 * (edge.getY(j) + edge.getY(j + 1))
        expect(Number.isFinite(p.getY(i) - coarseInterp)).toBe(true)
      }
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
  const colorBlock = main.slice(main.indexOf('bool submerged ='), main.indexOf('diffuseColor.rgb = soil * shadeScale;'))
  expect(colorBlock).not.toMatch(/\btexture2D\(|\btexture\(/)
  expect(colorBlock).toContain('textureGrad(')
  const gravelFn = fragmentShader.slice(fragmentShader.indexOf('vec3 gravel('), fragmentShader.indexOf('vec4 drift('))
  expect(gravelFn).not.toContain('texture2D(')
  expect(gravelFn).toContain('textureGrad(')
})

it('refines raised freshwater tributaries whose terrain stays above sea level', async () => {
  await loadRegion(async (r, c) =>
    gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)), undefined, true)
  const tile = terrainPatch(8192, -6400, 128)
  const p = tile.attributes.position
  let minY = Infinity, minDepth = Infinity, maxDepth = -Infinity
  for (let i = 0; i < row * row; i++) {
    minY = Math.min(minY, p.getY(i))
    const d = signedInland(p.getX(i), p.getZ(i))
    minDepth = Math.min(minDepth, d)
    maxDepth = Math.max(maxDepth, d)
  }
  expect(minY).toBeGreaterThan(200)
  expect(minDepth).toBeLessThan(0)
  expect(maxDepth).toBeGreaterThan(0)
  const water = channelGeometry(tile, altitude)
  expect(water).toBeDefined()
  expect(mixedShore(p.array, 128)).toBe(true)
  water?.dispose()
  tile.dispose()
  // Purely dry high-elevation ridge remains unrefined.
  const dry = terrainPatch(8192, -6400, 128)
  const dp = dry.attributes.position
  for (let i = 0; i < dp.count; i++) dp.setXYZ(i, -12000 + (i % row) * 8, 400, -12000 + Math.floor(i / row) * 8)
  expect(mixedShore(dp.array, 128)).toBe(false)
  dry.dispose()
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
