import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, validate } from '../../tests/shaderProbe'
import { weather } from '../env/weather'
import { loaded } from '../env/snowCover'
import { cloth, skinned } from './finish'
import { flap, flapGeometry, outline, squat } from './wreck'

const compile = (m: T.Material, lib: { fragmentShader: string; vertexShader: string } = T.ShaderLib.physical) => {
  const shader = { ...lib, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  m.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('keeps the snow, the rain and the damage on every paint made from a skin, each once', () => {
  const linen = loaded(new T.MeshPhysicalMaterial({ clearcoat: 1, side: T.DoubleSide }))
  linen.name = cloth
  const wing = skinned(skinned(linen).clone()), side = skinned(linen.clone(), true), metal = skinned(loaded(new T.MeshPhysicalMaterial({ clearcoat: 1 })))
  for (const paint of [wing, side, side.clone(), metal]) {
    const { fragmentShader } = compile(paint)
    for (const once of ['uniform float wxLoad;', 'uniform float wxClock;', 'uniform int wreckDents'])
      expect(fragmentShader.split(once), once).toHaveLength(2)
  }
  expect(compile(wing).fragmentShader).toContain('discard;')
  expect(side.customProgramCacheKey()).toBe(side.clone().customProgramCacheKey())
  expect(new Set([wing, side, metal].map((m) => m.customProgramCacheKey())).size).toBe(3)

  const scene = new T.Scene(), { system } = weather(scene, new T.Texture()), cub = new T.Group()
  cub.userData.aircraft = true
  for (const m of [wing, side, metal]) cub.add(new T.Mesh(undefined, m))
  scene.add(cub)
  system.update(new T.PerspectiveCamera())
  if (canCompile)
    for (const m of [wing, side, metal])
      validate(compile(m).fragmentShader, '#define NUM_DIR_LIGHTS 1\n#define NUM_SPOT_LIGHTS 0\n#define NUM_HEMI_LIGHTS 1\n#define NUM_DIR_LIGHT_SHADOWS 0\n#define STANDARD\n#define PHYSICAL\n#define USE_CLEARCOAT\n#define DOUBLE_SIDED\n')
})

it('cuts the torn flap from the shape of its own hole', () => {
  const g = flapGeometry(), size = 0.4
  for (let n = 0; n < 12; n++) {
    const hinge = flap(g, size, n, (x, y) => [x, y]), { uv, position, normal } = g.attributes
    let widest = 0, outside = 0
    for (let i = 0; i < uv.count; i++) {
      // The paint's place is where that bit of cloth lay in the skin.
      const x = uv.getX(i), y = uv.getY(i), r = Math.hypot(x, y / squat)
      if (r > outline(Math.atan2(y / squat, x), n) * size + 0.01) outside++ // a deep notch in the rim is bridged
      widest = Math.max(widest, Math.abs(x))
      if (y === hinge) expect(Math.abs(position.getZ(i))).toBeLessThan(0.01)
      expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 4)
    }
    expect(outside).toBeLessThan(uv.count * 0.1)
    expect(widest).toBeGreaterThan(0.3 * size)
  }
})
