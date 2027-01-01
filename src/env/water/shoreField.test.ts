import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, validate } from '../../../tests/shaderProbe'
import { approach, bank, surveyAltitude } from '../../land'
import { townGap } from '../../clearings'
import { inland, wayGap } from '../../worldsim'
import { shoreField, shorePlot, type Plot } from './shoreField'
import { barnacleTop, cragginess, lichenTop, tideBands, weedTop } from './tideline'

const white = { value: new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1) }

// Plots on the coast of the home land, sorted into rock and beach. Logs are rare, so it takes a few hundred to compare.
const rocky: Plot[] = [], sandy: Plot[] = []
let shoreAt: [number, number] | undefined
for (let i = -1300; i < 1300; i += 3) for (let j = -1300; j < 1300; j += 3) {
  const x = i * 16 + 8, z = j * 16 + 8, d = bank(x, z)
  if (d < 0 || d > 14 || townGap(x, z) < 60) continue
  const crag = cragginess(x, z)
  if (crag > 0.9) {
    rocky.push(shorePlot(i, j))
    shoreAt ??= [x, z]
  } else if (crag < 0.1) sandy.push(shorePlot(i, j))
}
const mean = (plots: Plot[], of: (p: Plot) => number) => plots.reduce((sum, p) => sum + of(p), 0) / plots.length

it('lays ledges under steep land and drift logs on the beaches', () => {
  expect(rocky.length).toBeGreaterThan(20)
  expect(sandy.length).toBeGreaterThan(20)
  const ledges = (p: Plot) => p.stones.filter(s => s.size > 1.3).length
  expect(mean(rocky, ledges)).toBeGreaterThan(4 * mean(sandy, ledges))
  for (const plots of [rocky, sandy]) expect(mean(plots, p => p.stones.filter(s => s.size < 0.3).length)).toBeGreaterThan(1)
  expect(mean(sandy, p => p.logs.length)).toBeGreaterThan(1.3 * mean(rocky, p => p.logs.length))
})

it('keeps clear of roads, moorings and streams, and lays the logs above the water', () => {
  let logs = 0
  for (const { stones, logs: wood } of [...rocky, ...sandy]) {
    for (const s of stones) {
      expect(approach(s.x, s.z)).toBe(false)
      expect(inland(s.x, s.z)).toBe(0)
      expect(wayGap(s.x, s.z)).toBeGreaterThan(s.size)
      expect(townGap(s.x, s.z)).toBeGreaterThan(s.size)
      expect(s.proud).toBeLessThan(0.9)
    }
    for (const l of wood) {
      logs++
      expect(surveyAltitude(l.x, l.z)).toBeGreaterThan(0.5)
      expect(Math.abs(l.y - surveyAltitude(l.x, l.z))).toBeLessThan(0.6)
    }
  }
  expect(logs).toBeGreaterThan(5)
})

it('is the same on every visit and never draws more shapes than it has meshes', () => {
  const [x, z] = shoreAt!, scene = new T.Scene(), field = shoreField(scene, { albedo: white, normal: white })
  const draw = () => {
    const eye = new T.Vector3(x, 2, z)
    for (let k = 0; k < 9000 && (k === 0 || field.pending()); k++) field(eye)
    expect(field.pending()).toBe(false)
    return (scene.children as T.InstancedMesh[]).map(m => [m.count, ...m.instanceMatrix.array.slice(0, 16)])
  }
  const first = draw()
  expect(first.reduce((sum, m) => sum + m[0], 0)).toBeGreaterThan(100)
  field(new T.Vector3(x, 5000, z))
  expect((scene.children as T.InstancedMesh[]).every(m => !m.visible)).toBe(true)
  expect(draw()).toEqual(first)
  field.dispose()
  expect(scene.children.length).toBe(0)
})

it('stacks the marks of the tide in order', () => {
  expect(weedTop).toBeLessThan(barnacleTop)
  expect(barnacleTop).toBeLessThan(lichenTop)
  // Each level is claimed once, however soft the edges.
  expect(tideBands).toContain('vec4(1.-over.x,over.x-over.y,over.y-over.z,over.z)')
})

it.runIf(canCompile)('compiles the stones and the logs', () => {
  const scene = new T.Scene(), field = shoreField(scene, { albedo: white, normal: white })
  const defines = `
    #define USE_INSTANCING
    #define USE_INSTANCING_COLOR
    #define NUM_DIR_LIGHTS 1
    #define NUM_HEMI_LIGHTS 1
    #define NUM_SPOT_LIGHTS 0
    #define NUM_DIR_LIGHT_SHADOWS 0
  `
  for (const material of new Set((scene.children as T.InstancedMesh[]).map(m => m.material as T.Material))) {
    const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    material.onBeforeCompile(shader, {} as T.WebGLRenderer)
    validate(shader.vertexShader, `${defines}\nin mat4 instanceMatrix; in vec3 instanceColor;`, 'vert')
    validate(shader.fragmentShader, defines)
  }
  field.dispose()
})
