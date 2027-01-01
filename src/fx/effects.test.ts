import * as T from 'three'
import { expect, it } from 'vitest'
import { surfaceCurrent } from '../env/water/channel'
import { Plane, neutral } from '../flight'
import { altitude, bank, strips } from '../land'
import { inland } from '../worldsim'
import { lake as lakeSpot, nearest, sea, stream } from '../../tests/spots'
import { Atmosphere } from '../weather/atmosphere'
import { propeller } from '../sim/gear'
import { sampleSurface } from '../surface'
import { contact } from '../wilderness/water'
import { particles as shotDust } from '../player/effects'
import { scars } from './tracks/scars'
import { seasonModifiers, type Season } from '../wilderness/seasons'
import { createEffects } from '.'
import { rotation } from './engine'
import { chip, drop, exhaust, particles, rollDust, sprayMist, washDust } from './particles'
import { seaWaves } from '../env/water/seaWaves'
import { probe, wakeAngle, waterProbe } from './stream'
import { puddles } from './trails'
import { wakes } from './wake'

const winter = seasonModifiers('winter')
// Open salt water, a lake that freezes in winter and a running river.
const gulf = sea(120), tarn = lakeSpot(), creek = stream()
const level = (at: { x: number; z: number }) => altitude(at.x, at.z) + inland(at.x, at.z)

function rig(season?: Season) {
  const scene = new T.Scene(),
    root = new T.Group(),
    p = new Plane(season && (() => season)),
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
  // Pools by role, known by their capacity.
  function pool(capacity: number) {
    return scene.children.find(
      (o): o is T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial> =>
        o instanceof T.Mesh &&
        o.geometry instanceof T.InstancedBufferGeometry &&
        (o.geometry.getAttribute('birth') as T.InterleavedBufferAttribute).data.count === capacity,
    )!.geometry
  }
  return { scene, root, p, weather, effects, tick, instances, spray: () => pool(6144), water: () => pool(2048), tires: () => pool(1536) }
}

// Live instances of one kind, with their attributes unpacked.
function live(g: T.InstancedBufferGeometry, kind: number) {
  const out = []
  for (let i = 0; i < g.instanceCount; i++) {
    if (Math.floor(g.getAttribute('shape').getZ(i)) !== kind) continue
    const [tint, shape, motion] = ['tint', 'shape', 'motion'].map((a) => g.getAttribute(a))
    out.push({
      rgb: [tint.getX(i), tint.getY(i), tint.getZ(i)],
      alpha: tint.getW(i),
      width: shape.getX(i),
      lateral: shape.getY(i),
      floor: shape.getW(i),
      life: motion.getW(i),
    })
  }
  return out
}

function finite(scene: T.Scene) {
  return scene.children.every((o) => {
    if (o instanceof T.InstancedMesh) return o.instanceMatrix.array.every(Number.isFinite)
    if (o instanceof T.Mesh && o.geometry instanceof T.InstancedBufferGeometry) {
      return (o.geometry.getAttribute('birth') as T.InterleavedBufferAttribute).data.array.every(Number.isFinite)
    }
    return true
  })
}

it('scratches lake ice under the loaded wheel only, breaks on liftoff and leaves gravel to the ground', () => {
  const { p, tick, tires, effects } = rig(winter)
  const slide = () => {
    p.wheelContacts[0].speed = 5
    p.wheelContacts[1].load = 0
    p.z -= 0.6
    tick()
  }
  p.place(tarn.x, tarn.z, 0)
  p.tick(neutral)
  p.wheelContacts[0].load = 3000
  slide()
  slide()
  expect(live(tires(), 5)).toHaveLength(1)
  expect(tires().getAttribute('birth').getX(0) - p.x).toBeCloseTo(-0.99, 1)
  p.ground = false
  slide()
  p.ground = true
  slide()
  expect(live(tires(), 5)).toHaveLength(1)
  effects.reset()
  p.reset()
  p.tick(neutral)
  slide()
  slide()
  expect(tires().instanceCount).toBe(0)
  effects.dispose()
})

it('leaves Kelvin arms and whitewater on the water, and stops above it', () => {
  const { p, tick, effects, water, instances } = rig()
  p.x = gulf.x
  p.z = gulf.z
  expect(altitude(p.x, p.z)).toBeLessThan(0)
  p.y = p.clearance + 0.03
  p.ground = false
  p.speed = 26
  p.gearCompression.fill(0)
  tick()
  p.z -= 1.2
  tick()
  // Two outboard arms and two lanes of white water.
  const arms = live(water(), 1), lanes = live(water(), 2)
  expect([arms.length, lanes.length]).toEqual([2, 2])
  expect(arms.map((w) => Math.sign(w.lateral)).sort()).toEqual([-1, 1])
  expect(lanes.every((w) => w.life > arms[0].life)).toBe(true)
  effects.reset()
  p.y += 0.32
  tick()
  p.z -= 1.2
  tick()
  expect(instances()).toHaveLength(0)
  effects.dispose()
})

it('widens and brightens the wake with speed and narrows it to a wedge over shallow bars', () => {
  function arm(speed: number, depth: number) {
    const scene = new T.Scene(),
      lines = wakes(scene, new T.Texture())
    const at = new T.Vector3()
    lines.tyre(1, at, 0, speed, depth, 0, 0)
    at.z -= 2
    lines.tyre(1, at, 0.1, speed, depth, 0, 0)
    lines.update(0.1)
    const g = (scene.children[0] as T.Mesh<T.InstancedBufferGeometry>).geometry
    const [w] = live(g, 1).filter((w) => w.lateral)
    lines.dispose()
    return w
  }
  // Deep water: Kelvin's cusp at taxi speed, a wider bow wave fast.
  const slow = arm(8, 12),
    fast = arm(22, 12)
  expect(fast.width).toBeGreaterThan(slow.width)
  expect(fast.alpha).toBeGreaterThan(slow.alpha)
  expect(fast.lateral).toBeGreaterThan(slow.lateral)
  // Supercritical over a 15 cm bar: a narrower wedge, less water to mark.
  const bar = arm(15, 0.15),
    pool = arm(15, 3)
  expect(bar.lateral).toBeLessThan(pool.lateral * 0.5)
  expect(bar.alpha).toBeLessThan(pool.alpha)
  expect(wakeAngle(2, 10)).toBeCloseTo(Math.asin(1 / 3))
  expect(wakeAngle(15, 0.15)).toBeLessThan(0.15)
  for (const v of [NaN, -1, Infinity]) expect(Number.isFinite(wakeAngle(v, v))).toBe(true)
})

it('joins the pieces of a wake without a gap or a step while its float skids round', () => {
  const scene = new T.Scene(), wake = wakes(scene, new T.Texture()), at = new T.Vector3()
  for (let k = 0; k < 40; k++) {
    at.set(6 * Math.sin(k / 10), 0, 6 * Math.cos(k / 10) + 0.3 * Math.sin(k))
    wake.float(0, [at, at], at, 0.3 + 0.05 * Math.sin(k), k / 20, 12, 3 + Math.sin(k), 5, 0, 0)
  }
  wake.update(2)
  const { geometry: g } = scene.children[0] as T.Mesh<T.InstancedBufferGeometry>
  const [birth, motion, tint, shape, before] = ['birth', 'motion', 'tint', 'shape', 'before'].map((k) => g.getAttribute(k))
  const pieces = Array.from({ length: g.instanceCount }, (_, i) => i).filter((i) => Math.floor(shape.getZ(i)) === 2)
  expect(pieces.length).toBeGreaterThan(20)
  for (let k = 1; k < pieces.length; k++) {
    const i = pieces[k - 1], j = pieces[k], mark = shape.getZ(j) % 1
    if (mark === 0.25) continue
    expect(birth.getX(j)).toBeCloseTo(birth.getX(i) + motion.getX(i), 5)
    expect(birth.getZ(j)).toBeCloseTo(birth.getZ(i) + motion.getZ(i), 5)
    const across = [-motion.getZ(i), motion.getX(i)], long = Math.hypot(...across)
    expect([Math.cos(before.getX(j)), Math.sin(before.getX(j)), before.getY(j), before.getZ(j), before.getW(j)].map((v) => +v.toFixed(4)))
      .toEqual([across[0] / long, across[1] / long, shape.getX(i), shape.getY(i), tint.getW(i)].map((v) => +v.toFixed(4)))
  }
  wake.dispose()
})

it('lays its wakes on whatever sea is being drawn, made before it or after', () => {
  const scene = new T.Scene(), wake = wakes(scene, new T.Texture())
  const { uniforms } = (scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material
  for (let k = 0; k < 2; k++) {
    const sea = seaWaves()
    wake.update(k)
    for (const key of ['seaLong', 'seaShort', 'seaGain', 'seaFar'] as const) expect(uniforms[key]).toBe(sea.uniforms[key])
    sea.dispose()
  }
  wake.dispose()
})

it('trails each float with two bow waves, a lane of foam and spray that grows with speed', () => {
  function run(speed: number) {
    const { p, tick, effects, spray, water, scene } = rig()
    p.floats = true
    p.place(gulf.x, gulf.z, 0)
    p.vz = -speed
    p.tick(neutral)
    for (let i = 0; i < 40; i++) {
      p.vz = -speed
      p.z -= speed / 60
      tick()
    }
    const g = spray(), drops = live(g, drop).length, mist = live(g, sprayMist).length
    const arms = live(water(), 1), lanes = live(water(), 2)
    expect(finite(scene)).toBe(true)
    // Out of the water every ribbon runs out in a last piece and nothing more is thrown.
    for (const wheel of p.wheelContacts) wheel.water = 0
    p.y += 3
    tick()
    expect(live(water(), 1).length - arms.length + live(water(), 2).length - lanes.length).toBeLessThanOrEqual(6)
    const after = spray().instanceCount
    tick()
    expect(spray().instanceCount).toBe(after)
    effects.dispose()
    return { drops, mist, arms, lanes }
  }
  const drifting = run(0.5), ploughing = run(7), planing = run(20)
  expect(drifting.drops + drifting.mist).toBe(0)
  expect(ploughing.drops).toBeGreaterThan(200)
  for (const { arms, lanes } of [ploughing, planing]) {
    const out = arms.map(a => a.lateral)
    expect(out.filter(v => v > 0).length).toBe(out.filter(v => v < 0).length)
    expect(arms.length).toBe(2 * lanes.length)
    expect(lanes.length).toBeGreaterThan(4)
  }
  // On the step it outruns its own wave, so the wake is a narrower wedge.
  const angle = (r: typeof planing, v: number) => Math.max(...r.arms.map(a => a.lateral)) / v
  expect(angle(planing, 20)).toBeLessThan(angle(ploughing, 7) * 0.6)
})

it('throws a rooster tail and mist that grow with speed and water depth', () => {
  function throw_(speed: number, depth: number) {
    const { p, tick, effects, spray, scene } = rig()
    p.x = gulf.x
    p.z = gulf.z
    p.ground = false
    p.gearCompression.fill(0)
    p.y = p.clearance + 0.03
    for (const wheel of p.wheelContacts.slice(0, 2)) {
      wheel.surface = sampleSurface(p.x, p.z, 0, -depth, depth)
      wheel.water = depth
      wheel.waterLevel = 0
      wheel.speed = speed
    }
    p.speed = speed
    p.vz = -speed
    for (let i = 0; i < 30; i++) {
      p.z -= speed / 60
      tick()
    }
    const g = spray()
    const drops = live(g, drop).length
    const mist = live(g, sprayMist).length
    expect(finite(scene)).toBe(true)
    effects.dispose()
    return { drops, mist }
  }
  const taxi = throw_(5, 0.3),
    run = throw_(18, 0.3),
    film = throw_(18, 0.015)
  expect(run.drops).toBeGreaterThan(taxi.drops * 1.5)
  expect(run.mist).toBeGreaterThan(taxi.mist)
  expect(run.drops).toBeGreaterThan(film.drops * 1.3)
})

it('skates, chips crystals and kicks powder on lake ice, never a liquid wake', () => {
  const { p, tick, effects, spray, water, tires, scene, weather } = rig(winter)
  weather.set({ temp: -15 }, 0)
  p.place(tarn.x, tarn.z, 0)
  p.throttle = 1
  p.tick(neutral)
  expect(p.wheelContacts[0].surface?.kind).toBe('ice')
  expect(p.wheelContacts[0].water).toBe(0)
  for (let i = 0; i < 40; i++) {
    p.vz = -12
    p.tick({ ...neutral, power: 1 })
    tick(2450)
  }
  expect(live(tires(), 5).length).toBeGreaterThan(0)
  expect(live(tires(), 0)).toHaveLength(0)
  const chips = live(spray(), chip)
  expect(chips.length).toBeGreaterThan(0)
  expect(chips.every((c) => c.rgb[2] > 0.8)).toBe(true)
  const powder = live(spray(), rollDust)
  expect(powder.length).toBeGreaterThan(0)
  expect([...powder, ...live(spray(), washDust)].every(puff => Math.abs(puff.floor - level(tarn)) < 0.02)).toBe(true)
  expect(live(spray(), drop)).toHaveLength(0)
  expect(live(spray(), sprayMist)).toHaveLength(0)
  expect(live(water(), 1)).toHaveLength(0)
  expect(live(water(), 4)).toHaveLength(0)
  expect(finite(scene)).toBe(true)
  effects.dispose()
})

it('skims no liquid wake over ice before the first physics step, even straddling a frozen shore', () => {
  for (const [x, z] of [[tarn.x, tarn.z], [1946.25, -18350]] as const) {
    const { p, tick, effects, instances } = rig(winter)
    p.x = x
    p.z = z
    p.ground = false
    p.gearCompression.fill(0)
    p.y = p.clearance + 0.03
    p.speed = 20
    for (let i = 0; i < 10; i++) {
      p.z -= 0.5
      tick()
    }
    expect(instances()).toHaveLength(0)
    effects.dispose()
  }
})

it('keeps the ruffles of a banked prop blast flat on the water surface', () => {
  const { p, tick, effects, water, scene } = rig()
  p.x = gulf.x
  p.z = gulf.z
  p.ground = false
  p.gearCompression.fill(0)
  p.y = 3
  p.bank = Math.PI / 6
  p.speed = 3
  p.throttle = 1
  for (let i = 0; i < 60; i++) {
    p.z -= 0.05
    tick(2450)
  }
  const g = water()
  const birth = g.getAttribute('birth')
  const shape = g.getAttribute('shape')
  let gusts = 0
  for (let i = 0; i < g.instanceCount; i++) {
    if (shape.getZ(i) !== 4) continue
    gusts++
    expect(birth.getY(i)).toBeCloseTo(0.02, 4)
  }
  expect(gusts).toBeGreaterThan(3)
  expect(finite(scene)).toBe(true)
  effects.dispose()
})

it('matches the shared channel current sampler and tracks snow-covered ice vs liquid-to-ground transitions', () => {
  const water = probe(waterProbe(), creek.x, creek.z, seasonModifiers())
  const shared = surfaceCurrent(creek.x, creek.z, water.depth, altitude)
  expect(water.flowX).toBeCloseTo(shared[0], 6)
  expect(water.flowZ).toBeCloseTo(shared[1], 6)

  // Snow-covered ice uses the wider packed-snow track rather than a narrow bare-ice skate mark.
  const { p, weather, tick, effects, tires } = rig(winter)
  p.place(tarn.x, tarn.z, 0)
  p.vz = -12
  weather.slush = 0.6
  for (let i = 0; i < 8; i++) {
    p.tick(neutral)
    tick()
  }
  const snowTracks = live(tires(), 0)
  expect(snowTracks.length).toBeGreaterThan(0)
  expect(live(tires(), 5)).toHaveLength(0)
  expect(snowTracks.every((t) => t.width > p.gear.radius * 0.3)).toBe(true)
  effects.dispose()

  // Moving from liquid water onto dry ground within 24 m breaks the wake trail cleanly without reset.
  const run = rig()
  const shore = nearest((x, z) => bank(x, z) < -2 && bank(x + 20, z) > 4)
  let wetX = shore.x
  while (altitude(wetX + 2, shore.z) < -0.15) wetX += 2
  let dryX = wetX
  while (altitude(dryX, shore.z) <= 0.3) dryX += 1
  run.p.x = wetX - 2
  run.p.z = shore.z
  run.p.ground = false
  run.p.gearCompression.fill(0)
  run.p.y = run.p.clearance + 0.03
  run.p.speed = 20
  for (let i = 0; i < 6; i++) {
    run.p.z -= 0.4
    run.tick()
  }
  const wakesBefore = live(run.water(), 1).length
  expect(wakesBefore).toBeGreaterThan(0)
  run.p.x = dryX + 2
  run.p.y = altitude(run.p.x, run.p.z) + run.p.clearance
  run.p.ground = true
  run.p.gearCompression = run.p.gearRest
  run.p.z -= 0.8
  run.tick()
  // The arms of both wheels run out in a last piece, and nothing follows on dry ground.
  expect(live(run.water(), 1).length).toBe(wakesBefore + 2)
  run.p.z -= 0.8
  run.tick()
  expect(live(run.water(), 1).length).toBe(wakesBefore + 2)
  run.effects.dispose()
})

it('ruffles and blows mist off open water under a low running prop, and nowhere else', () => {
  function blast(rpm: number, height: number, season?: Season, x = gulf.x, z = gulf.z, throttle = 1) {
    const { p, tick, effects, spray, water, scene } = rig(season)
    p.x = x
    p.z = z
    p.ground = false
    p.gearCompression.fill(0)
    p.y = level({ x, z }) + height
    if (bank(x, z) < 0) p.y = height
    p.speed = 3
    p.throttle = throttle
    for (let i = 0; i < 60; i++) {
      p.z -= 0.05
      tick(rpm)
    }
    const gusts = live(water(), 4)
    const mist = live(spray(), sprayMist).length
    expect(finite(scene)).toBe(true)
    effects.dispose()
    return { gusts, mist }
  }
  const low = blast(2450, 3)
  expect(low.gusts.length).toBeGreaterThan(3)
  expect(low.mist).toBeGreaterThan(10)
  // Each spreads.
  for (const r of low.gusts) expect(r.lateral).toBeGreaterThan(0)
  const high = blast(2450, 10),
    cruise = blast(1400, 3, undefined, gulf.x, gulf.z, 0.2)
  expect(high.mist).toBeLessThan(low.mist)
  expect(high.gusts.length).toBeLessThan(low.gusts.length)
  expect(cruise.mist).toBeLessThan(low.mist)
  // Still water on the tarn: ruffles, but no current to carry them.
  const tarnGusts = blast(2450, 3, undefined, tarn.x, tarn.z).gusts
  expect(tarnGusts.length).toBeGreaterThan(0)
  expect(tarnGusts.every((r) => r.rgb[0] === 0 && r.rgb[1] === 0)).toBe(true)
  for (const quiet of [blast(0, 3), blast(650, 3, undefined, gulf.x, gulf.z, 0), blast(2450, 20), blast(2450, 3, winter, tarn.x, tarn.z)]) {
    expect(quiet.gusts).toHaveLength(0)
    expect(quiet.mist).toBe(0)
  }
})

it('samples liquid depth and current, and none on ice or dry land', () => {
  const water = waterProbe()
  probe(water, gulf.x, gulf.z, seasonModifiers())
  expect(water.depth).toBeGreaterThan(5)
  expect([water.flowX, water.flowZ]).toEqual([0, 0])
  probe(water, creek.x, creek.z, seasonModifiers())
  expect(water.depth).toBeGreaterThan(0.3)
  expect(Math.hypot(water.flowX, water.flowZ)).toBeGreaterThan(0.5)
  const lake = probe(waterProbe(), tarn.x, tarn.z, seasonModifiers())
  expect(lake.depth).toBeGreaterThan(1.2)
  expect([lake.flowX, lake.flowZ]).toEqual([0, 0])
  const ice = probe(waterProbe(), tarn.x, tarn.z, winter)
  expect([ice.ice, ice.depth, ice.flowZ]).toEqual([true, 0, 0])
  const dry = probe(waterProbe(), strips[0].x, strips[0].z, seasonModifiers())
  expect([dry.depth, dry.flowX, dry.flowZ]).toEqual([0, 0, 0])
  expect(probe(waterProbe(), NaN, 0, winter).depth).toBe(0)
})

it('clears wakes, ripples and spray on reset and stays finite and quiet through bad frame times', () => {
  // Active bird flock stays finite across a NaN frame and emits no wakes/spray on invalid dt.
  const takeoff = rig()
  takeoff.p.speed = 25
  takeoff.p.throttle = 1
  for (let i = 0; i < 8; i++) takeoff.tick(2400, 0.1)
  const flock = takeoff.scene.children.find((o) => o instanceof T.InstancedMesh) as T.InstancedMesh
  expect(flock.count).toBe(7)
  takeoff.tick(2400, NaN)
  expect(finite(takeoff.scene)).toBe(true)
  takeoff.tick(2400, 1 / 60)
  expect(finite(takeoff.scene)).toBe(true)
  takeoff.effects.dispose()

  const { p, tick, effects, instances, water, spray, scene } = rig()
  p.x = gulf.x
  p.z = gulf.z
  p.ground = false
  p.gearCompression.fill(0)
  p.y = p.clearance + 0.03
  p.speed = 20
  p.crash = 'water'
  for (let i = 0; i < 4; i++) {
    p.z -= 0.4
    tick(2450, 1 / 60)
  }
  const wakes0 = live(water(), 1).length
  const spray0 = spray().instanceCount
  expect(wakes0).toBeGreaterThan(0)
  for (const dt of [NaN, -0.5, 0, Infinity]) {
    p.z -= 0.4
    tick(2450, dt)
  }
  expect(live(water(), 1).length).toBe(wakes0)
  expect(spray().instanceCount).toBe(spray0)
  p.crash = ''
  for (let i = 0; i < 2; i++) {
    p.z -= 0.4
    tick(2450, 1 / 60)
  }
  expect(finite(scene)).toBe(true)
  expect(instances().length).toBeGreaterThan(1)
  effects.reset()
  expect(instances()).toHaveLength(0)
  // Nothing old is joined to the first new segment after a reset.
  p.y = 3
  tick(2450)
  expect(finite(scene)).toBe(true)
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
  const pool = scene.children[0] as T.Mesh, { place } = pool.geometry.attributes
  const start = new T.Vector3(place.getX(0), 0, place.getZ(0)).add(pool.position)
  expect(pool.visible).toBe(true)
  expect(rain.touches(start)).toBe(true)
  expect(rain.touches(start.clone().add(new T.Vector3(400, 0, 0)))).toBe(false)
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
    prop.update(1 / fps, 1800, false, false)
    const a = phase()
    prop.update(1 / fps, 1800, false, false)
    expect(Math.abs(Math.sin(phase() - a))).toBeGreaterThan(0.1)
    expect(blades.visible).toBe(false)
  }
  prop.update(1 / 60, 0, false, false)
  expect(blades.visible).toBe(true)
  expect(disc.visible).toBe(false)
  prop.dispose()
  expect(disc.material).toBe(original)
})

it('keeps standing water visible across takeoff without splashing in the air', () => {
  const { p, scene, weather, effects, tick, instances } = rig()
  weather.wetness = 1
  tick()
  const pools = scene.getObjectByName('rain puddles')!
  expect(pools.visible).toBe(true)
  p.ground = false
  p.y += 5
  p.speed = 21
  tick()
  expect(pools.visible).toBe(true)
  expect(instances()).toEqual([])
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

it('anchors a sinking landing to the runway and briefly fans material from only the striking tyre', () => {
  function run(wet: number, sink: number) {
    const { p, weather, tick, spray, effects } = rig()
    weather.wetness = wet
    p.place(0, strips[0].z, 0)
    p.vz = -20
    p.vy = -3
    const mains = p.wheelContacts.slice(0, 2)
    for (const wheel of mains) {
      wheel.surface = sampleSurface(1, p.z, wet)
      wheel.load = 3200
      wheel.speed = 20
    }
    tick()
    mains[0].impacts++
    mains[0].touchdown = sink
    const g = spray()
    function sample() {
      const start = g.instanceCount
      tick(0, 0.2)
      const birth = g.getAttribute('birth'), motion = g.getAttribute('motion')
      const jets: number[][] = [[], []]
      for (let i = start; i < g.instanceCount; i++) {
        const kind = g.getAttribute('shape').getZ(i)
        if (kind !== (wet ? drop : rollDust)) continue
        expect(birth.getY(i)).toBeCloseTo(strips[0].y + (wet ? 0.014 : 0.05), 4)
        jets[Number(birth.getX(i) > 0)].push(motion.getY(i))
      }
      expect(jets.every(j => j.length > 0)).toBe(true)
      return jets
    }
    const landing = sample()
    tick(0, 0.2)
    const roll = sample()
    effects.reset()
    const reset = sample()
    effects.dispose()
    return { landing, roll, reset }
  }
  for (const wet of [0, 1]) {
    const gentle = run(wet, 0.1), firm = run(wet, 3)
    expect(firm.landing[0].length).toBe(gentle.landing[0].length)
    expect(firm.landing[0].every((up, i) => up > gentle.landing[0][i])).toBe(true)
    expect(firm.landing[1]).toEqual(gentle.landing[1])
    expect(firm.roll).toEqual(gentle.roll)
    expect(firm.reset).toEqual(gentle.reset)
  }
})

it('turns the plume gradually in a gust, freezes with the clock and clears wind history on reset', () => {
  const { p, scene, weather, tick, spray, effects } = rig()
  p.speed = 18
  weather.wind.set(4, 0, 0)
  tick(0, 0.2)
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry === spray()) as T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>
  const drift = mesh.material.uniforms.drift.value as T.Vector3
  expect(drift.x).toBe(4)
  weather.wind.set(-8, 0, 3)
  tick(0, 0)
  expect(drift.x).toBe(4)
  tick(0, 0.1)
  expect(drift.x).toBeLessThan(4)
  expect(drift.x).toBeGreaterThan(0)
  expect(drift.z).toBeGreaterThan(0)
  effects.reset()
  tick()
  expect(drift.toArray()).toEqual([-8, 0, 3])
  effects.dispose()
})

it('shares one bounded particle pool between rolling dust, bar spray and cold exhaust', () => {
  const { p, scene, weather, tick, effects } = rig()
  const pools = scene.children.filter(
    (o): o is T.Mesh<T.InstancedBufferGeometry> => o instanceof T.Mesh && o.geometry instanceof T.InstancedBufferGeometry,
  )
  // Snow the propeller lifts, clods of mud and wakes on the water have pools of their own.
  expect(pools).toHaveLength(7)
  const geometry = pools.find(o => o.geometry.getAttribute('shape').count === 6144)!.geometry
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
  p.x = gulf.x
  p.z = gulf.z
  p.ground = false
  p.y = p.clearance + 0.03
  p.gearCompression.fill(0)
  for (let frame = 0; frame < 360; frame++) {
    p.z -= 0.18
    tick(2450)
  }
  expect(kinds()).toEqual(new Set([drop, sprayMist, exhaust]))
  expect(geometry.instanceCount).toBe(6144)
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

it('throws crystals, not water, off a frozen lake that is shot at', () => {
  const scene = new T.Scene(), shots = shotDust(scene)
  const pool = scene.children.find((o) => o instanceof T.Mesh) as T.Mesh<T.InstancedBufferGeometry>
  const at = new T.Vector3(tarn.x, contact(tarn.x, tarn.z, winter).top, tarn.z), up = new T.Vector3(0, 1, 0)
  const kindsThrown = () => {
    shots.update(0.02)
    const kind = pool.geometry.getAttribute('shape')
    return Array.from({ length: pool.geometry.instanceCount }, (_, i) => kind.getZ(i))
  }
  scars.season = () => winter
  shots.impact(at, up, 'terrain')
  const frozen = kindsThrown()
  scars.season = undefined
  shots.impact(at, up, 'terrain')
  expect(frozen.length).toBeGreaterThan(5)
  expect(frozen).not.toContain(drop)
  expect(kindsThrown()).toContain(drop)
  shots.dispose()
})
