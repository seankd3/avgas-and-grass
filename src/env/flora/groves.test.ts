// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import * as land from '../../land'
import * as habitat from '../ecology'
import { weather } from '../weather'
import { distantRoots, groveLimit, tileGroves, treelineMaterial } from '../treeline'
import { groveAtlas } from './groves'

afterEach(() => vi.restoreAllMocks())

it('bakes overlapping crowns, distinct elevated silhouettes and normalized relief in every cell', () => {
  const { map, relief } = groveAtlas()
  const rgba = map.image.data!, shape = relief.image.data!
  expect(map.generateMipmaps && relief.generateMipmaps).toBe(true)
  for (let id = 0; id < 16; id++) {
    let changed = 0
    for (let face = 0; face < 2; face++) {
      let area = 0, maxNormal = 0, low = 255, high = 0
      const tops = new Array<number>(128).fill(0)
      for (let b = 0; b < 128; b++) for (let a = 0; a < 128; a++) {
        const p = 4 * (((face * 2 + (id >> 3)) * 128 + b) * 1024 + id % 8 * 128 + a)
        if (face && rgba[p + 3] !== rgba[p + 3 - 1024 * 256 * 4]) changed++
        if (!rgba[p + 3]) continue
        area++
        tops[a] = b
        maxNormal = Math.max(maxNormal, Math.hypot(shape[p] / 127.5 - 1, shape[p + 1] / 127.5 - 1))
        low = Math.min(low, shape[p + 3])
        high = Math.max(high, shape[p + 3])
      }
      expect(area).toBeGreaterThan(1000)
      expect(maxNormal).toBeLessThan(1.012)
      expect(low).toBeGreaterThan(0)
      expect(high - low).toBeGreaterThan(70)
      if (!face) {
        const peaks = tops.filter((h, i) => h > tops[i - 1] && h >= tops[i + 1])
        expect(new Set(peaks).size).toBeGreaterThanOrEqual(3)
      }
    }
    expect(changed).toBeGreaterThan(400)
  }
  map.dispose()
  relief.dispose()
})

it('favours forest edges, burn margins, crests and banks over uniform interior', () => {
  const site = { ...habitat.ecology(0, 0), canopy: 1, burn: 0, alder: 0, willow: 0 }
  const height = vi.spyOn(land, 'altitude').mockReturnValue(50)
  const bank = vi.spyOn(land, 'bank').mockReturnValue(200)
  const ecology = vi.spyOn(habitat, 'ecology').mockReturnValue(site)
  const count = () => distantRoots(0, 0).roots.filter((u, i) => i % 3 === 0 && u >= 448 && u < 512).length
  const flat = count()
  expect(flat).toBeGreaterThan(0)
  ecology.mockImplementation(x => x >= 512 ? { ...site, canopy: 0 } : site)
  expect(count()).toBeGreaterThan(flat * 1.5)
  ecology.mockImplementation(x => x >= 512 ? { ...site, burn: 1 } : site)
  expect(count()).toBeGreaterThan(flat * 1.5)
  ecology.mockReturnValue(site)
  height.mockImplementation(x => x >= 448 && x < 512 ? 65 : 50)
  expect(count()).toBeGreaterThan(flat * 1.5)
  height.mockReturnValue(50)
  bank.mockReturnValue(22)
  expect(count()).toBeGreaterThan(flat * 1.5)
  expect(distantRoots(0, 0).trees).toHaveLength(2 * groveLimit)
  bank.mockReturnValue(-1)
  expect(distantRoots(0, 0).trees).toHaveLength(0)
  bank.mockReturnValue(200)
  height.mockReturnValue(500)
  expect(distantRoots(0, 0).trees).toHaveLength(0)
})

it('keeps stable, bounded quadrants clear of water, strips and barren land', () => {
  const group = tileGroves(0, -2048)
  expect(group).toEqual(tileGroves(0, -2048))
  expect(group.roots.length).toBeGreaterThan(30)
  expect(group.roots.length).toBeLessThanOrEqual(4 * 3 * groveLimit)
  for (let i = 0; i < group.roots.length; i += 3) {
    const [x, y, z] = group.roots.subarray(i, i + 3)
    expect(y > 2.4 && y < 425 && land.bank(x, z) > 5).toBe(true)
    expect(land.approach(x, z) || land.apron(x, z) < 12 || land.barren(x, z)).toBe(false)
  }
})

function program() {
  const scene = new T.Scene()
  const material = treelineMaterial()
  const points = new T.Points(new T.BufferGeometry(), material)
  weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
  scene.add(points)
  const shader = { ...T.ShaderLib.points, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  points.geometry.dispose()
  return { material, shader }
}

it('releases both owned textures exactly once on material disposal', () => {
  const { material, shader } = program()
  const map = vi.spyOn(shader.uniforms.groveColor.value, 'dispose')
  const relief = vi.spyOn(shader.uniforms.groveRelief.value, 'dispose')
  material.dispose()
  material.dispose()
  expect(map).toHaveBeenCalledTimes(1)
  expect(relief).toHaveBeenCalledTimes(1)
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['vert', 'frag'])('compiles the weather-patched grove %s shader in GLSL ES 3.00', stage => {
    const { shader, material } = program()
    material.dispose()
    expect(shader.fragmentShader).toContain('foliageSnow')
    const vertex = stage === 'vert'
    const input = `#version 300 es
      precision highp float;
      precision highp int;
      #define USE_SIZEATTENUATION
      #define varying ${vertex ? 'out' : 'in'}
      #define attribute in
      #define texture2D texture
      #define average threeAverage
      #define gl_FragColor fragColor
      uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
      uniform vec3 cameraPosition;
      uniform bool isOrthographic;
      ${vertex ? 'in vec3 position;' : 'out vec4 fragColor;'}
      vec4 linearToOutputTexel(vec4 value){ return value; }
      ${expand(vertex ? shader.vertexShader : shader.fragmentShader).replace(/\bNUM_\w+\b/g, '0')}
    `
    const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  })
