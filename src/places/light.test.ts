// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { lighting } from './light'
import { siding } from './materials'

function program(material: T.Material) {
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('fades window, porch and pendant lighting together through twilight, even without the career office', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const material = siding(), trim = new T.MeshStandardMaterial()
  const update = lighting(scene, material, trim, new T.Texture())
  for (const m of [material, trim]) expect(program(m).uniforms.afterDark).toBe(update.afterDark)
  const read = (hour: number) => {
    system.clock.setTime(hour)
    system.update(camera)
    update()
    return update.afterDark.value
  }
  expect(read(14)).toBe(0)
  const dusk = Array.from({ length: 49 }, (_, i) => read(18 + i / 6))
  expect(dusk.filter(v => v > 0 && v < 1).length).toBeGreaterThan(5)
  expect(dusk).toEqual([...dusk].sort((a, b) => a - b))
  expect(dusk.at(-1)).toBe(1)
  const office = new T.Group(), porch = new T.PointLight()
  office.name = 'career-office'
  const desk = new T.Mesh(new T.SphereGeometry(), new T.MeshStandardMaterial({ emissive: 0xffc070 }))
  desk.position.x = -0.8
  office.add(porch, desk)
  scene.add(office)
  expect(read(26)).toBe(1)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([true, 7, 2])
  expect(read(38)).toBe(0)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([false, 0, 0])
  desk.geometry.dispose()
  desk.material.dispose()
  material.dispose()
  trim.dispose()
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)
  .each(['material', 'trim'])('compiles the weather-patched %s program in GLSL ES 3.00', variant => {
    const scene = new T.Scene()
    const { system } = weather(scene, new T.Texture())
    const material = siding(), trim = new T.MeshStandardMaterial()
    lighting(scene, material, trim, new T.Texture())
    const mapped = variant === 'material'
    const m = mapped ? material : trim
    scene.add(new T.Mesh(new T.BufferGeometry(), m))
    system.update(new T.PerspectiveCamera())
    const shader = program(m)
    expect(shader.fragmentShader).toContain('wxIntegrate')
    expect(shader.fragmentShader).toContain('pendantGlow')
    for (const stage of ['vert', 'frag']) {
      const vertex = stage === 'vert'
      const input = `#version 300 es
        precision highp float;
        precision highp int;
        #define texture2D texture
        #define average threeAverage
        #define varying ${vertex ? 'out' : 'in'}
        #define attribute in
        #define USE_COLOR
        ${mapped ? `#define USE_MAP
          #define MAP_UV uv
          #define USE_NORMALMAP
          #define USE_NORMALMAP_TANGENTSPACE
          #define NORMALMAP_UV uv
          #define USE_METALNESSMAP
          #define METALNESSMAP_UV uv
          #define USE_ROUGHNESSMAP
          #define ROUGHNESSMAP_UV uv` : `#define USE_INSTANCING
          #define USE_INSTANCING_COLOR`}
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
          .replace(/\bNUM_(DIR|HEMI|POINT)_LIGHTS\b/g, '1')
          .replace(/\bNUM_\w+\b/g, '0')}`
      const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
      expect(result.status, `${stage}: ${result.stdout}${result.stderr}`).toBe(0)
    }
    material.dispose()
    trim.dispose()
  })
