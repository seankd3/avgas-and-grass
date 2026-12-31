// @ts-ignore Browser project excludes Node typings. Only the offline compiler uses this import.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect } from 'vitest'

export const canCompile = spawnSync('glslangValidator', ['--version']).error === undefined

function expand(source: string): string {
  return source.replace(/#include <(\w+)>/g, (_, key: keyof typeof T.ShaderChunk) => expand(T.ShaderChunk[key]))
}

/** Compiles a fragment or vertex shader as WebGL2 would. */
export function validate(source: string, defines = '', stage: 'frag' | 'vert' = 'frag') {
  const expanded = expand(source)
    .replace(/#pragma unroll_loop_start\s*for\s*\(\s*int i = 0; i < (\w+); i \+\+\s*\)\s*\{([\s\S]*?)\}\s*#pragma unroll_loop_end/g,
      (_, _count, body: string) => `{ ${body.replaceAll('[ i ]', '[ 0 ]').replaceAll('UNROLLED_LOOP_INDEX', '0')} }`)
  const vertex = stage === 'vert'
  const input = `#version 300 es
    precision highp float;
    precision highp int;
    precision highp sampler2DShadow;
    #define varying ${vertex ? 'out' : 'in'}
    ${vertex ? '#define attribute in' : ''}
    #define texture2D texture
    #define average threeAverage
    ${defines}
    ${vertex ? 'in vec3 position, normal; in vec2 uv; uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix; uniform mat3 normalMatrix;' : '#define gl_FragColor fragColor\n    layout(location=0) out vec4 fragColor;'}
    uniform mat4 viewMatrix;
    uniform vec3 cameraPosition;
    uniform bool isOrthographic;
    vec4 linearToOutputTexel(vec4 value){ return value; }
    ${expanded.replace(/\bNUM_(?!DIR_LIGHTS\b|SPOT_LIGHTS\b|HEMI_LIGHTS\b|DIR_LIGHT_SHADOWS\b)\w+\b/g, '0')}
  `
  const result = spawnSync('glslangValidator', ['--stdin', '-S', stage], { input, encoding: 'utf8' })
  expect(result.status, result.stdout + result.stderr).toBe(0)
}

// Runs a small GLSL function from the shipped shader text in plain JavaScript, so a test can hold
// the picture to the physics. Vector arithmetic in it must be written out by component.
const math = {
  mix: (a: number, b: number, t: number) => a + (b - a) * t,
  clamp: (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)),
  smoothstep(a: number, b: number, x: number) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  },
  max: Math.max, min: Math.min, floor: Math.floor, fract: (x: number) => x - Math.floor(x), exp: Math.exp, sqrt: Math.sqrt, pow: Math.pow, log2: Math.log2, sin: Math.sin,
  vec2: (x: number, y: number) => ({ x, y }),
  abs: (v: any) => (typeof v === 'number' ? Math.abs(v) : { x: Math.abs(v.x), y: Math.abs(v.y) }),
}

/** `source`'s function `name`. `globals` supplies its uniforms and any functions it calls. */
export function shaderFunction(source: string, name: string, globals: Record<string, unknown> = {}) {
  const start = source.search(new RegExp(`(float|vec2)\\s+${name}\\s*\\(`))
  if (start < 0) throw new Error(`No shader function ${name}`)
  const open = source.indexOf('{', start)
  let end = open, depth = 0
  do {
    if (source[end] === '{') depth++
    if (source[end] === '}') depth--
    end++
  } while (depth)
  const args = source.slice(source.indexOf('(', start) + 1, source.lastIndexOf(')', open))
    .split(',').map(a => a.trim().split(/\s+/).pop()!)
  const body = source.slice(open + 1, end - 1)
    .replace(/\/\/.*$/gm, '')
    .replace(/\b(float|int|vec2|vec3|vec4) (?=[a-zA-Z_]\w*\s*[=;,])/g, 'let ')
  const known = { ...math, ...globals }
  return new Function(...Object.keys(known), `return function(${args.join(',')}){${body}}`)(...Object.values(known)) as
    (...values: any[]) => any
}
