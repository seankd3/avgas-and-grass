import * as T from 'three'
import { assert, expect, it } from 'vitest'
import { anchors } from '../airframe/lights'
import { cockpitState, type CockpitState } from '../cockpit/interaction'
import { configurations, createSystems } from '.'
import { exteriorLights } from './lights'

it('keeps the double flash on the wingtip glass and its halo, independently of the other switches', () => {
  const root = new T.Group(), scene = new T.Scene()
  const systems = createSystems({ root, scene })
  const plane = { x: 0, y: 100, z: 0, speed: 40, throttle: 0.6 }
  const controls: CockpitState = { ...cockpitState(), ...configurations.running }
  systems.reset('running', plane)
  const fixtures = root.getObjectByName('Exterior lights')!
  const at = (p: T.Vector3) => fixtures.children.filter(o => o.position.equals(p))
  const strobes = [...at(anchors.strobeLeft), ...at(anchors.strobeRight)]
  expect(strobes).toHaveLength(4)
  const flash = (time: number, lit: boolean) => {
    const dt = 1 / 120
    systems.time = time - dt
    systems.update(dt, plane, controls)
    systems.pose()
    for (const o of strobes) expect(o.visible).toBe(lit)
  }
  flash(0.025, true)
  flash(0.09, false)
  flash(0.145, true)
  flash(0.2, false)
  flash(1.225, true)
  controls.strobe = false
  flash(1.345, false)
  for (const [position, tint] of [[anchors.navLeft, 0xff2a1c], [anchors.navRight, 0x2cff6a]] as const) {
    const glow = at(position).find(o => o instanceof T.Sprite)!
    expect(glow.visible).toBe(true)
    expect(glow.material.color.getHex()).toBe(tint)
  }
  const lights = scene.children.filter(o => o instanceof T.Light)
  expect(lights).toHaveLength(1)
  expect(lights[0].intensity).toBeGreaterThan(0)
  controls.master = false
  controls.strobe = true
  flash(2.425, false)
  expect(fixtures.children.every(o => !o.visible)).toBe(true)
  expect(lights[0].intensity).toBe(0)
  systems.dispose()
  expect(fixtures.parent).toBeNull()
})

it('concentrates the flash at the emitter while retaining its total light in distant mips', () => {
  const root = new T.Group()
  const lights = exteriorLights(root, new T.Scene())
  const fixtures = root.getObjectByName('Exterior lights')!
  const glow = fixtures.children.find(o => o instanceof T.Sprite && o.position.equals(anchors.strobeLeft)) as T.Sprite
  const map = glow.material.map as T.DataTexture
  expect(glow.material.blending).toBe(T.AdditiveBlending)
  expect(glow.material.depthWrite).toBe(false)
  expect(map.generateMipmaps).toBe(true)
  expect(map.minFilter).toBe(T.LinearMipmapLinearFilter)
  const { data, width, height } = map.image
  assert(data instanceof Uint16Array)
  const light = (i: number) => T.DataUtils.fromHalfFloat(data[i * 4]) * T.DataUtils.fromHalfFloat(data[i * 4 + 3])
  let total = 0, outer = 0
  for (let i = 0; i < width * height; i++) {
    const r = Math.hypot(i % width + 0.5 - width / 2, Math.floor(i / width) + 0.5 - height / 2)
    total += light(i)
    if (r > width / 8) outer += light(i)
  }
  expect(light((height / 2) * width + width / 2)).toBeGreaterThan(1)
  expect(outer / total).toBeLessThan(0.05)
  expect(total / (width * height)).toBeCloseTo(0.12, 2)
  lights.dispose()
})
