// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { branchMaterial, crownsMaterial } from '../forest'
import { understory } from '../understory'
import { weather } from '../weather'
import { transmission } from './transmission'
import { smooth } from '../../land'

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

const light = new Function('incidence', 'towardSun', 'smoothstep', 'max',
  transmission.slice(transmission.indexOf('{') + 1, transmission.lastIndexOf('}')).replaceAll('float ', 'const '))
const beam = (n: number, v: number) => light(n, v, smooth, Math.max)

it('concentrates transmission toward the sun and wraps past grazing incidence', () => {
  expect(beam(1, -1)).toBe(0)
  expect(beam(0, -1)).toBeGreaterThan(0)
  expect(beam(-1, 1)).toBeGreaterThan(3 * beam(-1, 0.6))
  expect(beam(-1, 1)).toBeGreaterThan(beam(0, 1))
})

it('clears a spray at the eye while keeping the trunk solid and the next branch intact', () => {
  const map = new T.CanvasTexture({} as HTMLCanvasElement)
  const mat = branchMaterial({ map }, { value: 0 })
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mat.onBeforeCompile(shader, {} as T.WebGLRenderer)
  const source = shader.fragmentShader
  const near = source.match(/spray\s*\*=\s*smoothstep\([^;]*range2\);/)![0]
  const coverage = source.match(/diffuseColor\.a\s*\*=\s*sprig\.a[^;]*spray[^;]*;/)![0]
  const alpha = new Function('smoothstep', 'leaf', 'range2', `
    let spray = 1
    const diffuseColor = {a:1}, sprig = {a:1}, fadeAlpha = 1
    const step = (a,x) => Number(x>=a), mix = (a,b,t) => a + (b-a)*t
    ${near}
    ${coverage}
    return diffuseColor.a
  `)
  expect(alpha(smooth, 0, .1 ** 2)).toBe(1)
  expect(alpha(smooth, 1, .1 ** 2)).toBe(0)
  expect(alpha(smooth, 1, .55 ** 2)).toBeGreaterThan(0)
  expect(alpha(smooth, 1, .55 ** 2)).toBeLessThan(1)
  expect(alpha(smooth, 1, 1)).toBe(1)
  mat.dispose()
  map.dispose()
})

it('sharpens alpha-to-coverage with screen-space derivatives on branches and crowns without positive mip bias', () => {
  const map = new T.CanvasTexture({} as HTMLCanvasElement)
  const time = { value: 0 }
  const branches = branchMaterial({ map }, time)
  const crowns = crownsMaterial({ color: map, relief: map, oblique: { color: map, relief: map } }, time, time, undefined, undefined, { value: map })
  const branchShader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  const crownShader = { ...T.ShaderLib.basic, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  branches.onBeforeCompile(branchShader, {} as T.WebGLRenderer)
  crowns.onBeforeCompile(crownShader, {} as T.WebGLRenderer)
  expect(branchShader.fragmentShader).toContain('fwidth(sprig.a)')
  expect(branchShader.fragmentShader).not.toContain('texture2D(map,vMapUv,.32)')
  expect(crownShader.fragmentShader).toContain('fwidth(rawAlpha)')
  expect(crownShader.vertexShader).toContain('textureLod(treeShade,root.xz/')
  branches.dispose()
  crowns.dispose()
  map.dispose()
})

it('dims brush and hardwood transmission with the direct beam under a full deck', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const map = new T.Texture(), time = { value: 0 }
  const cards = [understory(map, map, { value: new T.DataArrayTexture() }), crownsMaterial({ color: map, relief: map, oblique: { color: map, relief: map } }, time, time)]
  for (const mat of cards) scene.add(new T.Mesh(new T.BufferGeometry(), mat))
  system.clock.setTime(14)
  system.conditions.cover = 0
  system.update(camera)
  const shaders = cards.map(mat => {
    const shader = { ...T.ShaderLib.basic, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    mat.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.vertexShader).toContain('leafGlow')
    expect(shader.fragmentShader).toContain('#define LEAF_TRANSMISSION')
    expect(shader.fragmentShader).toContain('float cloud = wxDirect(cameraPosition+wxRay);')
    expect(shader.fragmentShader).toContain('leafGlow * wxSolar * cloud')
    return shader
  })
  // Look directly through a fully lit brush tip toward the 14:00 sun.
  const redBoost = (solar: number, cloud: number) => 0.89 * beam(system.clock.sun.y, 1) * solar * cloud
  const clear = redBoost(shaders[0].uniforms.wxSolar.value, 1)
  expect(clear).toBeCloseTo(0.2848)
  system.conditions.cover = 1
  system.update(camera)
  for (const shader of shaders) {
    const solar = shader.uniforms.wxSolar.value
    expect(solar).toBeCloseTo(system.sun.intensity * system.sun.color.r / 3)
    expect(redBoost(solar, 0.26)).toBeLessThan(clear * 0.01)
  }
  system.clock.setTime(19)
  system.conditions.cover = 0
  system.update(camera)
  expect(shaders[1].uniforms.wxSolar.value).toBeGreaterThan(0.8)
})

it('shares the streaming cliff relief and moving sun with the same ground material', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const map = new T.Texture(), normal = { value: new T.DataArrayTexture() }
  const mat = understory(map, map, normal)
  scene.add(new T.Mesh(new T.BufferGeometry(), mat))
  system.clock.setTime(8.25)
  system.update(camera)
  const shader = { ...T.ShaderLib.basic, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  mat.onBeforeCompile(shader, {} as T.WebGLRenderer)
  const morning = shader.uniforms.wxSun.value.clone()
  const loaded = new T.DataArrayTexture()
  normal.value = loaded
  system.clock.setTime(14)
  system.update(camera)
  expect(shader.uniforms.pbrNormal.value).toBe(loaded)
  expect(shader.uniforms.wxSun.value).toBe(system.clock.sun)
  expect(morning.dot(system.clock.sun)).toBeLessThan(.9)
  expect(shader.fragmentShader).toContain('dot(face,wxSun)')
  expect(shader.fragmentShader).toContain('triDetailPbr(wPos/scale')
})

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['branches', 'ground', 'crowns', 'brush'])('compiles weather-patched %s with directional light and atlas UVs', kind => {
    const scene = new T.Scene()
    weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
    const time = { value: 0 }, map = new T.CanvasTexture({} as HTMLCanvasElement)
    const material = kind === 'crowns' ? crownsMaterial({ color: map, relief: map, oblique: { color: map, relief: map } }, time, time, undefined, undefined, { value: map })
      : kind === 'brush' ? understory(map, map, { value: new T.DataArrayTexture() })
      : branchMaterial({ map }, time, kind === 'ground' ? map : undefined)
    const mesh = new T.Mesh(new T.BufferGeometry(), material)
    scene.add(mesh)
    const base = material instanceof T.MeshLambertMaterial ? T.ShaderLib.lambert : T.ShaderLib.basic
    const shader = { ...base, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.fragmentShader).toContain('foliageSnow')
    expect(shader.vertexShader + shader.fragmentShader).toContain('leafTransmission')
    for (const stage of ['vert', 'frag']) {
      const vertex = stage === 'vert'
      const input = `#version 300 es
        precision highp float;
        precision highp int;
        #define texture2D texture
        #define average threeAverage
        #define USE_MAP
        #define MAP_UV uv
        #define DOUBLE_SIDED
        #define varying ${vertex ? 'out' : 'in'}
        #define attribute in
        ${kind === 'brush' ? '' : '#define USE_INSTANCING'}
        ${kind === 'crowns' ? '#define USE_INSTANCING_COLOR' : '#define USE_COLOR'}
        ${vertex && kind === 'crowns' ? '#define TEMPORAL_COVERAGE\nuniform vec3 taaEye;' : ''}
        uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
        uniform mat3 normalMatrix;
        uniform vec3 cameraPosition;
        uniform bool isOrthographic;
        ${vertex ? `in vec3 position, normal, color, instanceColor;
          in vec2 uv;
          in mat4 instanceMatrix;` : `#define gl_FragColor fragColor
          out vec4 fragColor;
          vec4 linearToOutputTexel(vec4 c){return c;}`}
        ${expand(vertex ? shader.vertexShader : shader.fragmentShader)
          .replace(/\bNUM_(DIR|HEMI)_LIGHTS\b/g, '1').replace(/\bNUM_\w+\b/g, '0')}
      `
      const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
      expect(result.status, stage + result.stdout + result.stderr).toBe(0)
    }
    mesh.geometry.dispose()
    material.dispose()
    map.dispose()
  })
