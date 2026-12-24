// Helpers for shader tests: run a scalar GLSL function in JavaScript, and compile a patched
// material's shader with glslangValidator where it is installed.
import * as T from 'three'
// @ts-ignore The browser project has no Node typings. Only tests import this file.
import { spawnSync } from 'node:child_process'

const maths = {
  max: Math.max, min: Math.min, abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, pow: Math.pow, floor: Math.floor,
  clamp: (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)),
  mix: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  },
}

/** Functions of floats only, evaluated from their GLSL source, so a test reads the shader's own maths. */
export function scalars(source: string): Record<string, (...x: number[]) => number> {
  const names: string[] = []
  const js = source
    .replace(/\/\/.*$/gm, '')
    .replace(/\bfloat\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, name: string, args: string) => {
      names.push(name)
      return `function ${name}(${args.replace(/\bfloat\b/g, '')}) {`
    })
    .replace(/\bfloat\b/g, 'let')
  return new Function(...Object.keys(maths), `${js}; return {${names.join(',')}}`)(...Object.values(maths))
}

const expand = (source: string): string =>
  source.replace(/#include <(\w+)>/g, (_, name: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[name]))

export const hasCompiler = spawnSync('glslangValidator', ['--version']).error === undefined

/** Compile one stage as GLSL ES 3.00, as three.js would hand it over. Returns the errors, or ''. */
export function compile(source: string, stage: 'vert' | 'frag', defines = '') {
  const vertex = stage === 'vert'
  const input = `#version 300 es
    precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2DShadow;
    #define varying ${vertex ? 'out' : 'in'}
    #define attribute in
    #define texture2D texture
    #define average threeAverage
    #define gl_FragColor fragColor
    ${defines}
    uniform mat4 viewMatrix, modelViewMatrix, projectionMatrix, modelMatrix;
    uniform mat3 normalMatrix;
    uniform vec3 cameraPosition;
    uniform bool isOrthographic;
    ${vertex ? 'in vec3 position, normal, color; in vec2 uv;' : 'layout(location=0) out highp vec4 fragColor;'}
    #define toneMapping(c) c
    vec4 linearToOutputTexel(vec4 value){ return value; }
    ${expand(source).replace(/\bNUM_HEMI_LIGHTS\b/g, '1').replace(/\bNUM_\w+\b/g, '0')
      .replace(/#pragma unroll_loop_start[^]*?#pragma unroll_loop_end/g, '')}`
  const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
  return result.status === 0 ? '' : result.stdout + result.stderr
}

/** A standard material's shader after its onBeforeCompile hooks have run. */
export function programOf(material: T.Material) {
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}
