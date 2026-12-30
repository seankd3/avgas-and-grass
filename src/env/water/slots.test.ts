import * as T from 'three'
import { expect, it } from 'vitest'
import { glacialRiver } from '../river'
import { weather } from '../weather'

it('reads no more textures than every graphics card offers, weather included', () => {
  const scene = new T.Scene(), field = new T.Texture()
  scene.add(new T.DirectionalLight())
  weather(scene, field).system.update(new T.PerspectiveCamera())
  glacialRiver(scene, field, () => 0, false).createPool()
  let water: T.ShaderMaterial | undefined
  scene.traverse(o => {
    const m = (o as T.Mesh).material
    if (m instanceof T.ShaderMaterial && m.uniforms.windMap && m.uniforms.stageM) water = m
  })
  const shader = { uniforms: water!.uniforms, vertexShader: water!.vertexShader, fragmentShader: water!.fragmentShader }
  water!.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer)
  const source = shader.fragmentShader.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
  const names = [...source.matchAll(/uniform\s+(?:\w+p\s+)?sampler\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',').map(n => n.trim()))
  const used = new Set(names.filter(n => source.match(new RegExp(`\\b${n}\\b`, 'g'))!.length > 1))
  expect(used.has('wxCloudShadow') && used.has('seaLong')).toBe(true)
  // WebGL 2 promises sixteen in a fragment shader. The water uses them all.
  expect(used.size).toBeLessThanOrEqual(16)
})
