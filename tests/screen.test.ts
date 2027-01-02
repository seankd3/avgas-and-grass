import * as T from 'three'
import { expect, it } from 'vitest'
import { screen } from './screen'

it('ends open draw ranges at the index or the last vertex, including changes in the render hook', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), card = screen()
  const quad = new T.Mesh(new T.PlaneGeometry())
  const plain = new T.Mesh(quad.geometry.toNonIndexed())
  quad.frustumCulled = plain.frustumCulled = false
  scene.add(quad, plain)
  const ranges = () => card.render(scene, camera).draws.map(d => [d.start, d.count])
  expect(ranges()).toEqual([[0, 6], [0, 6]])
  quad.onBeforeRender = () => quad.geometry.setDrawRange(3, Infinity)
  plain.geometry.setDrawRange(6, 3)
  expect(ranges()).toEqual([[3, 3]])
})
