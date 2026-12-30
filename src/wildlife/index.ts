import * as T from 'three'
import { clamp, smooth } from '../land'
import { calls } from './audio'
import { Behavior, bird, stature, type Action, type Mammal, type Species } from './behavior'
import { batch } from './distance'
import { cellSize, populate, type Animal, type Habitat } from './habitat'
import { gathering, run, shoulder } from './herd'
import { blow, touching, tumble, weight } from './impact'
import { carcassDays, expire, remember, type Kill } from './kills'
import { footfall, lightFrom, type Sense } from './senses'
import { follow, leave } from './travel'
import { strike } from './wounds'
import { standing, type Standing } from '../collision'
import type { WalkMap } from './paths'
import type { Ear } from '../audio/point'
import { anatomy, cycle, footfalls } from './rig'
import { unpackPart, type Part } from '../render/geometry'
import { unpackCoat, type CoatPart } from './parts'

type Options = Habitat & {
  sound?: { readonly context?: AudioContext; muted: boolean; bus(name: 'environment'): AudioNode | undefined }
  /** What stands in the way. Left out, the habitat's own obstacles. */
  solids?: Pick<Standing, 'clear' | 'open'>
  /** The way round things to the pilot. */
  ways?: Pick<WalkMap, 'toward'>
  /** The career's list of kills, added to in place. */
  kills?: () => Kill[]
  /** A foot coming down near the pilot, facing (dx, dz). */
  print?(species: Mammal, x: number, z: number, dx: number, dz: number): void
}
type Plane = { x: number; y: number; z: number; throttle: number }
/** Optional surroundings for a pedestrian encounter. */
export type Env = {
  /** Air velocity, m/s, toward +x/+z. */
  wind?: { x: number; z: number }
  dog?: { x: number; z: number; alert?: boolean }
  /** Sine of the sun's height. Full daylight when left out. */
  sun?: number
  /** Career day, for how long carcasses lie. */
  day?: number
}
type Model = ReturnType<typeof anatomy>
type Rig = ReturnType<Model['rig']>
const radius = 5,
  berth = 16, // m of clear ground around a pilot who has only just arrived
  nearLimit = 4
// Lines of sight checked per update, and how often each animal needs its own.
const glances = 4,
  glanceEvery = 0.25
const capacity = (radius * 2 + 1) ** 2 * 19

export function createWildlife(scene: T.Scene, options: Options) {
  const root = new T.Group()
  root.name = 'Wildlife'
  scene.add(root)
  const plots = new Map<number, Animal[]>()
  const models = new Map<Mammal, Model>(),
    rigs = new Map<Mammal, Rig[]>()
  // Prefetch before a mammal reaches its close LOD. Keep drawing the
  // silhouette if the worker is busy or a teleport skips the lead-in.
  const requested = new Set<Mammal>()
  const batches = new Map<Species, ReturnType<typeof batch>>()
  const feathered = new Map<Species, ReturnType<typeof batch>>()
  type ModelData =
    | { species: Mammal; parts: CoatPart[] }
    | { species: Species; shape: Part; motion: Float32Array; detailed: boolean }
  const worker =
    typeof Worker === 'undefined'
      ? undefined
      : new Worker(new URL('./coat.worker.ts', import.meta.url), { type: 'module' })
  if (worker)
    worker.onmessage = ({ data }: MessageEvent<ModelData>) => {
      if ('shape' in data) {
        const g = unpackPart(data.shape)
        g.setAttribute('motion', new T.BufferAttribute(data.motion, 1))
        const group = batch(root, data.species, capacity, g)
        group.mesh.visible = false
        const target = data.detailed ? feathered : batches
        target.set(data.species, group)
      } else {
        models.set(data.species, anatomy(data.species, data.parts.map(unpackCoat)))
        rigs.set(data.species, [])
      }
    }
  function prepare(species: Mammal) {
    if (!worker || requested.has(species)) return
    requested.add(species)
    worker.postMessage(species)
  }
  const solids = options.solids ?? standing(options.obstacles),
    clear = (p: T.Vector3) => solids.clear(p),
    height = options.surface ?? options.altitude
  const voices = calls()
  const plane = new T.Vector3(),
    next = new T.Vector3(),
    from = new T.Vector3(),
    to = new T.Vector3(),
    waypoint = { x: 0, z: 0 }
  const bounds = new T.Sphere(),
    frustum = new T.Frustum(),
    clip = new T.Matrix4()
  let lastX = Infinity,
    lastZ = Infinity,
    time = 0,
    threat = 0,
    attacker: Species | undefined,
    looks = 0,
    light = 1,
    noise = 0,
    low = false,
    surroundings: Env = {}
  const unsaved: Kill[] = []
  let kills = options.kills?.() ?? unsaved
  // Pilot ground velocity between updates, for reading approach against retreat.
  const last = new T.Vector3(NaN, NaN, NaN),
    walk = { x: 0, z: 0 }
  const offset = { x: 0, z: 0 },
    sense: Sense = { offset }
  const ear: Ear = { position: last, quaternion: new T.Quaternion(), cabin: false }
  const carcasses: T.Vector3[] = []
  /** Takes one out of its band, and off the trail so nobody waits for it. */
  function remove(animals: Animal[], k: number) {
    animals.splice(k, 1)[0].travel = undefined
  }
  // The animals grown in a cell, less those the pilot has killed there, whose carcasses lie where they fell.
  function grow(i: number, j: number, hour: number) {
    const animals = populate(i, j, hour, options, clear)
    const day = surroundings.day ?? 0
    for (const kill of kills) {
      if (kill.i !== i || kill.j !== j) continue
      const at = animals.findIndex((a) => a.id.k === kill.k && a.brain.species === kill.species)
      if (at >= 0) remove(animals, at)
      if (day - kill.day > carcassDays) continue
      const brain = new Behavior(kill.species, kill.nerve)
      brain.hp = 0
      brain.action = 'dead'
      brain.age = 10
      const { x, z, yaw, scale, k } = kill
      animals.push({
        p: new T.Vector3(x, height(x, z), z), flight: 0, yaw, course: yaw, scale, brain, elapsed: 0,
        id: { i, j, k }, band: animals, view: 0, looked: -Infinity, kill,
      })
    }
    return animals
  }
  function died(a: Animal) {
    if (a.kill || a.brain.hp) return
    a.kill = {
      ...a.id, species: a.brain.species, x: a.p.x, z: a.p.z, yaw: a.yaw, scale: a.scale, nerve: a.brain.nerve,
      day: surroundings.day ?? 0,
    }
    remember(kills, a.kill)
  }
  function stream(player: T.Vector3, hour: number) {
    const record = options.kills?.() ?? unsaved
    if (record !== kills) {
      // Another career: its own dead, and none of the last one's.
      kills = record
      plots.clear()
      lastX = Infinity
    }
    const x = Math.floor(player.x / cellSize),
      z = Math.floor(player.z / cellSize)
    if (x === lastX && z === lastZ) return
    lastX = x
    lastZ = z
    expire(kills, surroundings.day ?? 0)
    const keep = new Set<number>()
    for (let i = x - radius; i <= x + radius; i++)
      for (let j = z - radius; j <= z + radius; j++) {
        const id = i * 65536 + j
        keep.add(id)
        if (!plots.has(id)) {
          const animals = grow(i, j, hour)
          for (let k = animals.length - 1; k >= 0; k--) {
            const { p, flight, kill } = animals[k]
            if (!flight && !kill && Math.hypot(p.x - player.x, p.z - player.z) < berth) remove(animals, k)
          }
          plots.set(id, animals)
        }
      }
    // Whoever has walked in from a cell that is now out of range stays until they are too.
    for (const [id, animals] of plots)
      if (!keep.has(id) && !animals.some((a) => !a.flight && Math.max(Math.abs(a.p.x - player.x), Math.abs(a.p.z - player.z)) < radius * cellSize))
        plots.delete(id)
  }

  // 0..1 commotion when the dog is working the ground between the pilot and an animal.
  function commotion(p: T.Vector3, player: T.Vector3) {
    const dog = surroundings.dog
    if (!dog) return 0
    const bx = p.x - player.x,
      bz = p.z - player.z,
      ux = dog.x - player.x,
      uz = dog.z - player.z
    const d = Math.hypot(bx, bz),
      along = (ux * bx + uz * bz) / d
    const between = along > 0.5 && along < d && Math.abs(ux * bz - uz * bx) / d < 8 && Math.hypot(ux, uz) < 20
    return between ? (dog.alert ? 1 : 0.5) : 0
  }
  function nearestCarcass(p: T.Vector3) {
    let best: T.Vector3 | undefined,
      nearest = 180
    for (const c of carcasses) {
      const d = Math.hypot(c.x - p.x, c.z - p.z)
      if (d < nearest) {
        nearest = d
        best = c
      }
    }
    return best
  }
  // A caribou or Dall sheep that bolts takes the band with it.
  function spread(a: Animal) {
    const s = a.brain.species
    if ((s !== 'caribou' && s !== 'sheep') || a.brain.action !== 'flee') return
    for (const animals of plots.values())
      for (const m of animals)
        if (m.brain.species === s && m.p.distanceToSquared(a.p) < 40 ** 2 && m.brain.alarm()) spread(m)
  }
  function react(a: Animal, before: Action) {
    if (before !== 'flee') spread(a)
  }
  // How open the line from an animal's eyes to the pilot's is.
  function glance(a: Animal, player: T.Vector3) {
    const { p, brain } = a
    from.set(p.x, p.y + stature[brain.species] * a.scale * (0.85 + brain.rise * 0.8), p.z)
    const n = Math.ceil(Math.hypot(player.x - p.x, player.z - p.z) / 5)
    for (let k = 1; k < n; k++) {
      const t = k / n
      if (height(from.x + (player.x - from.x) * t, from.z + (player.z - from.z) * t) > from.y + (player.y - from.y) * t) return 0
    }
    return solids.open(from, player)
  }
  // Whether something solid keeps a blow from landing, at the shoulders and at the waist alike.
  function barred(p: T.Vector3, player: T.Vector3) {
    from.set(p.x, p.y + 1, p.z)
    return !solids.open(from, player, true) && !solids.open(from, to.copy(player).setY(player.y - 0.7), true)
  }

  function animate(a: Animal, dt: number, player: T.Vector3, onFoot: boolean, noiseRange: number) {
    const { brain: b, p, flight } = a
    if (a.loose) {
      b.age += dt
      if (tumble(a, dt, height) && a.kill) {
        a.kill.x = p.x
        a.kill.z = p.z
        a.kill.yaw = a.yaw
      }
      return
    }
    const dx = player.x - p.x,
      dz = player.z - p.z
    const distance = Math.hypot(dx, dz),
      engine = noiseRange > 0 && plane.distanceToSquared(p) < noiseRange ** 2
    // Same ground up close; across a slope, scent and sight still carry.
    const contact = onFoot && Math.abs(player.y - p.y) < 3.3 + distance * 0.3
    const feed = b.species === 'raven' && b.hp ? nearestCarcass(p) : undefined
    offset.x = -dx
    offset.z = -dz
    sense.wind = surroundings.wind
    sense.approach = distance > 0 ? -(walk.x * dx + walk.z * dz) / distance : 0
    if (contact && b.hp && !flight) {
      if (distance < 135 && looks > 0 && time - a.looked > glanceEvery) {
        looks--
        a.looked = time
        a.view = glance(a, player)
      }
      sense.view = a.view
      sense.light = light
      sense.noise = noise
      sense.low = low
      sense.facing = distance > 0 ? (Math.sin(a.yaw) * dx + Math.cos(a.yaw) * dz) / distance : 1
      sense.barred = b.action === 'charge' && distance < 1.65 && barred(p, player)
    } else sense.barred = false
    const dog = contact && b.species === 'bear' ? commotion(p, player) : 0
    sense.dog = dog
    sense.carcass = feed ? Math.hypot(feed.x - p.x, feed.z - p.z) : undefined
    const before = b.action, stride = b.stride
    const blow = b.step(dt, contact ? distance : Infinity, engine, sense)
    if (blow) attacker = b.species
    threat += blow
    react(a, before)
    if (contact && !b.blind) {
      a.seen ??= { x: 0, z: 0 }
      a.seen.x = player.x
      a.seen.z = player.z
    }
    if (b.call) {
      const sound = options.sound,
        bus = sound?.bus('environment')
      if (sound?.context && bus && !sound.muted) voices.play(sound.context, bus, b.call, p, b.alert, ear)
      b.call = undefined
    }
    if (!b.hp) {
      if (flight) p.y = Math.max(height(p.x, p.z), p.y - 9.81 * b.age * dt)
      return
    }
    if (flight) a.course += dt * (0.18 + b.nerve * 0.14)
    // Ravens glide in on a carcass, then hold a ring over it: inward outside, outward inside.
    const ring = 14 + 10 * b.nerve,
      reach = feed ? Math.hypot(feed.x - p.x, feed.z - p.z) : Infinity
    if (feed && b.action !== 'flee')
      a.course = Math.atan2(feed.x - p.x, feed.z - p.z) + (Math.PI / 2) * (1 - clamp((reach - ring) / ring, -0.5, 1))
    const band = flight || b.action === 'flee' ? undefined : gathering(a)
    if (!flight && b.action !== 'flee') b.effort = 1
    let trail: number | undefined
    if (options.trails && !flight) {
      if (b.action === 'graze' || b.action === 'walk') trail = follow(a, dt, options.trails)
      // A raised head only stops it. Anything more takes it off the trail.
      else if (a.travel && b.action !== 'listen') leave(a, 40 + 40 * b.nerve)
    }
    if (band && !a.travel) {
      // Drift back to the band, at a trot from far off.
      const x = band.x - p.x,
        z = band.z - p.z,
        stray = Math.hypot(x, z)
      if (stray > band.spread) {
        b.follow()
        b.effort = 1 + 2.5 * smooth(band.spread, band.spread * 2, stray)
        a.course = Math.atan2(x, z)
      }
    }
    let target = trail ?? a.course + 0.27 * Math.sin(time * 0.34 + b.nerve * 2)
    // A bear standing off a dog watches the dog.
    if (b.alert && dog && surroundings.dog && (b.action === 'stand' || b.action === 'warn'))
      target = Math.atan2(surroundings.dog.x - p.x, surroundings.dog.z - p.z)
    else if (b.alert) {
      // At where it knows the pilot to be, and round a building rather than into it.
      const round = b.action === 'charge' && !b.blind && options.ways?.toward(p.x, p.y, p.z, waypoint)
      const at = round ? waypoint : (a.seen ?? player)
      target = Math.atan2(at.x - p.x, at.z - p.z)
    } else if (b.action === 'listen') target = Math.atan2(dx, dz)
    else if (b.action === 'search' && a.seen) {
      // Straight to where it last had the pilot, then round about in a widening ring.
      const reach = Math.max(0, b.age - 3) * 0.9,
        at = b.age * 0.9 + b.nerve * 6
      target = Math.atan2(a.seen.x + Math.sin(at) * reach - p.x, a.seen.z + Math.cos(at) * reach - p.z)
    } else if (b.action === 'flee') {
      if (engine || b.age < 0.4) {
        // The band leaves as one, from wherever its middle is. A loner picks its own line.
        const all = flight ? undefined : gathering(a),
          threat = engine ? plane : player
        a.course = Math.atan2((all ?? p).x - threat.x, (all ?? p).z - threat.z) + (all ? 0 : (b.nerve - 0.5) * 1.4)
      }
      target = flight ? a.course : run(a, a.course)
    }
    const turn = target - a.yaw,
      // Big wings wheel away from an aircraft through a banked arc, not a snap turn.
      rate = b.species === 'eagle' ? 1.1 : flight ? 2.4 : b.action === 'listen' ? 0.9 : 4.8
    a.yaw += clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -dt * rate, dt * rate)
    if (!b.speed || (b.action === 'charge' && distance < 1.22)) return
    const x = p.x + Math.sin(a.yaw) * b.speed * dt,
      z = p.z + Math.cos(a.yaw) * b.speed * dt
    if (flight) {
      const y = height(x, z)
      const lift = feed ? flight * (0.4 + 0.6 * smooth(ring, 90, reach)) : flight
      next.set(x, Math.max(y + 6, p.y + clamp(Math.max(0, y) + lift - p.y, -dt * 5, dt * 5)), z)
    } else {
      // Slide along the trunk if only one axis is blocked. Turning in place here
      // fights the pursuit steering, leaving a charge stuck on the first tree.
      const valid = (x: number, z: number) => {
        const y = height(x, z)
        next.set(x, y, z)
        return y >= 0.34 && Math.abs(y - p.y) <= 0.1 + dt * b.speed * 0.85 && clear(next)
      }
      if (
        !valid(x, z) &&
        !(Math.abs(z - p.z) > 0.001 && valid(p.x, z)) &&
        !(Math.abs(x - p.x) > 0.001 && valid(x, p.z))
      ) {
        a.course = a.yaw + 1.8
        if (a.travel) a.travel.skirt = 1
        a.yaw += dt * 5
        return
      }
    }
    p.copy(next)
    // No two of a band stand in the same place.
    if (a.band.length > 1 && !flight && shoulder(a, to.copy(p))) {
      const y = height(to.x, to.z)
      if (y >= 0.34 && Math.abs(y - p.y) < 0.6 && clear(to.setY(y))) p.copy(to)
    }
    if (options.print && !flight && distance < 60) {
      const sin = Math.sin(a.yaw), cos = Math.cos(a.yaw)
      footfalls(b, stride, a.scale, (right, ahead) =>
        options.print!(b.species as Mammal, p.x + cos * right + sin * ahead, p.z - sin * right + cos * ahead, sin, cos))
    }
  }

  function show(a: Animal, close: boolean, playerPosition: T.Vector3) {
    const { brain: b, p, scale, yaw } = a,
      s = b.species
    if (close && s !== 'eagle' && s !== 'raven' && models.has(s)) {
      const pool = rigs.get(s)!
      let rig = pool.find((r) => !r.root.visible)
      if (!rig) {
        rig = models.get(s)!.rig()
        pool.push(rig)
        root.add(rig.root)
      }
      rig.root.visible = true
      rig.root.position.copy(p)
      // Estimate the tangent plane under the paws, independent of camera direction.
      const dx = Math.sin(yaw) * 0.6,
        dz = Math.cos(yaw) * 0.6
      const pitch = Math.atan2(height(p.x - dx, p.z - dz) - height(p.x + dx, p.z + dz), 1.2)
      const bank = Math.atan2(height(p.x + dz, p.z - dx) - height(p.x - dz, p.z + dx), 1.2)
      rig.root.rotation.set(pitch, yaw, bank, 'YXZ')
      rig.pose(b, time, scale, p.distanceToSquared(playerPosition) < 12 ** 2)
    } else {
      if (bird(s)) {
        const raven = s === 'raven'
        // Alternate powered strokes with a shallow V. The fingertips trail
        // the shoulders on recovery and flatten out on the power stroke.
        const cycle = time * (raven ? 22 : 10.6) + b.nerve * 6.28
        const air = time * (raven ? 1.47 : 0.73) + b.nerve * 5
        const effort = raven ? 0.89 * smooth(-0.91, -0.18, Math.sin(air)) : smooth(0.16, 0.79, Math.sin(air))
        const glide = (raven ? 0.073 : 0.104) + 0.021 * Math.sin(air * 2)
        const wing = glide + 0.68 * effort * Math.sin(cycle)
        const bend = -0.034 + effort * (0.357 * Math.cos(cycle - 0.19) + 0.19)
        const detailed = p.distanceToSquared(playerPosition) < 32 ** 2 ? feathered.get(s) : undefined
        const group = detailed ?? batches.get(s)
        group?.add(p, yaw, scale, b.hp ? wing : 0, !b.hp, b.hp ? bend : 0)
      } else {
        // Whole turns are dropped so that the GPU keeps the fraction.
        const place = cycle(s, b.stride, scale) % (2 * Math.PI)
        batches.get(s)?.add(p, yaw, scale, place, !b.hp, b.hp ? b.speed : 0)
      }
    }
  }
  const close: Animal[] = []
  function update(dt: number, camera: T.Camera, aircraft: Plane, onFoot: boolean, hour = 17, env: Env = {}) {
    dt = dt > 0 ? Math.min(dt, 1) : 0
    threat = 0
    time += dt
    surroundings = env
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    camera.getWorldQuaternion(ear.quaternion as T.Quaternion)
    ear.cabin = !onFoot
    const player = camera.position
    // A teleport or boarding reads as standing still.
    const vx = (player.x - last.x) / dt,
      vz = (player.z - last.z) / dt,
      paced = Math.hypot(vx, vz) < 15
    walk.x = paced ? vx : 0
    walk.z = paced ? vz : 0
    last.copy(player)
    noise = footfall(Math.hypot(walk.x, walk.z))
    low = onFoot && player.y - height(player.x, player.z) < 1.35
    light = env.sun === undefined ? 1 : lightFrom(env.sun)
    looks = glances
    plane.copy(aircraft)
    const noiseRange = aircraft.throttle > 0.01 ? 27 + aircraft.throttle * 112 : 0
    stream(player, hour)
    if (options.sound?.muted || !dt) voices.stop()
    else voices.update(ear)
    for (const pool of rigs.values()) for (const r of pool) r.root.visible = false
    for (const batch of batches.values()) batch.mesh.count = 0
    for (const batch of feathered.values()) batch.mesh.count = 0
    close.length = 0
    carcasses.length = 0
    for (const animals of plots.values())
      for (const a of animals) if (!a.brain.hp && !a.flight) carcasses.push(a.p)
    for (const animals of plots.values())
      for (const a of animals) {
        const d2 = a.p.distanceToSquared(player)
        const species = a.brain.species
        if (d2 < 180 ** 2 && species !== 'eagle' && species !== 'raven') prepare(species)
        a.elapsed += dt
        const visible = d2 <= 610 ** 2 && frustum.intersectsSphere(bounds.set(a.p, 3.4))
        if (dt && (visible || d2 < 85 ** 2 || a.elapsed > 0.105 + a.brain.nerve * 0.11)) {
          animate(a, a.elapsed, player, onFoot, noiseRange)
          a.elapsed = 0
        }
        if (!visible) continue
        if (d2 < (a.brain.species === 'bear' ? 40 : 26) ** 2 && !a.flight) close.push(a)
        else show(a, false, player)
      }
    close.sort((a, b) => a.p.distanceToSquared(player) - b.p.distanceToSquared(player))
    close.forEach((a, i) => show(a, i < nearLimit, player))
    for (const batch of batches.values()) batch.finish()
    for (const batch of feathered.values()) batch.finish()
  }

  function trace(ray: T.Ray, maxDistance: number) {
    let hit: { victim: Animal; distance: number; damage: number } | null = null
    for (const animals of plots.values())
      for (const victim of animals) {
        if (!victim.brain.hp) continue
        const wound = strike(ray, victim)
        if (wound && wound.distance < (hit?.distance ?? maxDistance)) hit = { victim, ...wound }
      }
    return hit
  }
  // A gunshot at (x, z). Wounds are applied separately, through `shot`.
  function startle(x: number, z: number) {
    for (const animals of plots.values())
      for (const a of animals) {
        const before = a.brain.action
        a.brain.startle(Math.hypot(a.p.x - x, a.p.z - z))
        react(a, before)
      }
  }
  function wound(a: Animal | undefined, damage: number) {
    if (!a) return
    const before = a.brain.action
    a.brain.shot(Math.max(0, damage))
    react(a, before)
    died(a)
  }
  // Standalone ray API. Bound the ray at the first world obstruction.
  function hit(ray: T.Ray, damage: number, maxDistance = 160) {
    const result = trace(ray, maxDistance)
    startle(ray.origin.x, ray.origin.z)
    wound(result?.victim, damage * (result?.damage ?? 0))
    return result?.distance ?? null
  }

  // On foot, each ray is tested before physics decides which surface was first.
  // Damage applies on confirmed wildlife impact, then onFoot fires notifyShot once per discharge.
  const shot = new T.Ray()
  const candidates = new WeakMap<T.Vector3, NonNullable<ReturnType<typeof trace>>>()
  const target = {
    id: 'wildlife',
    test(origin: T.Vector3, direction: T.Vector3, range: number) {
      const result = trace(shot.set(origin, direction), range)
      // onFoot emits the same direction object per pellet. Retain the pre-reaction
      // match, since a startled bear can drop from standing to all fours.
      if (result) candidates.set(direction, result)
      else candidates.delete(direction)
      return result?.distance ?? null
    },
    sight,
    locate,
  }
  // The middle of an animal's body, as the shot spheres place it.
  function chest(a: Animal, out: T.Vector3) {
    const h = stature[a.brain.species] * a.scale,
      rise = a.brain.rise,
      z = -rise * 0.32
    out.set(a.p.x + Math.sin(a.yaw) * z, a.p.y + (a.flight ? 0 : h * (0.64 + rise * 0.41)), a.p.z + Math.cos(a.yaw) * z)
    return h * 0.39
  }
  const seen = new T.Vector3()
  // Every animal within range, for aim assist and the binoculars. The key stays valid while the
  // animal is loaded; `locate` follows it.
  function sight(origin: T.Vector3, range: number, visit: (key: object, point: T.Vector3, radius: number, alive: boolean) => void) {
    for (const animals of plots.values())
      for (const a of animals) {
        if (a.p.distanceToSquared(origin) > range * range) continue
        const radius = chest(a, seen)
        visit(a, seen, radius, a.brain.hp > 0)
      }
  }
  function locate(key: object, out: T.Vector3) {
    for (const animals of plots.values())
      if (animals.includes(key as Animal)) {
        chest(key as Animal, out)
        return true
      }
    return false
  }
  function onHit(h: { target?: string; direction: T.Vector3; damage: number }) {
    const candidate = candidates.get(h.direction)
    candidates.delete(h.direction)
    if (h.target === target.id) wound(candidate?.victim, h.damage * (candidate?.damage ?? 0))
  }
  const turned = new T.Quaternion()
  /**
   * The airplane, moving at `v` and weighing `mass` kg, against every animal it might meet this
   * step. A hit throws the animal once, slows the airplane by the same momentum, and returns the
   * part that took the blow with its closing speed, m/s, the mass behind it, kg, and its impulse, N s.
   */
  function ram(craft: { position: T.Vector3; quaternion: T.Quaternion }, v: { vx: number; vy: number; vz: number }, mass: number) {
    turned.copy(craft.quaternion).invert()
    for (const animals of plots.values())
      for (const a of animals) {
        if (!a.brain.hp || a.flight || a.p.distanceToSquared(craft.position) > 144) continue
        const part = touching(craft, turned, a)
        if (!part) continue
        const { brain } = a,
          own = { vx: Math.sin(a.yaw) * brain.speed, vy: 0, vz: Math.cos(a.yaw) * brain.speed }
        const closing = Math.hypot(v.vx - own.vx, v.vy, v.vz - own.vz)
        if (closing < 2.5) {
          // Nudged at a taxi: it gets out of the way.
          const before = brain.action
          if (brain.alarm()) react(a, before)
          continue
        }
        const hit = blow(v, mass, own, weight[brain.species as Mammal] * a.scale ** 3)
        // Legs go from under it, so part of the blow turns to lift.
        own.vy = Math.max(own.vy, 0.12 * hit.speed)
        a.loose = { ...own, spin: clamp(hit.speed * (brain.nerve - 0.5), -4, 4), still: false, rest: 0 }
        brain.shot(Infinity)
        died(a)
        return { what: part.what, wheel: part.wheel, ...hit }
      }
  }

  return {
    update,
    ram,
    /** Whether a living bear is within `range` of a point. */
    bearNear(origin: T.Vector3, range: number) {
      for (const animals of plots.values())
        for (const { brain, p } of animals)
          if (brain.hp && brain.species === 'bear' && origin.distanceToSquared(p) < range * range) return true
      return false
    },
    // Include living animals behind the camera, independently of visual LOD.
    nearestDanger(origin: T.Vector3, range: number): Readonly<T.Vector3> | undefined {
      let nearest = range * range, result: T.Vector3 | undefined
      for (const animals of plots.values())
        for (const { brain, p } of animals) {
          if (!brain.hp || (brain.species !== 'bear' && brain.species !== 'moose')) continue
          const d = origin.distanceToSquared(p)
          if (d <= nearest) {
            nearest = d
            result = p
          }
        }
      return result
    },
    hit,
    /** A shot fired at (x, z) that hit nothing alive, such as a warning shot. */
    notifyShot: startle,
    target,
    onHit,
    /** Damage points for this update only. Consume once, after update. */
    get threat() {
      return threat
    },
    /** Who struck the pilot last. */
    get attacker() {
      return attacker
    },
    dispose() {
      worker?.terminate()
      root.removeFromParent()
      voices.stop()
      for (const model of models.values()) model.dispose()
      for (const group of batches.values()) group.dispose()
      for (const group of feathered.values()) group.dispose()
      plots.clear()
    },
  }
}
