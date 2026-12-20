import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { expect, it } from 'vitest'
import { weather } from '../env/weather'
import { lighting } from './light'
import { siding } from './materials'

it('fades window, porch and pendant lighting together through twilight, even without the career office', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const { system } = weather(scene, new T.Texture())
  const material = siding(), trim = new MeshStandardNodeMaterial()
  const update = lighting(scene, material, trim, new T.Texture())
  expect(material.colorNode).toBeTruthy()
  expect(material.emissiveNode).toBeTruthy()
  expect(trim.emissiveNode).toBeTruthy()
  const read = (hour: number) => {
    system.clock.setTime(hour)
    system.update(camera)
    update()
    return update.afterDark.value
  }
  expect(read(14)).toBe(0)
  const dusk = Array.from({ length: 49 }, (_, i) => read(18 + i / 6))
  expect(dusk.filter((v) => v > 0 && v < 1).length).toBeGreaterThan(5)
  expect(dusk).toEqual([...dusk].sort((a, b) => a - b))
  expect(dusk.at(-1)).toBe(1)
  const office = new T.Group(), porch = new T.PointLight()
  office.name = 'career-office'
  const desk = new T.Mesh(new T.SphereGeometry(), new T.MeshStandardMaterial({ emissive: 0xffc070 }))
  desk.position.x = -0.8
  office.add(porch, desk)
  scene.add(office)
  expect(read(26)).toBe(1)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([true, 7, 2])
  expect(read(38)).toBe(0)
  expect([porch.visible, porch.intensity, desk.material.emissiveIntensity]).toEqual([false, 0, 0])
  desk.geometry.dispose()
  desk.material.dispose()
  material.dispose()
  trim.dispose()
})
