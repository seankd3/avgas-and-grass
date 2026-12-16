import * as T from 'three'
import { expect, it } from 'vitest'
import { Plane, neutral } from '../flight'
import { altitude, river, strips } from '../land'
import { Atmosphere } from '../weather/atmosphere'
import { propeller } from '../sim/gear'
import { createEffects } from '.'
import { rotation } from './engine'
import { drop, exhaust, particles, sprayMist, washDust } from './particles'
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

it('shares one bounded particle pool between rolling dust, bar spray and cold exhaust', () => {
  const { p, scene, weather, tick, effects } = rig()
  const pools = scene.children.filter(
    (o): o is T.Mesh<T.InstancedBufferGeometry> => o instanceof T.Mesh && o.geometry instanceof T.InstancedBufferGeometry,
  )
  expect(pools).toHaveLength(4)
  const geometry = pools.find(o => o.geometry.getAttribute('shape').count === 1024)!.geometry
  const shape = geometry.getAttribute('shape') as T.InterleavedBufferAttribute
  const kinds = () => new Set(Array.from({ length: geometry.instanceCount }, (_, i) => shape.getZ(i)))
  p.throttle = 1
  tick(2450, 0.2)
  expect(kinds().has(washDust)).toBe(true)
  expect(kinds().has(exhaust)).toBe(false)
  effects.reset()
  p.speed = 22
  weather.wetness = 1
  tick(2450, 0.2)
  expect(kinds()).toEqual(new Set([drop, sprayMist]))
  effects.reset()
  weather.set({ temp: -15 }, 0)
  tick(2450, 0.2)
  expect(kinds()).toEqual(new Set([exhaust]))
  expect(geometry.getAttribute('birth').getX(0)).toBeCloseTo(0.343)
  effects.reset()
  p.x = river(0)
  p.z = 0
  p.ground = false
  p.y = p.clearance + 0.03
  p.gearCompression.fill(0)
  for (let frame = 0; frame < 360; frame++) {
    p.z -= 0.18
    tick(2450)
  }
  expect(kinds()).toEqual(new Set([drop, sprayMist, exhaust]))
  expect(geometry.instanceCount).toBe(1024)
  expect(pools.filter(o => o.visible)).toHaveLength(2)
  for (const { geometry: g } of pools) {
    const data = (g.getAttribute('birth') as T.InterleavedBufferAttribute).data
    expect(g.instanceCount).toBeLessThanOrEqual(data.count)
    expect(data.updateRanges.length).toBeLessThanOrEqual(2)
    expect(data.array.every(Number.isFinite)).toBe(true)
    for (let i = 0; i < g.instanceCount; i++) {
      expect(g.getAttribute('motion').getW(i)).toBeGreaterThan(0)
      expect(g.getAttribute('shape').getX(i)).toBeGreaterThan(0)
    }
  }
  effects.reset()
  expect(shape.data.updateRanges).toHaveLength(0)
  effects.dispose()
})

it('keeps births across skipped uploads and reuses the split upload ranges after wrapping', () => {
  const spray = particles(new T.Scene(), 4, new T.Texture())
  const point = new T.Vector3(), color = new T.Color()
  const data = (spray.mesh.geometry.getAttribute('birth') as T.InterleavedBufferAttribute).data
  function emit(count: number) {
    for (let i = 0; i < count; i++) spray.add(point, 0, 0, 1, 0, 1, color, 1, 0.1, 0, drop, 0)
    spray.update(0.1)
  }
  function uploaded() {
    data.clearUpdateRanges()
    data.onUploadCallback()
  }
  emit(3)
  const first = data.updateRanges[0]
  uploaded()
  emit(1)
  emit(2)
  expect(data.updateRanges).toEqual([{ start: 48, count: 16 }, { start: 0, count: 32 }])
  expect(data.updateRanges[0]).toBe(first)
  uploaded()
  emit(1)
  expect(data.updateRanges).toEqual([{ start: 32, count: 16 }])
  spray.dispose()
})
