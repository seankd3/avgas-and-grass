import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { weather } from '../env/weather'
import { Atmosphere } from './atmosphere'
import { wetFilm } from './wetSurface'

const film = shaderFunction(wetFilm, 'wxFilm'), tone = shaderFunction(wetFilm, 'wxWetTone'), rough = shaderFunction(wetFilm, 'wxWetRough')

it('darkens and polishes what the rain can reach, and never roughens it', () => {
  expect(film(0, 1, 0)).toBe(0)
  expect(film(1, 1, 0)).toBe(1)
  expect(film(1, 0, 0)).toBeGreaterThan(0.2) // walls get some
  expect(film(1, -1, 0)).toBe(0) // the underside of a wing stays dry
  expect(film(1, 1, 1)).toBe(0) // and so does the hangar floor
  expect(tone(1, 0)).toBeCloseTo(0.76)
  expect(tone(1, 1)).toBe(1) // bare metal has no colour to soak
  for (const r of [0.02, 0.1, 0.4, 0.9]) expect(rough(r, 1)).toBeLessThanOrEqual(r)
  expect(rough(0.9, 1)).toBeCloseTo(0.612)
})

it('dries over minutes after the rain stops', () => {
  const air = new Atmosphere(), p = { x: 0, y: 10, z: 0, speed: 0 }
  air.set('rain', 0)
  for (let i = 0; i < 60; i++) air.advance(1, p)
  const soaked = film(air.wetness, 1, 0)
  air.set('clear', 0)
  for (let i = 0; i < 180; i++) air.advance(1, p)
  const damp = film(air.wetness, 1, 0)
  for (let i = 0; i < 600; i++) air.advance(1, p)
  expect(soaked).toBeGreaterThan(0.95)
  expect(damp).toBeGreaterThan(0.2)
  expect(damp).toBeLessThan(soaked)
  expect(film(air.wetness, 1, 0)).toBeLessThan(0.02)
})

it('reaches boards, coats and the airplane through one hook and leaves leaves, glass panels and the cabin alone', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), { system } = weather(scene, new T.Texture())
  const board = new T.MeshStandardMaterial(), coat = new T.MeshLambertMaterial(), leaf = new T.MeshLambertMaterial({ alphaToCoverage: true })
  const skin = new T.MeshPhysicalMaterial({ clearcoat: 1 }), lining = new T.MeshStandardMaterial({ fog: false })
  const cub = new T.Group()
  cub.userData.aircraft = true
  cub.add(new T.Mesh(undefined, skin), new T.Mesh(undefined, lining))
  scene.add(new T.Mesh(undefined, board), new T.Mesh(undefined, coat), new T.Mesh(undefined, leaf), cub)
  system.update(camera)
  const compile = (m: T.Material, lib: { fragmentShader: string; vertexShader: string }) => {
    const shader = { ...lib, uniforms: {} } as T.WebGLProgramParametersWithUniforms
    m.onBeforeCompile(shader, {} as T.WebGLRenderer)
    return shader
  }
  const hook = 'diffuseColor.rgb*=wxWetTone('
  const wall = compile(board, T.ShaderLib.standard), person = compile(coat, T.ShaderLib.lambert), wing = compile(skin, T.ShaderLib.physical)
  for (const s of [wall, person, wing]) expect(s.fragmentShader.split(hook)).toHaveLength(2)
  expect(wing.fragmentShader).toContain('wxRoofed(wxAircraft)')
  expect(wall.uniforms.wxRoofs).toBe(system.shelters.uniforms.wxRoofs)
  expect(compile(leaf, T.ShaderLib.lambert).fragmentShader).not.toContain(hook)
  expect(compile(lining, T.ShaderLib.standard).fragmentShader).not.toContain(hook)
  if (!canCompile) return
  const lights = '#define NUM_DIR_LIGHTS 1\n#define NUM_SPOT_LIGHTS 0\n#define NUM_HEMI_LIGHTS 1\n#define NUM_DIR_LIGHT_SHADOWS 0\n'
  validate(wall.fragmentShader, lights + '#define STANDARD\n')
  validate(person.fragmentShader, lights)
  validate(wing.fragmentShader, lights + '#define STANDARD\n#define PHYSICAL\n#define USE_CLEARCOAT\n')
})
