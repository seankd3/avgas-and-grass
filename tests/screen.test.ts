import * as T from 'three'
import { expect, it } from 'vitest'
import { screen } from './screen'

it('counts only vertices or indices the card can draw on the canvas', () => {
  const card = screen(), camera = new T.PerspectiveCamera(), scene = new T.Scene()
  const geometry = new T.PlaneGeometry()
  const mesh = new T.Mesh(geometry)
  mesh.frustumCulled = false
  mesh.onBeforeRender = renderer => { expect(renderer.getRenderTarget()).toBeNull() }
  scene.add(mesh)
  const ranges = () => card.render(scene, camera).draws.map(({ start, count }) => [start, count])
  expect(ranges()).toEqual([[0, 6]])
  geometry.setDrawRange(3, 12)
  expect(ranges()).toEqual([[3, 3]])
  geometry.setIndex(null)
  geometry.setDrawRange(0, Infinity)
  expect(ranges()).toEqual([[0, 4]])
  geometry.setDrawRange(4, 3)
  expect(ranges()).toEqual([])
})
