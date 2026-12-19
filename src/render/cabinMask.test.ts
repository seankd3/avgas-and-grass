// @ts-ignore Node typings are omitted from the browser project.
import { spawnSync } from 'node:child_process'
import * as T from 'three'
import { expect, it } from 'vitest'
import { cabinFar, cabinMask, cabinNear, maskDivisor, maskErodeRadius } from './cabinMask'
import { contactRadius } from './post/occlusion'
import { casterLayer } from './shadows'

function fixture() {
  const scene = new T.Scene()
  const aircraft = new T.Group()
  const caster = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial({ colorWrite: false }))
  caster.layers.set(casterLayer)
  aircraft.add(caster)
  scene.add(aircraft)
  const camera = new T.PerspectiveCamera(90, 1.6, .45, 17000)
  const mask = cabinMask(aircraft)!
  const calls: { kind: string; target: T.WebGLRenderTarget | null; near?: number; far?: number; layers?: number }[] = []
  let bound: T.WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true,
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => bound,
    setRenderTarget: (t: T.WebGLRenderTarget | null) => { bound = t },
    clearDepth: () => { calls.push({ kind: 'clearDepth', target: bound }) },
    render(obj: T.Object3D, cam: T.Camera) {
      if (obj === scene) {
        const p = cam as T.PerspectiveCamera
        calls.push({ kind: 'casters', target: bound, near: p.near, far: p.far, layers: p.layers.mask })
      } else {
        calls.push({ kind: 'quad', target: bound })
      }
    },
  } as unknown as T.WebGLRenderer
  return { scene, aircraft, camera, mask, renderer, calls }
}

it('returns undefined when aircraft has no casterLayer meshes', () => {
  expect(cabinMask(new T.Group())).toBeUndefined()
})

it('guarantees an eroded safety margin at least as wide as contactRadius after quantization', () => {
  // Worst-case partial-tile rasterization eats at most 1 coarse texel (maskDivisor px).
  const guaranteedMargin = (maskErodeRadius - 1) * maskDivisor
  expect(guaranteedMargin).toBeGreaterThanOrEqual(contactRadius)
})

it('renders casterLayer at 1/16 res, runs separable erosion, and restores all renderer state', () => {
  const { scene, camera, mask, renderer, calls } = fixture()
  const bg = new T.Color(0x112233)
  scene.background = bg
  expect(mask.mesh.material.colorWrite).toBe(false)
  expect(mask.mesh.material.depthTest).toBe(true)
  expect(mask.mesh.material.depthFunc).toBe(T.AlwaysDepth)
  expect(mask.mesh.material.depthWrite).toBe(true)
  expect(mask.mesh.renderOrder).toBe(-1)
  expect(mask.mesh.visible).toBe(false)

  // Tiny viewports cannot fit the eroded border and skip cleanly.
  expect(mask.prepare(renderer, scene, camera, new T.Vector3(0, 0, -1), 160, 100)).toBe(false)
  expect(calls).toHaveLength(0)

  const worldTarget = new T.WebGLRenderTarget(3456, 2160)
  renderer.setRenderTarget(worldTarget)
  expect(mask.prepare(renderer, scene, camera, new T.Vector3(0, 0, -1), 3456, 2160)).toBe(true)
  expect(calls.map(c => c.kind)).toEqual(['clearDepth', 'casters', 'quad', 'quad'])
  expect(calls[1].near).toBe(cabinNear)
  expect(calls[1].far).toBe(cabinFar)
  expect(calls[1].layers).toBe(1 << casterLayer)
  expect([calls[1].target!.width, calls[1].target!.height]).toEqual([216, 135])
  expect([calls[2].target!.width, calls[2].target!.height]).toEqual([216, 135])
  expect([calls[3].target!.width, calls[3].target!.height]).toEqual([216, 135])
  expect(renderer.getRenderTarget()).toBe(worldTarget)
  expect(renderer.autoClear).toBe(true)
  expect(renderer.shadowMap.autoUpdate).toBe(true)
  expect(scene.background).toBe(bg)
  expect(scene.matrixWorldAutoUpdate).toBe(true)
  worldTarget.dispose()
  mask.dispose()
})

it.skipIf(spawnSync('glslangValidator', ['--version']).error !== undefined)(
  'compiles instanced apply shaders in GLSL ES 3.00', () => {
    const { mask } = fixture()
    const mat = mask.mesh.material as T.ShaderMaterial
    const vert = `#version 300 es
      precision highp float;
      precision highp int;
      in vec3 position;
      ${mat.vertexShader}`
    const vRes = spawnSync('glslangValidator', ['--stdin', '-S', 'vert'], { input: vert, encoding: 'utf8' })
    expect(vRes.status, `${vRes.stdout}${vRes.stderr}`).toBe(0)
    const frag = `#version 300 es
      precision highp float;
      precision highp int;
      out vec4 fragColor;
      #define gl_FragColor fragColor
      ${mat.fragmentShader}`
    const fRes = spawnSync('glslangValidator', ['--stdin', '-S', 'frag'], { input: frag, encoding: 'utf8' })
    expect(fRes.status, `${fRes.stdout}${fRes.stderr}`).toBe(0)
    mask.dispose()
  },
)
