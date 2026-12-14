import * as T from 'three'
import { expect, it } from 'vitest'
import { createPipeline } from '../index'
import { weather } from '../../env/weather'

function setup(hdr = true) {
  const scene = new T.Scene(), aircraft = new T.Group(), sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(aircraft, sun, sun.target)
  sun.position.set(0, 0, -115)
  const camera = new T.PerspectiveCamera(72, 1.6, .045, 17000)
  let bound: T.WebGLRenderTarget | null = null
  const draws: { target: T.WebGLRenderTarget | null; shader?: T.ShaderMaterial }[] = []
  const renderer = {
    autoClearColor: true,
    extensions: { get: () => hdr },
    getContext: () => ({ getInternalformatParameter: () => new Int32Array([4, 2]) }),
    getDrawingBufferSize: (size: T.Vector2) => size.set(1729, 1081),
    getPixelRatio: () => 1,
    setRenderTarget: (target: T.WebGLRenderTarget | null) => { bound = target },
    getRenderTarget: () => bound,
    render(object: T.Object3D) {
      camera.updateMatrixWorld()
      draws.push({ target: bound, shader: object instanceof T.Mesh ? object.material : undefined })
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, aircraft, sun)
  pipeline.resize(1)
  return { pipeline, draws, camera, renderer }
}

it('resolves world depth at half size before drawing native instruments, and frees targets on downgrade', () => {
  const { pipeline, draws, camera } = setup()
  pipeline.render(camera, true)
  const [world, contact, , , finish, cabin] = draws
  expect([world.target!.width, world.target!.height, world.target!.samples]).toEqual([1729, 1081, 4])
  expect([contact.target!.width, contact.target!.height]).toEqual([865, 541])
  expect(contact.shader!.uniforms.sceneDepth.value).toBe(world.target!.depthTexture)
  expect(finish.shader!.uniforms.clipPlanes.value.toArray()).toEqual([.45, 17000])
  expect(finish.shader!.uniforms.sunUV.value.toArray()).toEqual([.5, .5, 1])
  expect(finish.shader!.defines.MOTION).toBe(false)
  expect(finish.target).toBeNull()
  expect(cabin).toEqual({ target: null, shader: undefined })
  let freed = 0
  for (const d of draws) d.target?.addEventListener('dispose', () => freed++)
  pipeline.setPostQuality('low')
  expect(freed).toBe(4)
  draws.length = 0
  pipeline.render(camera, false)
  expect(draws).toEqual([{ target: null, shader: undefined }])
  pipeline.dispose()
})

it('resets shutter reprojection on cuts, resize and view changes, and disables glare outside', () => {
  const { pipeline, draws, camera } = setup()
  pipeline.setPostQuality('high', true)
  const identity = new T.Matrix4()
  function expose(cockpit: boolean) {
    draws.length = 0
    pipeline.render(camera, cockpit)
    const uniforms = draws[4].shader!.uniforms
    if (!cockpit) expect(uniforms.sunUV.value.z).toBe(0)
    return uniforms.previousClip.value.equals(identity)
  }
  expect(expose(false)).toBe(true)
  camera.position.x += .4
  expect(expose(false)).toBe(false)
  camera.position.x += 1000
  expect(expose(false)).toBe(true)
  expect(expose(true)).toBe(true)
  pipeline.resize(.75)
  expect(expose(true)).toBe(true)
  pipeline.dispose()
})

it('keeps the direct path on unsupported devices and restores the canvas after an interrupted HDR draw', () => {
  const direct = setup(false)
  direct.pipeline.render(direct.camera, true)
  expect(direct.draws.map(d => d.target)).toEqual([null, null])
  direct.pipeline.dispose()
  const { pipeline, camera, renderer } = setup()
  renderer.render = () => { throw new Error('draw failed') }
  expect(() => pipeline.render(camera, true)).toThrow('draw failed')
  expect(renderer.getRenderTarget()).toBeNull()
  expect(camera.near).toBe(.045)
  pipeline.dispose()
})

it('limits both contact passes to the visible foreground when snow hides the ground', () => {
  const { pipeline, draws, camera } = setup()
  const { system } = weather(new T.Scene(), new T.Texture())
  pipeline.render(camera, false)
  const range = draws[1].shader!.uniforms.contactRange
  expect(range.value).toBe(130)
  expect(draws[4].shader!.uniforms.contactRange).toBe(range)
  camera.position.y = 55
  system.set('snow', 0)
  system.update(camera)
  pipeline.render(camera, false)
  expect(range.value).toBeGreaterThan(0)
  expect(range.value).toBeLessThan(system.visibility / 2)
  system.set('clear', 0)
  system.update(camera)
  pipeline.render(camera, false)
  expect(range.value).toBe(130)
  pipeline.dispose()
})
