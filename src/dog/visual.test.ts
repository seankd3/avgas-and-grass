// @ts-ignore The browser project omits Node typings. Only this offline shader test uses the compiler.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { skull } from './anatomy'
import { undercoat } from './coat'
import { dogModel } from './model'

it('fits the original single skinned draw and triangle budget with 16-bit indices', () => {
  const dog = dogModel()
  const { geometry, skeleton, material } = dog.mesh
  expect(skeleton.bones).toHaveLength(31)
  expect(geometry.groups).toHaveLength(0)
  expect(geometry.index!.array).toBeInstanceOf(Uint16Array)
  expect(geometry.index!.count / 3).toBeLessThanOrEqual(42905)
  for (const map of [material.map, material.normalMap, material.roughnessMap]) {
    expect(map!.image).toMatchObject({ width: 128, height: 128 })
  }
  dog.dispose()
})

it('leaves the pupil and iris clear of guard hairs and eyelids from front and three-quarter views', () => {
  const geometry = skull().geometry()
  const head = new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide }))
  const { surface } = geometry.attributes
  for (const side of [-1, 1]) {
    for (const angle of [0, 1.05]) {
      const view = new T.Vector3(side * Math.sin(angle), 0.22, Math.cos(angle)).normalize()
      for (const offset of [-0.006, 0, 0.006]) {
        const point = new T.Vector3(side * (0.054 + offset), 0.016, 0.093 - 0.47 * offset)
        const ray = new T.Raycaster(point.addScaledVector(view, 0.3), view.clone().negate())
        const hit = ray.intersectObject(head)[0].face!
        expect(Math.min(...[hit.a, hit.b, hit.c].map(i => surface.getX(i)))).toBeGreaterThan(0.9)
      }
    }
  }
  geometry.dispose()
  head.material.dispose()
})

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[key]))
}

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)(
  'compiles the skinned coat, wet nose and clear cornea in GLSL ES 3.00', () => {
    const coat = undercoat()
    const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    coat.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.uniforms.dogWeather.value).toBe(coat.exposure)
    for (const stage of ['vert', 'frag']) {
      const vertex = stage === 'vert'
      const source = expand(vertex ? shader.vertexShader : shader.fragmentShader)
      const input = `#version 300 es
        precision highp float;
        precision highp int;
        #define texture2D texture
        #define average threeAverage
        #define USE_SKINNING
        #define DOUBLE_SIDED
        #define USE_COLOR
        #define USE_MAP
        #define USE_NORMALMAP
        #define USE_NORMALMAP_TANGENTSPACE
        #define USE_ROUGHNESSMAP
        #define MAP_UV uv
        #define NORMALMAP_UV uv
        #define ROUGHNESSMAP_UV uv
        #define varying ${vertex ? 'out' : 'in'}
        #define attribute in
        uniform mat4 viewMatrix, modelMatrix, modelViewMatrix, projectionMatrix;
        uniform mat3 normalMatrix;
        uniform vec3 cameraPosition;
        uniform bool isOrthographic;
        ${vertex ? `in vec3 position, normal, color;
          in vec2 uv;
          in vec4 skinIndex, skinWeight;` : `#define gl_FragColor fragColor
          out vec4 fragColor;
          vec4 linearToOutputTexel(vec4 c){return c;}`}
        ${source.replace(/\bNUM_(DIR_LIGHTS|HEMI_LIGHTS)\b/g, '1').replace(/\bNUM_\w+\b/g, '0')}`
      const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
      expect(result.status, stage + result.stdout + result.stderr).toBe(0)
    }
    coat.dispose()
  },
)
