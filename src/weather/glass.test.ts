import * as T from 'three'
import { expect, it } from 'vitest'
import { sheet } from '../airframe/skin'
import { bake, rod } from '../shapes'
import { Atmosphere } from './atmosphere'
import { windshield } from './glass'
import { precipitation } from './precipitation'

function cub() {
  const root = new T.Group(),
    body = new T.Group()
  root.add(body)
  const glass = new T.MeshStandardMaterial({
    transparent: true,
    forceSinglePass: true,
    envMap: new T.Texture(),
    map: new T.Texture(),
  })
  sheet(body, glass, [-0.4, 0.32, -0.92], [0.4, 0.32, -0.92], [0.4, 1, -0.56], [-0.4, 1, -0.56])
  rod(body, glass, [0.32, 0.82, -0.22], [0.32, 0.97, -0.22], 0.01)
  bake(body, true)
  const wing = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial())
  wing.renderOrder = 1
  body.add(wing)
  const panes = body.children[0]
  return { root, panes, wing }
}

it('draws wet panes and precipitation before the wing and restores the aircraft on exit or replacement', () => {
  const w = new Atmosphere()
  const glass = windshield(new T.Texture(), w)
  const scene = new T.Scene()
  precipitation(scene, w)
  const particles = scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  const a = cub(),
    b = cub()
  glass(a.root)
  expect(a.wing.renderOrder).toBe(1)
  w.film = 0.7
  glass(a.root)
  const layer = a.panes.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(layer.geometry.index?.count).toBe(6)
  expect(layer.visible).toBe(true)
  expect(layer.material.transparent).toBe(false)
  expect(layer.material.blending).toBe(T.CustomBlending)
  expect(layer.material.depthWrite).toBe(false)
  expect(particles.material.transparent).toBe(false)
  expect(particles.renderOrder).toBeLessThan(layer.renderOrder)
  expect(layer.renderOrder).toBeLessThan(a.wing.renderOrder)
  glass(b.root)
  expect(a.panes.children).toHaveLength(0)
  expect(a.wing.renderOrder).toBe(1)
  expect(b.wing.renderOrder).toBeGreaterThan(layer.renderOrder)
  glass()
  expect(b.wing.renderOrder).toBe(1)
  expect(b.panes.children[0].visible).toBe(false)
})

it('ices both the fixed screen and a separately hinged window, excluding sight tubes', () => {
  const w = new Atmosphere()
  w.icing = 0.94
  const glass = windshield(new T.Texture(), w)
  const { root, panes } = cub()
  const sash = cub()
  root.add(sash.root)
  glass(root)
  for (const surface of [panes, sash.panes]) {
    const frost = surface.children[0] as T.Mesh
    expect(frost.visible).toBe(true)
    expect(frost.geometry.index?.count).toBe(6)
  }
  sash.root.rotation.z = 1.2
  glass(root)
  expect(sash.panes.children).toHaveLength(1)
  expect(sash.panes.children[0].parent).toBe(sash.panes)
  glass()
  expect(panes.children[0].visible).toBe(false)
  expect(sash.panes.children[0].visible).toBe(false)
})
