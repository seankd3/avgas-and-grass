import { expect, it } from 'vitest'
import * as T from 'three'
import { strips } from '../land'
import { hangarBay, hangarRoof } from '../places/hangar'
import { Atmosphere } from './atmosphere'
import { precipitation } from './precipitation'
import { roofed, Shelters, under, type Roof } from './shelter'
import { shaderFunction } from '../../tests/shaderProbe'

const cabin = (x: number, z: number, yaw = 0): Roof =>
  ({ kind: 'cabin', x, z, yaw, halfX: 1.5, halfZ: 2.5, floor: 9, top: 12.4 })

it('covers the hangar bay up to its gable and leaves the doorway in the weather', () => {
  const home = strips[0], roof = hangarRoof(home)
  const at = (x: number, y: number, z: number) => {
    const u = x * home.cos + z * home.sin, w = -x * home.sin + z * home.cos
    return { x: roof.x + u, y: home.y + y, z: roof.z + w }
  }
  expect(under(roof, at(0, 1.7, 0))).toBe(true)
  expect(under(roof, at(0, 8.6, 0))).toBe(true) // under the ridge
  expect(under(roof, at(0, 8.6, 10))).toBe(false) // above the slope
  expect(under(roof, at(hangarBay.width / 2 + 0.3, 1.7, 0))).toBe(false)
  expect(under(roof, at(0, 9.6, 0))).toBe(false)
})

it('hides exactly the drops the body would be dry under, in the shader that draws them', () => {
  const shelters = new Shelters()
  shelters.fixed = [cabin(0, 0, 0.6), hangarRoof(strips[0])]
  const built = [cabin(9, 4, -1.1)]
  shelters.built = () => built
  shelters.update({ x: 3, z: 2 })
  const { wxRoofPlace, wxRoofSize, wxRoofPitch, wxRoofs } = shelters.uniforms
  const names = { wxRoofPlace: wxRoofPlace.value, wxRoofSize: wxRoofSize.value, wxRoofPitch: wxRoofPitch.value, wxRoofs: wxRoofs.value }
  const drawn = shaderFunction(roofed, 'wxRoofed', names)
  const point = new T.Vector3()
  let inside = 0
  for (let i = 0; i < 4000; i++) {
    point.set(((i * 7.31) % 20) - 5, 8 + ((i * 3.77) % 6), ((i * 5.13) % 14) - 5)
    const dry = !!shelters.at(point)
    expect(drawn(point)).toBe(dry ? 1 : 0)
    if (dry) inside++
  }
  expect(inside).toBeGreaterThan(200)
  // Walk outside and the drop beside you falls.
  expect(shelters.at({ x: 3, y: 10, z: -4 })).toBeUndefined()
})

it('keeps the nearest roofs when there are more than the shader holds', () => {
  const shelters = new Shelters()
  shelters.fixed = [70, 10, 40, 25, 55, 500].map(x => cabin(x, 0))
  shelters.update({ x: 0, z: 0 })
  expect(shelters.uniforms.wxRoofPlace.value.map(p => p.x)).toEqual([10, 25, 40, 55])
  expect(shelters.uniforms.wxRoofs.value).toBe(4)
})

it('drops rain and snow indoors before they reach the screen', () => {
  const scene = new T.Scene(), weather = new Atmosphere()
  weather.set('rain', 0)
  weather.shelters.fixed = [cabin(0, 0)]
  precipitation(scene, weather)(new T.PerspectiveCamera())
  const { material } = scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(material.uniforms.wxRoofs.value).toBe(1)
  expect(material.vertexShader).toContain('|| wxBlocked(cameraPosition+p)>.5) gl_Position=vec4(2.,2.,2.,1.)')
})

it('keeps a parked airplane as dry as the pilot beside it', () => {
  const roof = hangarRoof(strips[0]), at = { x: roof.x, y: strips[0].y + 1, z: roof.z, speed: 0 }
  const outside = new Atmosphere(), inside = new Atmosphere()
  inside.shelters.fixed = [roof]
  for (const air of [outside, inside]) {
    air.set({ rain: 1, temp: -2, cover: 1, base: 300, depth: 900 }, 0)
    for (let i = 0; i < 60; i++) air.advance(0.5, at)
  }
  expect(outside.film).toBeGreaterThan(0.5)
  expect(outside.icing).toBeGreaterThan(0.01)
  expect([inside.film, inside.icing, inside.localRain]).toEqual([0, 0, 0])
})
