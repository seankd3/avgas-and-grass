import * as T from 'three'
import { expect, it } from 'vitest'
import { Plane, neutral } from '../flight'
import { altitude, river, strips } from '../land'
import { Atmosphere } from '../weather/atmosphere'
import { propeller } from '../sim/gear'
import { createEffects } from '.'
import { rotation } from './engine'
import { puddles } from './trails'

function rig() {
  const scene = new T.Scene(),
    root = new T.Group(),
    p = new Plane(),
    weather = new Atmosphere()
  scene.add(root)
  p.reset()
  p.gearCompression = p.gearRest
  for (const sign of [-1, 1]) {
    const axle = new T.Group()
    axle.name = sign < 0 ? 'Left axle' : 'Right axle'
    const { main, track } = p.craft.gear
    axle.position.set(sign * track, main[1], -main[0])
    root.add(axle)
  }
  const effects = createEffects(scene, root, weather)
  function tick(rpm = 0, dt = 1 / 60) {
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
    effects.update(dt, p, { running: rpm > 350, rpm }, false, false)
  }
  function instances() {
    return scene.children
      .filter(
        (o): o is T.Mesh<T.InstancedBufferGeometry> =>
          o.visible && o instanceof T.Mesh && o.geometry instanceof T.InstancedBufferGeometry,
      )
      .map((o) => o.geometry)
  }
  return { scene, root, p, weather, effects, tick, instances }
}

it('leaves a print for the loaded wheel only, breaks it on liftoff and clears on reset', () => {
  const { p, tick, instances, effects } = rig()
  p.speed = 5
  p.gearCompression[1] = 0
  tick()
  p.z -= 0.6
  tick()
  const track = instances().find((g) => g.getAttribute('motion').getW(0) > 30)!
  expect(track.instanceCount).toBe(1)
  expect(track.getAttribute('birth').getX(0)).toBeCloseTo(-0.99)
  p.ground = false
  p.z -= 1
  tick()
  p.ground = true
  p.z -= 1
  tick()
  expect(track.instanceCount).toBe(1)
  effects.reset()
  expect(instances()).toHaveLength(0)
  effects.dispose()
})

it('makes a wake near the water with unloaded gear and stops above it', () => {
  const { p, tick, instances, effects } = rig()
  p.x = river(0)
  p.z = 0
  expect(altitude(p.x, p.z)).toBeLessThan(0)
  p.y = p.clearance + 0.03
  p.ground = false
  p.speed = 26
  p.gearCompression.fill(0)
  tick()
  p.z -= 0.45
  tick()
  expect(instances().some((g) => g.getAttribute('motion').getW(0) === 2.5 && g.instanceCount === 2)).toBe(
    true,
  )
  effects.reset()
  p.y += 0.32
  tick()
  expect(instances()).toHaveLength(0)
  effects.dispose()
})

it('emits startup smoke once, suppresses wet gravel dust, and releases all owned draws', () => {
  const { p, weather, root, scene, effects, instances, tick } = rig()
  weather.wetness = 1
  p.throttle = 1
  tick(200, 0.1)
  tick(900, 0.1)
  const smoke = instances().find(
    (g) => g.getAttribute('birth').getX(0) > 0.34 && g.getAttribute('birth').getX(0) < 0.35,
  )
  expect(smoke).toBeDefined()
  for (let i = 0; i < 32; i++) tick(2400, 0.1)
  expect(smoke!.instanceCount).toBe(0)
  weather.wetness = 0
  tick(2400, 0.1)
  expect(smoke!.instanceCount).toBeGreaterThan(0)
  effects.dispose()
  expect(root.children).toHaveLength(2)
  expect(scene.children).toEqual([root])
})

it('shares rainwater locations with the splash test and removes dry puddles', () => {
  const scene = new T.Scene(),
    field = new T.Texture(),
    rain = puddles(scene, field)
  rain.update(strips[0], 1)
  const geometry = (scene.children[0] as T.Mesh).geometry
  const start = new T.Vector3().fromBufferAttribute(geometry.getAttribute('birth'), 0)
  const axis = new T.Vector3().fromBufferAttribute(geometry.getAttribute('motion'), 0)
  start.addScaledVector(axis, 0.5)
  expect(rain.touches(start)).toBe(true)
  rain.update(strips[0], 0)
  expect(rain.touches(start)).toBe(false)
  rain.dispose()
})

it('keeps the blade pass moving at aliased rpm and gives the disc back on hot reload', () => {
  const root = new T.Group(),
    hub = new T.Group(),
    blades = new T.Group()
  const disc = new T.Mesh(new T.CircleGeometry(propeller.radius), new T.MeshStandardMaterial())
  const original = disc.material
  hub.add(blades)
  root.add(hub, disc)
  const prop = rotation(root)!
  for (const fps of [30, 60]) {
    const phase = () => ((disc as T.Mesh).material as T.ShaderMaterial).uniforms.phase.value
    prop.update(1 / fps, 1800, false, false, 0)
    const a = phase()
    prop.update(1 / fps, 1800, false, false, 0)
    expect(Math.abs(Math.sin(phase() - a))).toBeGreaterThan(0.1)
    expect(blades.visible).toBe(false)
  }
  prop.update(1 / 60, 0, false, false, 0)
  expect(blades.visible).toBe(true)
  expect(disc.visible).toBe(false)
  prop.dispose()
  expect(disc.material).toBe(original)
})

it('keeps standing water visible across takeoff without splashing in the air', () => {
  const { p, weather, effects, tick, instances } = rig()
  weather.wetness = 1
  tick()
  const [pools] = instances()
  expect(pools.instanceCount).toBeGreaterThan(0)
  p.ground = false
  p.y += 5
  p.speed = 21
  tick()
  expect(instances()).toEqual([pools])
  effects.dispose()
})

it('starts two tip trails only in humid flight and flushes birds once per takeoff', () => {
  const { p, scene, weather, effects, tick, instances } = rig()
  p.speed = 25
  p.throttle = 1
  for (let i = 0; i < 8; i++) tick(2400, 0.1)
  const flock = scene.children.find((o) => o instanceof T.InstancedMesh) as T.InstancedMesh
  expect(flock.count).toBe(7)
  for (let i = 0; i < 120; i++) tick(2400, 0.1)
  expect(flock.count).toBe(0)
  effects.reset()
  p.y += 10
  p.ground = false
  p.alpha = 0.14
  tick()
  p.z -= 0.4
  tick()
  expect(instances()).toHaveLength(0)
  weather.set('rain', 0)
  tick()
  p.z -= 0.4
  tick()
  const tips = instances().find(
    (g) => g.getAttribute('motion').getW(0) > 1.04 && g.getAttribute('motion').getW(0) < 1.06,
  )
  expect(tips?.instanceCount).toBe(2)
  effects.dispose()
})

it('throws more gravel and dust on the loose shoulder than on paired wheel tracks', () => {
  function particles(across: number) {
    const { p, tick, instances, effects } = rig()
    p.place(across, strips[0].z, 0)
    p.vz = -14
    p.tick(neutral)
    tick(0, 0.2)
    const count = instances().reduce((sum, geometry) => sum + geometry.instanceCount, 0)
    effects.dispose()
    return count
  }
  const packed = particles(0)
  expect(packed).toBeGreaterThan(0)
  expect(particles(15.8)).toBeGreaterThan(packed * 1.3)
})
