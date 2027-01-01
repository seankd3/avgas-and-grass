import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, validate } from '../../tests/shaderProbe'
import { weather } from '../env/weather'
import { loaded } from '../env/snowCover'
import { cloth, mirrored, skinned } from './finish'
import { section } from './planform'
import { bones, flap, flapGeometry, mashed, outline, squat } from './wreck'

const compile = (m: T.Material, lib: { fragmentShader: string; vertexShader: string } = T.ShaderLib.physical) => {
  const shader = { ...lib, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  m.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

it('keeps the snow, the rain and the damage on every paint made from a skin, each once', () => {
  const linen = mirrored(loaded(new T.MeshPhysicalMaterial({ clearcoat: 1, side: T.DoubleSide })))
  linen.name = cloth
  const wing = skinned(skinned(linen).clone()), side = skinned(linen.clone(), true), metal = skinned(mirrored(loaded(new T.MeshPhysicalMaterial({ clearcoat: 1 }))))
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

it('keeps the frame inside the cloth, built and mashed', () => {
  const p = new T.Vector3(), by = new T.Vector3()
  for (const [first, last] of [[5, 11], [12, 15]]) for (const depth of [0, 0.3]) {
    const { position } = bones(1, first, last).attributes
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i)
      p.add(mashed(p.x, p.y, p.z, depth, by.set(0, 0, 0)))
      const a = section(p.x, 0, 1, false).z, t = (p.z - a) / (section(p.x, 1, 1, false).z - a)
      expect(p.y).toBeLessThan(section(p.x, t, 1, false).y)
      expect(p.y).toBeGreaterThan(section(p.x, t, -1, false).y)
    }
  }
})
