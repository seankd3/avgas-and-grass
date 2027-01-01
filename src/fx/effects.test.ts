import * as T from 'three'
import { expect, it } from 'vitest'
import { canCompile, shaderFunction, validate } from '../../tests/shaderProbe'
import { surfaceCurrent } from '../env/water/channel'
import { Plane, neutral, step } from '../flight'
import { altitude, bank, strips } from '../land'
import { inland } from '../worldsim'
import { lake as lakeSpot, nearest, sea, stream } from '../../tests/spots'
import { Atmosphere } from '../weather/atmosphere'
import { sampleSurface } from '../surface'
import { seasonModifiers, type Season } from '../wilderness/seasons'
import { createEffects } from '.'
import { chip, drop, exhaust, particles, rollDust, sprayMist, washDust, waterFlight } from './particles'
import { probe, waterProbe } from './stream'
import { hullWake, wakeAngle } from '../env/water/wake'
import { trails } from './trails'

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
  const wake = hullWake()
  const effects = createEffects(scene, root, weather, wake)
  function tick(rpm = 0, dt = 1 / 60) {
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
    effects.update(dt, p, { running: rpm > 350, rpm }, false)
  }
  function instances() {
    return scene.children
      .filter(
        (o): o is T.Mesh<T.InstancedBufferGeometry> =>
          o.visible && o instanceof T.Mesh && o.geometry instanceof T.InstancedBufferGeometry,
      )
      .map((o) => o.geometry)
  }
  // Pools by role: the 1024-quad spray, and the ribbon pools by capacity.
  function pool(capacity: number, ribbon: boolean) {
    return scene.children.find(
      (o): o is T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial> =>
        o instanceof T.Mesh &&
        o.geometry instanceof T.InstancedBufferGeometry &&
        (o.geometry.getAttribute('birth') as T.InterleavedBufferAttribute).data.count === capacity &&
        'foam' in o.material.uniforms === ribbon,
    )!.geometry
  }
  return { scene, root, p, weather, effects, wake, tick, instances, spray: () => pool(1024, false), air: () => pool(1024, true), tires: () => pool(1536, true) }
}

// Live instances of one kind, with their attributes unpacked.
function live(g: T.InstancedBufferGeometry, kind: number) {
  const out = []
  for (let i = 0; i < g.instanceCount; i++) {
    if (g.getAttribute('shape').getZ(i) !== kind) continue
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

it('draws the float run from the immersed hulls even without wheel meshes', () => {
  const { p, root, scene, tick, effects, wake, spray, air } = rig()
  root.remove(...root.children.filter(o => o.name.endsWith(' axle')))
  p.floats = true
  p.place(gulf.x, gulf.z, 0)
  p.pitch = .14
  p.vz = -15
  for (let i = 0; i < 12; i++) {
    p.tick({ ...neutral, rpm: 0 })
    if (i % 2) tick()
  }
  const [left, right] = p.floatContacts!
  expect(left.x).toBeLessThan(p.x - 1)
  expect(right.x).toBeGreaterThan(p.x + 1)
  expect(left.beam).toBeGreaterThan(0)
  expect(left.spray).toBeGreaterThan(0)
  expect(left.depth).toBeGreaterThan(p.wheelContacts[0].water)
  const path = wake.uniforms.keelPath.value
  expect(path[0].x).toBe(left.x)
  expect(path[path.length / 2].x).toBe(right.x)
  expect(live(spray(), drop).length).toBeGreaterThan(0)
  expect(live(spray(), sprayMist).length).toBeGreaterThan(0)
  expect(live(air(), 1)).toHaveLength(0)
  expect(finite(scene)).toBe(true)
  const old = path.map(k => k.toArray())
  tick(0, 0)
  expect(path.map(k => k.toArray())).toEqual(old)
  p.y += 6
  p.tick(neutral)
  tick()
  expect(p.floatContacts!.every(c => c.beam === 0)).toBe(true)
  expect(path[0].w).toBe(0)
  expect(path.some(k => k.w > 0)).toBe(true)
  effects.reset()
  expect(path.every(k => k.w === 0)).toBe(true)
  effects.dispose()
})

it('only throws spray from the immersed float in a bank', () => {
  const { p, tick, effects, wake, spray } = rig()
  p.floats = true
  p.place(gulf.x, gulf.z, 0)
  p.pitch = .14
  p.y = 1.78
  p.bank = .17
  p.vz = -17
  p.tick({ ...neutral, rpm: 0 })
  tick(0, 1 / 30)
  const [left, right] = p.floatContacts!
  expect(left.beam).toBe(0)
  expect(right.beam).toBeGreaterThan(0)
  const path = wake.uniforms.keelPath.value
  expect(path[0].w).toBe(0)
  expect(path[path.length / 2].w).toBeGreaterThan(0)
  const particles = spray()
  expect(particles.instanceCount).toBeGreaterThan(0)
  for (let i = 0; i < particles.instanceCount; i++) {
    expect(particles.getAttribute('birth').getX(i)).toBeGreaterThan(p.x)
    expect(particles.getAttribute('shape').getW(i)).toBeCloseTo(right.y, 4)
  }
  effects.dispose()
})

it('leaves Kelvin arms and whitewater on the water, and stops above it', () => {
  const { p, tick, effects, air, instances } = rig()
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
  const wakes = live(air(), 1)
  // Two outboard arms and two whitewater tracks.
  expect(wakes).toHaveLength(4)
  const arms = wakes.filter((w) => w.lateral !== 0)
  expect(arms.map((w) => Math.sign(w.lateral)).sort()).toEqual([-1, 1])
  expect(wakes.filter((w) => w.lateral === 0).every((w) => w.life > arms[0].life)).toBe(true)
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
      lines = trails(scene, new T.Texture())
    const at = new T.Vector3()
    lines.wake(1, at, 0, speed, depth, 0, 0)
    at.z -= 2
    lines.wake(1, at, 0.1, speed, depth, 0, 0)
    lines.update(0.1)
    const g = (scene.children[1] as T.Mesh<T.InstancedBufferGeometry>).geometry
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

it('throws a rooster tail and sunlit mist that grow with speed and water depth', () => {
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
    const mist = live(g, sprayMist)
    const sunlit = mist.filter((m) => m.rgb[0] > m.rgb[2]).length
    expect(finite(scene)).toBe(true)
    effects.dispose()
    return { drops, sunlit }
  }
  const taxi = throw_(5, 0.3),
    run = throw_(18, 0.3),
    film = throw_(18, 0.015)
  expect(run.drops).toBeGreaterThan(taxi.drops * 1.5)
  expect(run.sunlit).toBeGreaterThan(taxi.sunlit)
  expect(run.drops).toBeGreaterThan(film.drops * 1.3)
})

it('skates, chips crystals and kicks powder on lake ice, never a liquid wake', () => {
  const { p, tick, effects, spray, air, tires, scene, weather } = rig(winter)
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
  expect(live(air(), 1)).toHaveLength(0)
  expect(live(air(), 4)).toHaveLength(0)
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

it('keeps banked propwash ripple rings flat on the water surface', () => {
  const { p, tick, effects, air, scene } = rig()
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
  const g = air()
  const birth = g.getAttribute('birth')
  const shape = g.getAttribute('shape')
  let rings = 0
  for (let i = 0; i < g.instanceCount; i++) {
    if (shape.getZ(i) !== 4) continue
    rings++
    expect(birth.getY(i)).toBeCloseTo(0.02, 4)
  }
  expect(rings).toBeGreaterThan(3)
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
  const wakesBefore = live(run.air(), 1).length
  expect(wakesBefore).toBeGreaterThan(0)
  run.p.x = dryX + 2
  run.p.y = altitude(run.p.x, run.p.z) + run.p.clearance
  run.p.ground = true
  run.p.gearCompression = run.p.gearRest
  run.p.z -= 0.8
  run.tick()
  expect(live(run.air(), 1).length).toBe(wakesBefore)
  run.effects.dispose()
})

it('rings and blows mist off open water under a low running prop, and nowhere else', () => {
  function blast(rpm: number, height: number, season?: Season, x = gulf.x, z = gulf.z, throttle = 1, speed = 3) {
    const { p, tick, effects, spray, air, scene } = rig(season)
    p.x = x
    p.z = z
    p.ground = false
    p.gearCompression.fill(0)
    p.y = level({ x, z }) + height
    if (bank(x, z) < 0) p.y = height
    p.speed = speed
    p.vz = -speed
    p.throttle = throttle
    for (let i = 0; i < 60; i++) {
      p.z -= speed / 60
      tick(rpm)
    }
    const rings = live(air(), 4)
    const mist = live(spray(), sprayMist).length
    expect(finite(scene)).toBe(true)
    effects.dispose()
    return { rings, mist }
  }
  const low = blast(2450, 3)
  expect(low.rings.length).toBeGreaterThan(3)
  expect(low.mist).toBeGreaterThan(10)
  const fast = blast(2450, 3, undefined, gulf.x, gulf.z, 1, 20)
  expect(fast.mist).toBeLessThan(low.mist / 4)
  expect(fast.rings.length).toBeLessThan(low.rings.length)
  // Rings expand.
  for (const r of low.rings) expect(r.lateral).toBeGreaterThan(0)
  const high = blast(2450, 10),
    cruise = blast(1400, 3, undefined, gulf.x, gulf.z, 0.2)
  expect(high.mist).toBeLessThan(low.mist)
  expect(high.rings.length).toBeLessThan(low.rings.length)
  expect(cruise.mist).toBeLessThan(low.mist)
  // Still water on the tarn: rings, but nothing to carry them.
  const tarnRings = blast(2450, 3, undefined, tarn.x, tarn.z).rings
  expect(tarnRings.length).toBeGreaterThan(0)
  expect(tarnRings.every((r) => r.rgb[0] === 0 && r.rgb[1] === 0)).toBe(true)
  for (const quiet of [blast(0, 3), blast(650, 3, undefined, gulf.x, gulf.z, 0), blast(2450, 20), blast(2450, 3, winter, tarn.x, tarn.z)]) {
    expect(quiet.rings).toHaveLength(0)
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

  const { p, tick, effects, instances, air, spray, scene } = rig()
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
  const wakes0 = live(air(), 1).length
  const spray0 = spray().instanceCount
  expect(wakes0).toBeGreaterThan(0)
  for (const dt of [NaN, -0.5, 0, Infinity]) {
    p.z -= 0.4
    tick(2450, dt)
  }
  expect(live(air(), 1).length).toBe(wakes0)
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

it('keeps every tyre spray birth through wet patches at 20 and 120 frames per second', () => {
  function rollout(batch: number) {
    const { p, effects, tick, spray, weather } = rig()
    p.place(0, -50, 0)
    p.vz = -20
    p.surfaceWetness = weather.wetness = 1
    tick(0, 0)
    const input = { ...neutral, engine: 0, rpm: 0, pitch: 1 }
    const samples = []
    for (let i = 0; i < 120; i++) {
      p.tick(input)
      samples.push(p.wheelContacts.map((w, j) => ({ ...p.impacts.spray[j], mm: w.surface?.puddle ?? 0 })))
      effects.wheels(p, step, i % batch * step)
      if (i % batch === batch - 1) tick(0, batch * step)
    }
    const g = spray()
    const births = []
    const birth = g.getAttribute('birth'), motion = g.getAttribute('motion')
    let missed = 0
    for (let j = 0; j < g.instanceCount; j++) {
      if (![drop, sprayMist].includes(g.getAttribute('shape').getZ(j))) continue
      const t = birth.getW(j)
      const x = birth.getX(j), z = birth.getZ(j)
      const k = Math.max(0, Math.ceil(t / step - .00001) - 1)
      const idx = Math.abs(x) < .48 ? 2 : x < 0 ? 0 : 1
      const at = samples[k][idx]
      expect(Math.abs(at.x - x)).toBeLessThan(.25)
      expect(Math.abs(at.z - z)).toBeLessThan(.35)
      if (at.mm > 0 && !samples[k - k % 6 + 5][idx].mm) missed++
      births.push([t, x, z, motion.getX(j), motion.getY(j), motion.getZ(j)])
    }
    effects.dispose()
    return { births, missed, samples }
  }
  const slow = rollout(6), fast = rollout(1)
  console.log('Wet rollout births and births in pools gone by frame end', slow.births.length, slow.missed)
  expect(slow.births.length).toBeGreaterThan(50)
  expect(slow.missed).toBeGreaterThan(0)
  expect(slow.births).toEqual(fast.births)
  expect(slow.samples.some(([a, b]) => a.mm > 0 && a.rush > b.rush || b.mm > 0 && b.rush > a.rush)).toBe(true)
})

it('flings water from both shoulders, follows a turn and sheds less off the tread under braking', () => {
  const { p, tick, effects, spray } = rig()
  p.place(0, -50, 0)
  const w = p.wheelContacts[0]
  w.speed = 19
  w.load = 3100
  w.surface = { ...sampleSurface(0, -50, 1), puddle: 9 }
  const sheet = p.impacts.spray[0]
  sheet.x = sheet.z = 0
  w.waterLevel = 8
  function run(brake: number, turn: boolean) {
    effects.reset()
    tick(0, 0)
    w.brake = brake
    sheet.vx = turn ? w.speed : 0
    sheet.vz = turn ? 0 : -w.speed
    for (let i = 0; i < 12; i++) effects.wheels(p, step, i * step)
    tick(0, 12 * step)
    const g = spray(), motion = g.getAttribute('motion')
    return Array.from({ length: g.instanceCount }, (_, i) =>
      turn ? [motion.getZ(i), motion.getX(i)] : [motion.getX(i), -motion.getZ(i)])
  }
  const moving = run(0, false)
  expect(moving.some(([side]) => side > 1)).toBe(true)
  expect(moving.some(([side]) => side < -1)).toBe(true)
  expect(moving.every(([, along]) => along > 0 && along < w.speed)).toBe(true)
  expect(moving).toEqual(run(0, true))
  expect(moving.some(([, along]) => along < .2 * w.speed)).toBe(true)
  expect(run(1, false).every(([, along]) => along >= .2 * w.speed)).toBe(true)
  p.weather.temperature = -5
  expect(run(0, true)).toHaveLength(0)
  effects.dispose()
})

it('throws more spray from a full depression and none from an airborne or frozen wheel', () => {
  const { p, weather, effects, tick, spray } = rig()
  weather.wetness = 1
  const wheel = p.wheelContacts[0]
  wheel.load = 3200
  wheel.speed = 21
  // Traverse the left wheel line on the home strip. The broad wet
  // film still throws a little spray on the high spots.
  const patches = Array.from({ length: 400 }, (_, j) => sampleSurface(-1.07, -j, 1))
  const deep = patches.find(s => (s.puddle ?? 0) > 6)!
  const firm = patches.find(s => s.puddle === undefined)!
  expect(deep).toBeDefined()
  expect(firm).toBeDefined()
  function drops(patch: typeof deep) {
    effects.reset()
    wheel.surface = patch
    tick(0, .2)
    return live(spray(), drop).length
  }
  const film = drops(firm)
  expect(film).toBeGreaterThan(0)
  expect(drops(deep)).toBeGreaterThan(film * 2)
  p.ground = false
  p.y += 5
  expect(drops(deep)).toBe(0)
  p.y -= 5
  p.ground = true
  weather.set({ temp: -8 }, 0)
  expect(drops(deep)).toBe(0)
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
        expect(birth.getY(i)).toBeCloseTo(strips[0].y + (wet ? 0.014 : 0.072), 4)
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

it('carries mist downwind before heavy drops and aligns streaks with the falling arc', () => {
  const drag = shaderFunction(waterFlight, 'sprayDrag'), travel = shaderFunction(waterFlight, 'sprayTravel')
  const fall = shaderFunction(waterFlight, 'sprayFall'), arc = shaderFunction(waterFlight, 'sprayArc')
  const mist = drag(true, .08), light = drag(false, .005), heavy = drag(false, .018)
  const offset = (k: number) => arc(0, 4, .3, travel(k, .3))
  expect(offset(mist)).toBeGreaterThan(offset(light))
  expect(offset(light)).toBeGreaterThan(offset(heavy))
  for (const k of [mist, light, heavy]) {
    const terminal = fall(0, k)
    const height = (t: number) => arc(3, terminal, t, travel(k, t))
    expect(height(0)).toBe(0)
    expect(height(.1)).toBeGreaterThan(0)
    expect(height(.8)).toBeLessThan(0)
    for (const t of [.02, .3, .48]) {
      const derivative = (height(t + .0001) - height(t - .0001)) / .0002
      expect(derivative).toBeCloseTo(terminal + (3 - terminal) * (1 - k * travel(k, t)), 5)
    }
  }
})

it.skipIf(!canCompile)('compiles the water and dust particle shader', () => {
  const batch = particles(new T.Scene(), 4, new T.Texture())
  const material = batch.mesh.material
  validate(material.vertexShader, '', 'vert')
  validate(material.fragmentShader)
  batch.dispose()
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
  // Snow the propeller lifts and clods of mud have pools of their own.
  expect(pools).toHaveLength(6)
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
