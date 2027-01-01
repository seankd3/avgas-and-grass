import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { casterLayer } from '../render/shadows'
import { puddleView } from './puddle'

function setup() {
  const scene = new T.Scene(), sun = new T.DirectionalLight(), plane = new T.Group()
  plane.userData.aircraft = true
  const tyre = new T.Mesh(new T.SphereGeometry(.35), new T.MeshStandardMaterial({ color: 0x211e1d }))
  plane.add(tyre)
  scene.add(plane, sun, new T.HemisphereLight())
  plane.position.set(20136, 71.4, -35672)
  tyre.position.set(-1, -1.05, -.25)
  const eye = new T.PerspectiveCamera(48, 1.8, .1, 50000)
  eye.position.copy(plane.position).add(new T.Vector3(-4, -.7, 3))
  eye.lookAt(plane.position)
  eye.rotateZ(.28)
  eye.updateMatrixWorld()
  const pool = puddleView()
  const original = new T.WebGLRenderTarget(), colour = new T.Color(0x123456)
  let target = original, alpha = .85
  const render = vi.fn((_stage: T.Scene, _camera: T.PerspectiveCamera) => {})
  const renderer = {
    autoClear: true, render, clear: vi.fn(),
    setRenderTarget(t: T.WebGLRenderTarget) { target = t },
    getRenderTarget: () => target,
    setClearColor(c: T.ColorRepresentation, a: number) { colour.set(c); alpha = a },
    getClearColor: (c: T.Color) => c.copy(colour),
    getClearAlpha: () => alpha,
  }
  const height = vi.fn(() => 70)
  function draw(wet = 1) {
    scene.updateMatrixWorld()
    eye.updateMatrixWorld()
    pool.prepare(renderer as unknown as T.WebGLRenderer, scene, eye, sun, wet, height)
  }
  return { pool, plane, tyre, eye, renderer, original, colour, height, draw, frame: pool.uniforms.puddleFrame.value }
}

it('aligns the reflected wheel with the ray off a level puddle after banking and taxiing far from the origin', () => {
  const { pool, plane, tyre, eye, renderer, draw, frame } = setup()
  const depth = tyre.clone(), glass = tyre.clone(), hidden = tyre.clone()
  depth.layers.set(casterLayer)
  glass.material = new T.MeshStandardMaterial({ transparent: true })
  hidden.visible = false
  plane.add(depth, glass, hidden)
  tyre.layers.set(1) // cockpit pass
  renderer.render.mockImplementation((stage, camera) => {
    const meshes = stage.children.filter(o => o instanceof T.Mesh)
    expect(meshes).toHaveLength(1)
    expect(meshes[0].geometry).toBe(tyre.geometry)
    expect(meshes[0].matrixWorld).toEqual(tyre.matrixWorld)
    expect(meshes[0].material.color).toEqual(tyre.material.color)
    expect(camera.position.y).toBeCloseTo(69.3)
    expect(renderer.getClearAlpha()).toBe(0)
    expect(renderer.getRenderTarget().texture).toBe(pool.uniforms.puddleMap.value)
  })
  for (const step of [0, .7]) {
    plane.position.z -= step
    tyre.position.y += .08 * step
    draw()
    expect(frame.toArray()).toEqual([plane.position.x, 70, plane.position.z, 1])
    const actual = tyre.getWorldPosition(new T.Vector3())
    const virtual = actual.clone()
    virtual.y = 2 * frame.y - actual.y
    const look = virtual.sub(eye.position).normalize()
    const ray = new T.Vector4(look.x, -look.y, look.z, 0).applyMatrix4(pool.uniforms.puddleView.value)
    const point = actual.project(renderer.render.mock.calls.at(-1)![1])
    expect(ray.x / ray.w).toBeCloseTo(point.x, 9)
    expect(ray.y / ray.w).toBeCloseTo(point.y, 9)
    expect(tyre.parent).toBe(plane)
    expect(tyre.layers.mask).toBe(2)
  }
  expect(renderer.render).toHaveBeenCalledTimes(2)
  pool.dispose()
})

it('drops the last image when dry, out of sight, distant or airborne', () => {
  const { pool, plane, eye, renderer, height, draw, frame } = setup()
  draw()
  draw(0)
  expect(frame.w).toBe(0)
  eye.position.z += 50
  draw()
  expect(height).toHaveBeenCalledOnce()
  eye.position.z -= 40
  eye.lookAt(plane.position)
  eye.rotateY(Math.PI)
  draw()
  plane.position.y += 12
  eye.lookAt(plane.position)
  draw()
  expect(renderer.render).toHaveBeenCalledOnce()
  expect(frame.w).toBe(0)
  pool.dispose()
})

it('reuses a steady tracking view briefly and redraws immediately for a turn or a new viewpoint', () => {
  const { pool, draw, frame, plane, eye, renderer } = setup()
  draw()
  for (let i = 0; i < 2; i++) {
    plane.position.z -= .6
    eye.position.z -= .6
    draw()
    expect(frame.z).toBe(plane.position.z)
    expect(frame.w).toBe(1)
  }
  expect(renderer.render).toHaveBeenCalledOnce()
  draw()
  expect(renderer.render).toHaveBeenCalledTimes(2)
  plane.rotateY(.05)
  draw()
  eye.position.x += .35
  draw()
  eye.rotateZ(.15)
  draw()
  eye.zoom = 1.5
  eye.updateProjectionMatrix()
  draw()
  expect(renderer.render).toHaveBeenCalledTimes(6)
  draw(0)
  draw()
  expect(renderer.render).toHaveBeenCalledTimes(7)
  pool.dispose()
})

it('restores the world target and clears stale reflections even when the capture fails', () => {
  const { pool, renderer, original, colour, draw, frame } = setup()
  draw()
  const dispose = vi.spyOn(pool.uniforms.puddleMap.value.renderTarget!, 'dispose')
  draw(0)
  renderer.render.mockImplementation(() => { throw Error('draw failed') })
  expect(draw).toThrow('draw failed')
  expect(frame.w).toBe(0)
  expect(renderer.autoClear).toBe(true)
  expect(renderer.getRenderTarget()).toBe(original)
  expect(renderer.getClearAlpha()).toBe(.85)
  expect(colour.getHex()).toBe(0x123456)
  expect(renderer.render.mock.calls[1][0].children).toHaveLength(0)
  pool.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})
