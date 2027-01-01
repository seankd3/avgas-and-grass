import * as T from 'three'
import { bank, clamp, smooth } from '../land'
import { calls } from './audio'
import { Behavior, bird, wingUnit, stature, type Action, type Mammal, type Species } from './behavior'
import { carriage } from './bones'
import type { Feathered, Grown } from './coat.worker'
import { crowd, detail } from './crowd'
import { designs } from './designs'
import { batch } from './distance'
import { birdsight, createFlocks } from './flocks'
import { cellSize, formOf, populate, type Animal, type Habitat } from './habitat'
import { gathering, run, shoulder } from './herd'
import { blow, touching, tumble, weight } from './impact'
import { carcassDays, expire, remember, type Kill } from './kills'
import { footfall, lightFrom, type Sense } from './senses'
import { follow, leave } from './travel'
import { marks } from './under'
import { strike } from './wounds'
import { standing, type Standing } from '../collision'
import type { WalkMap } from './paths'
import type { Ear } from '../audio/point'
import { footfalls } from './rig'
import { unpackPart } from '../render/geometry'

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
  /** Snowfall, 0 to 1. */
  snow?: number
  /** Career day, for how long carcasses lie. */
  day?: number
}
const radius = 5,
  berth = 16, // m of clear ground around a pilot who has only just arrived
  nearLimit = 6 // animals whose every hair is drawn
// Lines of sight checked per update, and how often each animal needs its own.
const glances = 4,
  glanceEvery = 0.25
// How far an animal gets between two updates, as a share of its distance: less than a pixel. And how
// many of those beyond `near` metres are updated in one frame. The rest glide on until their turn.
const unseen = 0.0008,
  near = 40,
  turns = 16
/** Seconds that one can go without anybody seeing that it was not updated. */
function patience(a: Animal, distance: number) {
  const { brain: b, loose } = a
  if (loose && !loose.still) return 0
  // Whoever has just taken fright, reared or gone down is quicker than its pace.
  return Math.min(0.2, (unseen * distance) / Math.max(b.speed, b.age < 1 ? 3 : 0.6)) * (0.8 + 0.4 * b.nerve)
}

export function createWildlife(scene: T.Scene, options: Options) {
  const root = new T.Group()
  root.name = 'Wildlife'
  scene.add(root)
  const plots = new Map<number, Animal[]>()
  const herd = crowd(root)
  // Asked for before a mammal is near enough to show its hair. Until it has grown, a plainer skin stands in.
  const requested = new Set<Mammal>()
  const birds = new Map<string, ReturnType<typeof batch>>()
  const worker =
    typeof Worker === 'undefined'
      ? undefined
      : new Worker(new URL('./coat.worker.ts', import.meta.url), { type: 'module' })
  if (worker)
    worker.onmessage = ({ data }: MessageEvent<Grown | Feathered>) => {
      if ('mesh' in data) return herd.add(data.species, data.level, data.mesh)
      const { bird, pose, shape, lay, other } = data, g = unpackPart(shape)
      g.setAttribute('lay', new T.BufferAttribute(lay, 4))
      if (other) g.setAttribute('other', new T.BufferAttribute(other.position, 3)).setAttribute('otherNormal', new T.BufferAttribute(other.normal, 3))
      const group = batch(root, bird, 128, g, pose !== 'far')
      group.mesh.name = `${bird} ${pose}`
      group.mesh.visible = false
      birds.set(bird + pose, group)
    }
  const flocks = createFlocks(options), under = marks(root)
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
    snowed = NaN,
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
        p: new T.Vector3(x, height(x, z), z), flight: 0, yaw, course: yaw, scale, form: formOf(kill.species, { i, j, k }, kill.species !== 'caribou' && kill.species !== 'sheep'), brain, elapsed: 0,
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
    // The ground under it may have been worked out more finely since it last stood here.
    if (!flight && !a.loose) p.y = height(p.x, p.z)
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
    const calm = b.action === 'graze' || b.action === 'walk'
    if (!calm) a.round = undefined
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
    } else if (a.round && calm) target = a.round.way
    else if (b.action === 'flee') {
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
      rate = b.species === 'eagle' ? 0.8 : flight ? 1.7 : b.action === 'listen' ? 0.9 : b.action === 'walk' && !a.travel ? 1.6 : 4.8
    a.yaw += clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -dt * rate, dt * rate)
    if (a.round) {
      // It stops until it faces the open way.
      if (Math.abs(Math.atan2(Math.sin(target - a.yaw), Math.cos(target - a.yaw))) > 0.2) b.speed = 0
      else if ((a.round.left -= dt) <= 0) a.round = undefined
    }
    if (!b.speed || (b.action === 'charge' && distance < 1.22)) return
    const x = p.x + Math.sin(a.yaw) * b.speed * dt,
      z = p.z + Math.cos(a.yaw) * b.speed * dt
    if (flight) {
      const y = height(x, z)
      // It rides the air up and settles again, and follows the land beneath only loosely.
      const soar = 1 + 0.22 * Math.sin(time * 0.13 + b.nerve * 20) + 0.08 * Math.sin(time * 0.41 + b.nerve * 9)
      const lift = (feed ? flight * (0.4 + 0.6 * smooth(ring, 90, reach)) : flight) * soar
      const climb = clamp((Math.max(0, y) + lift - p.y) * 0.35, -4, 3.5)
      next.set(x, Math.max(y + 6, p.y + climb * dt), z)
      // A turn is flown rolled into it, as steeply as its speed asks.
      const ease = 1 - Math.exp(-dt * 3.5), yawed = clamp(Math.atan2(Math.sin(turn), Math.cos(turn)) / dt, -rate, rate)
      a.bank = (a.bank ?? 0) + (-Math.atan((b.speed * yawed) / 9.81) * 0.85 - (a.bank ?? 0)) * ease
      a.pitch = (a.pitch ?? 0) + (-Math.atan2(climb, Math.max(4, b.speed)) - (a.pitch ?? 0)) * ease
    } else {
      // Slide along the trunk if only one axis is blocked. Turning in place here
      // fights the pursuit steering, leaving a charge stuck on the first tree.
      const valid = (x: number, z: number) => {
        const y = height(x, z)
        next.set(x, y, z)
        return y >= 0.34 && Math.abs(y - p.y) <= 0.1 + Math.hypot(x - p.x, z - p.z) * 0.85 && clear(next)
      }
      if (
        !valid(x, z) &&
        !(Math.abs(z - p.z) > 0.001 && valid(p.x, z)) &&
        !(Math.abs(x - p.x) > 0.001 && valid(x, p.z))
      ) {
        if (a.travel) a.travel.skirt = 1
        // Whatever is after someone or running for its life casts round at once. The rest stop, look once
        // for the nearest open way and turn to it.
        if (!calm) {
          a.course = a.yaw + 1.8
          a.yaw += dt * 5
          return
        }
        b.speed = 0
        for (let k = 1; k <= 8; k++) {
          a.course = a.yaw + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.7
          if (valid(p.x + Math.sin(a.course) * 1.5, p.z + Math.cos(a.course) * 1.5)) break
        }
        a.round = { way: a.course, left: 1.5 }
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

  /** Eases an animal from one bearing to the next: head down to feed, up to listen, round to look. */
  function carry(a: Animal, dt: number) {
    const { brain: b } = a, how = (a.how ??= carriage())
    // Every so often a grazer lifts its head and looks about, chewing.
    const up = Math.sin(time * 0.29 + b.nerve * 40) > 0.72
    const low = b.action === 'graze' && !up ? 1 : b.action === 'walk' && b.speed < 0.4 && !a.travel ? 0.5 : 0
    const keen = b.action === 'listen' || b.action === 'stand' || (b.alert && b.species !== 'bear') ? 1 : 0
    how.low += (low - how.low) * (dt ? 1 - Math.exp(-dt * 1.7) : 1)
    how.keen += (keen - how.keen) * (dt ? 1 - Math.exp(-dt * 5) : 1)
    how.look = b.alert || b.action === 'listen' ? 0 : (1 - how.low) * 0.8 * Math.sin(time * 0.43 + b.nerve * 11) * Math.sin(time * 0.19 + b.nerve * 23)
    return how
  }
  const matrix = new T.Matrix4(), turnedBy = new T.Quaternion(), angles = new T.Euler(0, 0, 0, 'YXZ'), size = new T.Vector3(), at = new T.Vector3()
  /** Draws one, posed anew when it is `fresh`, `dt` seconds after it last was. */
  function show(a: Animal, dt: number, distance: number, spare: boolean, fresh: boolean) {
    const { brain: b, p, scale, yaw } = a,
      s = b.species
    if (!bird(s)) {
      const { frame } = designs[s], gap = Math.max(0.12, frame.hips[0] * scale * 0.5), { hair, level: fine } = detail(distance, frame.hips[0] * scale)
      const level = fine || spare ? fine : 1
      if (!fresh) {
        const on = b.speed * a.elapsed
        if (herd.keep(a, Math.sin(yaw) * on, (a.lie?.ahead ?? 0) * on, Math.cos(yaw) * on, level, hair)) return
      }
      if (!a.lie || Math.hypot(p.x - a.lie.x, p.z - a.lie.z) > Math.max(0.15 * gap, 0.002 * distance) || Math.abs(yaw - a.lie.yaw) > 0.1) {
        const dx = Math.sin(yaw) * gap, dz = Math.cos(yaw) * gap
        a.lie = {
          x: p.x, z: p.z, yaw,
          ahead: (height(p.x + dx, p.z + dz) - height(p.x - dx, p.z - dz)) / (2 * gap),
          right: (height(p.x + dz, p.z - dx) - height(p.x - dz, p.z + dx)) / (2 * gap),
        }
      }
      const how = carry(a, dt), { ahead, right } = a.lie, fall = b.hp ? 0 : smooth(0, 0.6, b.age), lean = Math.atan(right)
      // The body follows the slope up and down hill, and the legs take up most of one across it.
      how.side = (right - Math.tan(lean * 0.3)) * (1 - fall)
      how.rise = 0
      how.climb = clamp(ahead, -0.8, 0.8)
      angles.set(-Math.atan(ahead), yaw, lean * (0.3 + 0.7 * fall) + fall * 1.54)
      at.copy(p)
      at.y += fall * frame.girth * scale
      matrix.compose(at, turnedBy.setFromEuler(angles), size.setScalar(scale))
      const wet = s === 'bear' && level < 2 ? smooth(15, 3, bank(p.x, p.z)) : 0
      herd.draw(a, how, matrix, time, level, hair, wet)
      return
    }
    const raven = s === 'raven'
    // Alternate powered strokes with a shallow V. The fingertips trail
    // the shoulders on recovery and flatten out on the power stroke.
    const cycle = time * (raven ? 22 : 10.6) + b.nerve * 6.28
    const air = time * (raven ? 1.47 : 0.73) + b.nerve * 5
    const effort = raven ? 0.89 * smooth(-0.91, -0.18, Math.sin(air)) : smooth(0.16, 0.79, Math.sin(air))
    const glide = (raven ? 0.073 : 0.104) + 0.021 * Math.sin(air * 2)
    const wing = glide + 0.68 * effort * Math.sin(cycle)
    const bend = -0.034 + effort * (0.357 * Math.cos(cycle - 0.19) + 0.19)
    const group = birds.get(s + (distance < 110 * stature[s] ? 'near' : 'far')) ?? birds.get(s + 'far')
    group?.add(p, yaw, scale, b.hp ? wing : 0, !b.hp, b.hp ? bend : 0, p, a.bank, a.pitch)
  }
  type Seen = { a: Animal; distance: number; late: number; visible: boolean; passed: number; fresh: boolean }
  const inSight = (p: T.Vector3) => frustum.intersectsSphere(bounds.set(p, 2))
  const about: Seen[] = [], close: Seen[] = []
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
    // Binoculars bring an animal as near as they make it look.
    const zoom = Math.max(1, camera.projectionMatrix.elements[5] / 1.75)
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
    // It gathers on them in the first minute of a snowfall, and shakes and melts off more slowly.
    const falling = Math.min(1, 1.4 * (env.snow ?? 0))
    snowed = Number.isNaN(snowed) ? falling : snowed + (falling - snowed) * (1 - Math.exp(-dt / (falling > snowed ? 9 : 60)))
    herd.begin(snowed)
    for (const batch of birds.values()) batch.mesh.count = 0
    about.length = close.length = 0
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
        if (visible || d2 < 85 ** 2) {
          const distance = Math.sqrt(d2)
          about.push({ a, distance, visible, passed: dt && a.elapsed, fresh: !dt, late: a.elapsed / Math.max(1e-4, patience(a, distance / zoom)) })
        } else if (dt && a.elapsed > 0.105 + a.brain.nerve * 0.11) {
          animate(a, a.elapsed, player, onFoot, noiseRange)
          a.elapsed = 0
        }
      }
    // Those that have waited longest for how plainly they are seen go first.
    about.sort((a, b) => b.late - a.late)
    let left = turns
    for (const seen of about) {
      const { a, distance, late, visible } = seen
      if (dt && late >= 1 && (distance < near || a.flight || left-- > 0)) {
        seen.fresh = true
        animate(a, a.elapsed, player, onFoot, noiseRange)
        a.elapsed = 0
      }
      if (!visible) continue
      if (distance < 30 && !a.flight) close.push(seen)
      else show(a, seen.passed, distance / zoom, false, seen.fresh)
    }
    close.sort((a, b) => a.distance - b.distance)
    close.forEach(({ a, distance, passed, fresh }, i) => show(a, passed, distance / zoom, i < nearLimit, fresh))
    herd.finish()
    const range = Math.min(birdsight, 1100 * zoom)
    flocks.update(dt, time, player, onFoot, plane, noiseRange, range)
    under.begin()
    flocks.show(time, player, range, 45 * zoom, inSight, ({ id, kind, p, yaw, scale, grounded, flap, bend, over, bank, pitch }) => {
      const near = over > 0 || p.distanceTo(player) < 130 * wingUnit[kind] * zoom
      const group = grounded ? birds.get(kind + 'down') : (birds.get(kind + (near ? 'near' : 'far')) ?? birds.get(kind + 'far'))
      if (group && group.mesh.count < 128) group.add(p, yaw, scale, flap, false, bend, id, bank, pitch, over)
    }, under.add)
    under.finish()
    for (const batch of birds.values()) batch.finish()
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
    flocks.startle(x, z)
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
    /** The flocks of water birds, by the cell each belongs to. */
    flocks: flocks.cells,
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
      herd.dispose()
      for (const group of birds.values()) group.dispose()
      under.dispose()
      plots.clear()
    },
  }
}
