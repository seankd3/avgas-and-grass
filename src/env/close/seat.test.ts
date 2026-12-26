import * as T from 'three'
import { expect, it } from 'vitest'
import { seat } from './seat'

const lifted = (material: T.Material, source: string) => {
  const shader = { uniforms: {}, vertexShader: source, fragmentShader: '' } as unknown as T.WebGLProgramParametersWithUniforms
  seat(material, 'instanceMatrix[3].xyz').onBeforeCompile(shader, undefined as never)
  return shader
}

it('lifts a shadow by as much as the thing that casts it, however far off the sun stands', () => {
  // three.js gives a depth material the sun's position as cameraPosition.
  const cast = lifted(new T.MeshDepthMaterial(), T.ShaderLib.depth.vertexShader)
  expect(cast.vertexShader).toContain('distance(closeEye,foot)')
  expect(cast.uniforms.closeEye.value).toBeInstanceOf(T.Vector3)
  expect(lifted(new T.MeshLambertMaterial(), T.ShaderLib.lambert.vertexShader).vertexShader).toContain('distance(cameraPosition,foot)')
})
