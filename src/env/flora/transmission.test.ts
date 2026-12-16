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

it('concentrates transmission toward the sun and wraps past grazing incidence', () => {
  const light = new Function('incidence', 'towardSun', 'smoothstep', 'max',
    transmission.slice(transmission.indexOf('{') + 1, transmission.lastIndexOf('}')).replaceAll('float ', 'const '))
  const beam = (n: number, v: number) => light(n, v, smooth, Math.max)
  expect(beam(1, -1)).toBe(0)
  expect(beam(0, -1)).toBeGreaterThan(0)
  expect(beam(-1, 1)).toBeGreaterThan(3 * beam(-1, 0.6))
  expect(beam(-1, 1)).toBeGreaterThan(beam(0, 1))
})

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['branches', 'ground', 'crowns', 'brush'])('compiles weather-patched %s with directional light and atlas UVs', kind => {
    const scene = new T.Scene()
    weather(scene, new T.Texture()).system.update(new T.PerspectiveCamera())
    const time = { value: 0 }, map = new T.CanvasTexture({} as HTMLCanvasElement)
    const material = kind === 'crowns' ? crownsMaterial(map, time, time)
      : kind === 'brush' ? understory(map, map)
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
