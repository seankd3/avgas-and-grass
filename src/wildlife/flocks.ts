import * as T from 'three'
import { altitude as survey, approach, apron, bank, barren, clamp, ecology as habitat, ice, noise, random, runway, smooth } from '../land'
import { ecology } from '../env/ecology'
import { bluejoint, heathMat } from '../env/flora/groundGroups'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import { townGap } from '../clearings'
import { freshwaterKind, signedInland } from '../worldsim'
import { wingUnit } from './behavior'
import { lift as standing, looks, type Fowl } from './flight'
import type { Mark } from './under'

// Water birds and the great autumn flocks. Gulls keep to beaches and towns, ducks and swans to quiet
// water, geese and cranes to open flats, and long skeins of them pass over on their way south. A
// flock is one leader and the places the rest keep behind it, so its cost is a few sums for each bird.

type Bird = {
  p: T.Vector3
  yaw: number
  bank: number
  pitch: number
  speed: number
  /** The middle of the ground or water it keeps to, with the height beneath it now, and which way it means to face. */
  home: T.Vector3
  faces: number
  up: boolean
  /** How far its wings are open, how far its head is down, and where it is in its step, in strides. */
  open: number
  down: number
  step: number
  /** Seconds it still stands before it moves on, and where to. */
  rest: number
  to: { x: number; z: number }
  /** Metres it still has to run before it is off. */
  run: number
  /** Seconds after the first that it takes off, or comes down. */
  lag: number
  nerve: number
  scale: number
}
type Kind = Exclude<Fowl, 'hen'>
type Flock = {
  kind: Kind
  birds: Bird[]
  /** Where the leader is, and how high above the ground it means to fly. */
  x: number; y: number; z: number; course: number; high: number
  homeX: number; homeZ: number
  state: 'down' | 'up' | 'landing'
  /** Passing over, with nowhere here to land. */
  passing: boolean
  afloat: boolean
  age: number
  calm: number
  /** Seconds since it last flew on, and whether any of it was in view when last drawn. */
  wait: number
  seen: boolean
  /** Rolls for where its birds go next. */
  roll: () => number
  /** The height of the ground beneath, and how long ago that was looked up, s. */
  floor: number
  looked: number
}
/** How to draw one bird. Its wings' stroke and bend, or on the ground a step's reach and lift, and how far it is over to its other stance. */
export type Pose = { id: object; kind: Fowl; p: T.Vector3; yaw: number; scale: number; grounded: boolean; flap: number; bend: number; over: number; bank: number; pitch: number }
export type Under = (what: Mark, x: number, y: number, z: number, yaw: number, size: number, plain: number, pace: number, seed: number) => void
const pose: Pose = { id: {}, kind: 'gull', p: new T.Vector3(), yaw: 0, scale: 1, grounded: false, flap: 0, bend: 0, over: 0, bank: 0, pitch: 0 }
type Land = { altitude: (x: number, z: number) => number; season?: () => Season }

const cell = 640, reach = 2, pace: Record<Kind, number> = { gull: 9.5, duck: 19, goose: 16, swan: 18, crane: 14.5 }
/** How far off a bird can be made out through binoculars, and how far one strays from its leader, m. */
export const birdsight = 2200
const stray = 300
/** Wingbeats a second. Bigger birds beat slower. */
const beats: Record<Kind, number> = { gull: 2.7, duck: 6.5, goose: 4.2, swan: 3.2, crane: 2.4 }
/** How fast they walk, or swim, m/s, and how far they run into the wind before they are off, m. Ducks and gulls spring. */
const amble: Record<Kind, number> = { gull: 0.32, duck: 0.3, goose: 0.3, swan: 0.28, crane: 0.55 }
const runs: Record<Kind, number> = { gull: 0, duck: 0, goose: 2.4, swan: 13, crane: 3.5 }
/** How long the wings take to open and to fold, s. */
const opening = 0.3, folding = 0.55
/** A foot's reach in one step, against the length of the leg. */
const pacing = 0.36
/** How far it sinks into water, in its own units, so that it rides on its belly. */
const draught = (kind: Fowl) => looks[kind].legs.long + 0.14

/**
 * Whether a bird on the ground there could see about it: gravel, mud, moss and turf no higher than
 * its belly. The plants themselves are laid out by the same measures (env/flora).
 */
export function openGround(x: number, z: number, y = survey(x, z)) {
  const shore = bank(x, z)
  // The tide keeps the lowest flats as mud.
  if (shore < 5 || y < 0.75 || apron(x, z) < 3 || barren(x, z)) return true
  const e = habitat(x, z)
  if (!e) return shore < 9
  if (e.canopy > 0.12 || e.willow + e.alder > 0.12 || bluejoint(e, approach(x, z)) > 0.08) return false
  return e.scree > 0.5 || (heathMat(e) > 0.6 && e.dwarfBirch < 0.2)
}

export function settleFlock(i: number, j: number, land: Land): Flock[] {
  const rng = random(Math.imul(i, 60493) ^ Math.imul(j, 19990303) ^ 7331), flocks: Flock[] = []
  const between = (low: number, high: number) => Math.floor(low + (high - low + 1) * rng())
  const add = (kind: Kind, count: number, x: number, z: number, room: number, spot: (x: number, z: number) => number | undefined, high: number, passing = false, along?: number) => {
    const birds: Bird[] = [], course = rng() * Math.PI * 2, afloat = !passing && signedInland(x, z) > 0.25 && land.altitude(x, z) > 0
    for (let k = 0; k < count; k++) {
      const a = k * 2.4 + rng(), r = room * Math.sqrt(k + 0.3) * (0.8 + 0.5 * rng())
      // On a narrow bar they string out along it.
      let dx = Math.sin(a) * r, dz = Math.cos(a) * r
      if (along !== undefined) {
        const s = Math.sin(along), c = Math.cos(along), far = (dx * s + dz * c) * 1.5, wide = (dx * c - dz * s) * 0.3
        dx = far * s + wide * c
        dz = far * c - wide * s
      }
      const px = x + dx, pz = z + dz, y = passing ? 0 : spot(px, pz)
      if (y === undefined) continue
      const nerve = rng(), home = new T.Vector3(px, y, pz)
      const faces = course + (rng() - 0.5) * (kind === 'gull' ? 1 : 2.6)
      birds.push({
        p: home.clone(), home, yaw: passing ? course : faces, faces, bank: 0, pitch: 0, speed: 0, up: passing, open: passing ? 1 : 0, down: 0, step: 0, rest: 9 * nerve, to: { x: px, z: pz }, run: 0, lag: rng() * 1.4 + r * 0.05, nerve,
        // Cygnets, goslings and hens are smaller.
        scale: 0.9 + 0.16 * rng(),
      })
    }
    if (birds.length) flocks.push({ kind, birds, x, z, y: 0, course, high, homeX: x, homeZ: z, state: passing ? 'up' : 'down', passing, afloat, age: 0, calm: 0, wait: 0, seen: false, roll: random(Math.floor(rng() * 1e9)), floor: 0, looked: Infinity })
  }
  const water = (x: number, z: number) => {
    if (signedInland(x, z) < 0.22 || freshwaterKind(x, z) !== 'lake') return
    const c = contact(x, z, land.season?.(), land.altitude(x, z))
    return c.ice ? undefined : c.top
  }
  const ground = (x: number, z: number) => {
    const y = land.altitude(x, z)
    return y > 0.25 && signedInland(x, z) < 0.02 && !runway(x, z) && openGround(x, z, y) ? y : undefined
  }
  const roll = rng(), wanted = rng()
  // A few places looked at, and the first that suits someone is taken.
  for (let n = 0; n < 14; n++) {
    let x = (i + rng()) * cell, z = (j + rng()) * cell, y = land.altitude(x, z), along: number | undefined
    if (y <= 0.3 || y > 420) continue
    if (water(x, z) !== undefined) {
      if (roll > 0.8) break
      if (wanted < 0.3) add('swan', between(2, 5), x, z, 3.2, water, 40)
      else add('duck', between(5, 13), x, z, 1.7, water, 40)
      break
    }
    // Down among trees or tall fern none of them could see what is coming. The nearest open ground is the shore's.
    let shore = bank(x, z)
    if (!openGround(x, z, y)) {
      if (shore > 290) continue
      const dx = bank(x + 4, z) - bank(x - 4, z), dz = bank(x, z + 4) - bank(x, z - 4), l = Math.hypot(dx, dz)
      if (l < 1) continue
      x -= (dx / l) * (shore - 2.8)
      z -= (dz / l) * (shore - 2.8)
      y = land.altitude(x, z)
      shore = bank(x, z)
      along = Math.atan2(dz, -dx)
      if (y <= 0.3 || shore < 0.5 || !openGround(x, z, y)) continue
    }
    if (ecology(x, z).canopy > 0.22) continue
    const town = townGap(x, z)
    if (y < 4 && shore < 16 || town > 4 && town < 60) {
      if (roll > 0.55 || ground(x, z) === undefined) continue
      // Geese and cranes come down on the same bars as the gulls, but keep away from houses.
      if (wanted > 0.45 || town < 200) add('gull', between(6, 16), x, z, 1.1, ground, 22, false, along)
      else if (wanted < 0.3) add('goose', between(9, 26), x, z, 1.9, ground, 55, false, along)
      else add('crane', between(4, 11), x, z, 3.4, ground, 60, false, along)
      if (!flocks.length) continue
      break
    }
    if (roll > 0.5 || y > 160 || ice(x, z) > 0.02 || noise(x / 138, z / 138) > 0.45) continue
    const slope = Math.hypot(land.altitude(x + 8, z) - y, land.altitude(x, z + 8) - y) / 8
    if (slope > (along === undefined ? 0.06 : 0.14)) continue
    if (wanted < 0.6) add('goose', between(9, 26), x, z, 1.9, ground, 55, false, along)
    else add('crane', between(4, 11), x, z, 3.4, ground, 60, false, along)
    break
  }
  if (rng() < 0.1) {
    const kind = rng() < 0.6 ? 'goose' : rng() < 0.6 ? 'crane' : 'swan'
    add(kind, kind === 'swan' ? between(5, 11) : between(13, 37), (i + 0.5) * cell, (j + 0.5) * cell, 0, () => 0, 110 + 240 * rng(), true)
  }
  return flocks
}

export function createFlocks(land: Partial<Land>) {
  const site: Land = { altitude: land.altitude ?? survey, season: land.season }
  const cells = new Map<string, Flock[]>(), waiting: [number, number][] = []
  let atI = Infinity, atJ = Infinity, turn = 0
  const slot = new T.Vector3()
  /** Foam on the water that has yet to settle, the oldest overwritten first. */
  const splashes = Array.from({ length: 48 }, () => ({ x: 0, y: 0, z: 0, size: 0, born: -Infinity, seed: 0 }))
  let splashed = 0
  function splash(p: T.Vector3, y: number, size: number, time: number, seed: number) {
    Object.assign(splashes[splashed++ % splashes.length], { x: p.x, y, z: p.z, size, born: time, seed })
  }

  function stream(x: number, z: number) {
    const i = Math.floor(x / cell), j = Math.floor(z / cell)
    if (i !== atI || j !== atJ) {
      atI = i
      atJ = j
      waiting.length = 0
      for (let u = i - reach; u <= i + reach; u++) for (let v = j - reach; v <= j + reach; v++) if (!cells.has(`${u},${v}`)) waiting.push([u, v])
      waiting.sort((a, b) => Math.hypot(b[0] - i, b[1] - j) - Math.hypot(a[0] - i, a[1] - j))
      for (const [key, flocks] of cells) {
        const [u, v] = key.split(',').map(Number)
        // Those in the air are let go once they are out of sight, wherever they came from.
        if (flocks.some((f) => f.state !== 'down' && Math.hypot(f.x - x, f.z - z) < birdsight + stray)) continue
        if (Math.max(Math.abs(u - i), Math.abs(v - j)) > reach + 1) cells.delete(key)
      }
    }
    // One new cell a frame keeps the work out of sight.
    const next = waiting.pop()
    if (next) cells.set(next.join(), settleFlock(...next, site))
  }

  /** Where a bird flies, given the leader: a V for those that travel, a loose bunch for ducks, a wheel for gulls. */
  function place(f: Flock, k: number, b: Bird, time: number) {
    const { kind } = f, span = 7 * wingUnit[kind], sin = Math.sin(f.course), cos = Math.cos(f.course)
    if (kind === 'gull') {
      const r = 7 + 16 * b.nerve, a = time * (pace.gull / r) * (k % 3 ? 1 : -1) + b.nerve * 40
      return slot.set(f.x + Math.sin(a) * r, f.y + 9 * Math.sin(b.nerve * 31) + 2 * Math.sin(time * 0.5 + b.nerve * 9), f.z + Math.cos(a) * r)
    }
    const loose = kind === 'duck', rank = Math.ceil(k / 2), arm = k % 2 ? 1 : -1
    // One arm of a V is nearly always longer than the other, and neither is ever quite straight.
    const back = loose ? span * 3 * b.nerve + rank * 0.5 : rank * span * 1.05 * (1 + 0.1 * Math.sin(k * 5)), side = loose ? arm * span * 2.4 * ((b.nerve * 7.7) % 1) : arm * rank * span * (arm > 0 ? 0.75 : 0.62)
    const sway = 0.5 * Math.sin(time * 0.5 + rank * 0.7 + arm) * span * 0.5
    return slot.set(f.x - sin * back + cos * (side + sway), f.y + 0.7 * Math.sin(time * 0.6 + b.nerve * 12) + (loose ? 2.5 * Math.sin(b.nerve * 50) : 0), f.z - cos * back - sin * (side + sway))
  }

  const turnTo = (b: Bird, way: number, most: number) => {
    const off = Math.atan2(Math.sin(way - b.yaw), Math.cos(way - b.yaw))
    b.yaw += clamp(off, -most, most)
    return off
  }
  /** One that is down: it folds its wings, looks about, feeds, and every so often moves on a little. `near`, its feet follow the ground. */
  function settle(f: Flock, b: Bird, dt: number, time: number, near: boolean) {
    const { kind, afloat } = f, ease = 1 - Math.exp(-dt * 7), alarmed = f.state === 'up'
    b.open = Math.max(0, b.open - dt / folding)
    b.bank -= b.bank * ease
    b.pitch -= b.pitch * ease
    b.p.y += (b.home.y - b.p.y) * ease
    if (alarmed) b.faces = f.course + (b.nerve - 0.5) * 0.8
    const feeding = !alarmed && !b.open && Math.sin(time * 0.21 + b.nerve * 37) > (kind === 'gull' ? 0.75 : 0.05)
    b.down = clamp(b.down + (feeding ? dt : -dt * (alarmed ? 2.5 : 1)) / (kind === 'gull' ? 0.35 : 0.8))
    if (!alarmed && (b.rest -= dt) < 0) {
      const a = f.roll() * Math.PI * 2, far = (afloat ? 3 : 1.6) * Math.sqrt(f.roll()), x = b.home.x + Math.sin(a) * far, z = b.home.z + Math.cos(a) * far
      if (afloat ? signedInland(x, z) > 0.22 : signedInland(x, z) < 0.02 && !runway(x, z)) {
        b.to.x = x
        b.to.z = z
      }
      b.rest = 4 + 15 * f.roll()
    }
    const dx = b.to.x - b.p.x, dz = b.to.z - b.p.z, left = Math.hypot(dx, dz), going = !alarmed && left > 0.12
    if (going) b.faces = Math.atan2(dx, dz)
    const off = turnTo(b, b.faces, dt * (alarmed ? 4 : afloat ? 0.8 : 1.6))
    const speed = going && Math.abs(off) < 0.7 ? Math.min(amble[kind], 0.05 + left) : 0
    b.speed += clamp(speed - b.speed, -dt * 1.5, dt * (afloat ? 0.2 : 0.9))
    if (b.speed < 0.004) return
    b.p.x += Math.sin(b.yaw) * b.speed * dt
    b.p.z += Math.cos(b.yaw) * b.speed * dt
    if (afloat) return
    b.step += (b.speed * dt) / (4 * pacing * looks[kind].legs.long * wingUnit[kind] * b.scale)
    if (near) b.home.y = site.altitude(b.p.x, b.p.z)
  }

  function lift(f: Flock, from: { x: number; z: number }) {
    f.calm = 0
    if (f.state !== 'up') f.age = 0
    if (f.state === 'down') {
      f.x = f.homeX
      f.z = f.homeZ
      f.y = f.birds[0].home.y
      f.course = Math.atan2(f.homeX - from.x, f.homeZ - from.z)
    }
    f.state = 'up'
  }

  function fly(f: Flock, dt: number, time: number, plane: T.Vector3, loud: number) {
    const { kind, birds } = f, speed = pace[kind], away = Math.hypot(f.x - f.homeX, f.z - f.homeZ)
    // The leader. Those passing over keep their course for miles, the others circle home.
    const back = Math.atan2(f.homeX - f.x, f.homeZ - f.z), off = Math.atan2(Math.sin(back - f.course), Math.cos(back - f.course))
    if (kind !== 'gull') {
      const turn = f.passing ? (away > 1500 ? Math.sign(off) * 0.05 : 0.012 * Math.sin(time * 0.05 + f.homeX)) : f.state === 'landing' ? clamp(off, -0.35, 0.35) : away > 150 ? Math.sign(off) * 0.14 : 0
      f.course += turn * dt
      const go = f.state === 'landing' ? Math.min(speed, away * 0.4) : speed
      f.x += Math.sin(f.course) * go * dt
      f.z += Math.cos(f.course) * go * dt
    }
    if ((f.looked += dt) > 0.2) {
      f.looked = 0
      f.floor = Math.max(0, site.altitude(f.x, f.z))
    }
    const want = f.floor + (f.state === 'landing' ? clamp(away * 0.2, 4, f.high) : f.high)
    f.y = f.y ? f.y + clamp((want - f.y) * 0.3, -3, 4) * dt : want
    if (f.state === 'up' && !f.passing && f.calm > 25 && f.age > 40) {
      f.state = 'landing'
      f.age = 0
    }
    let left = 0
    birds.forEach((b, k) => {
      if (!b.up) {
        // Off the ground one after another, the nearest to the fright first.
        if (f.state !== 'up' || f.age < b.lag) return settle(f, b, dt, time, true)
        b.up = true
        b.run = runs[kind] * (0.7 + 0.6 * b.nerve)
        if (f.afloat) splash(b.p, b.home.y, 0.8 * wingUnit[kind] * 3, time, b.nerve)
      }
      left++
      b.open = Math.min(1, b.open + dt / opening)
      b.down = Math.max(0, b.down - dt * 3)
      const home = f.state === 'landing' && (away < 90 || f.age > 30) && f.age > b.lag * 2
      const to = home ? slot.copy(b.home) : place(f, k, b, time)
      let dx = to.x - b.p.x, dy = to.y - b.p.y, dz = to.z - b.p.z
      const flat = Math.hypot(dx, dz)
      if (!home && (flat > 400 || Math.abs(dy) > 90)) {
        // Out of sight for a while. It has kept up.
        b.p.copy(to)
        b.yaw = f.course
        b.run = 0
        return
      }
      if (home && flat < 0.5 && Math.abs(dy) < 0.3) {
        // Down where it touched, and from there it wanders back.
        b.up = false
        b.faces = b.yaw
        b.to.x = b.p.x
        b.to.z = b.p.z
        b.speed = 0
        b.rest = 2 + 6 * f.roll()
        if (f.afloat) splash(b.p, b.home.y, 3.4 * wingUnit[kind], time, b.nerve)
        else b.home.y = site.altitude(b.p.x, b.p.z)
        return
      }
      // Everyone gives an airplane room.
      const px = b.p.x - plane.x, py = b.p.y - plane.y, pz = b.p.z - plane.z, near = Math.hypot(px, py, pz)
      if (loud && near < 70) {
        const push = 26 * (1 - near / 70)
        dx += (px / near) * push
        dy += (py / near - 0.6) * push
        dz += (pz / near) * push
      }
      const lead = kind === 'gull' || home ? 0 : speed * 1.4, ux = dx + Math.sin(f.course) * lead, uz = dz + Math.cos(f.course) * lead
      const pull = home ? Math.min(speed * 0.8, 1.2 + flat * 0.35) : kind === 'gull' ? speed * clamp(0.75 + flat * 0.05, 0.75, 1.4) : speed * clamp(1 + (dx * Math.sin(f.course) + dz * Math.cos(f.course)) * 0.05, 0.75, 1.45)
      const turn = Math.atan2(Math.sin(Math.atan2(ux, uz) - b.yaw), Math.cos(Math.atan2(ux, uz) - b.yaw)), running = b.run > 0, rate = clamp(turn * 1.8, -1.5, 1.5) * (home ? 1.8 : b.speed < 4 ? 2.4 : 1)
      b.yaw += rate * dt
      b.speed += clamp(pull - b.speed, -9 * dt, 7 * dt)
      let climb = clamp(dy * (home ? Math.max(0.25, b.speed / Math.max(3, flat)) : 0.7), loud && near < 70 ? -11 : -4.5, 3.6)
      if (running) {
        // Along the ground, or beating along the water with both feet, until there is speed enough to fly.
        const was = Math.floor(b.run / 0.75)
        b.run -= b.speed * dt
        climb = 0
        if (!f.afloat) b.p.y = site.altitude(b.p.x, b.p.z)
        else if (Math.floor(b.run / 0.75) < was) {
          const aside = (was % 2 ? 0.14 : -0.14) * wingUnit[kind]
          slot.set(b.p.x + Math.cos(b.yaw) * aside, 0, b.p.z - Math.sin(b.yaw) * aside)
          splash(slot, b.home.y, wingUnit[kind] * (2 + 0.12 * b.speed), time, (b.nerve + was * 0.37) % 1)
        }
      }
      b.p.x += Math.sin(b.yaw) * b.speed * dt
      b.p.y += climb * dt
      b.p.z += Math.cos(b.yaw) * b.speed * dt
      const ease = 1 - Math.exp(-dt * 4)
      b.bank += (-Math.atan((b.speed * rate) / 9.81) * 0.8 - b.bank) * ease
      // Coming in, they rear back and brake on spread wings.
      b.pitch += (-Math.atan2(climb, Math.max(4, b.speed)) - (home && flat < 9 ? 0.55 : 0) - b.pitch) * ease
    })
    if (f.state === 'landing' && !left) f.state = 'down'
  }

  return {
    cells,
    /** `sight` is how far off a bird is drawn just now. */
    update(dt: number, time: number, player: T.Vector3, onFoot: boolean, plane: T.Vector3, noise: number, sight = birdsight) {
      stream(player.x, player.z)
      if (!dt) return
      turn++
      for (const flocks of cells.values()) for (const f of flocks) {
        const range = Math.hypot(player.x - f.x, player.z - f.z)
        f.age += dt
        f.calm += dt
        // Low airplanes put up every bird for a long way round, people only those they walk up to.
        const loud = noise > 0 ? Math.hypot(plane.x - f.homeX, (plane.y - f.birds[0].home.y) * 1.5, plane.z - f.homeZ) : Infinity
        if (!f.passing && loud < noise * 1.35 + 40) lift(f, plane)
        else if (!f.passing && onFoot && range < (f.kind === 'gull' ? 16 : 34)) lift(f, player)
        // The ground is worked out more finely as someone comes near it. One bird a frame looks to its feet.
        else if (f.state === 'down') {
          if (!f.afloat && range < 400) {
            const b = f.birds[turn % f.birds.length]
            b.home.y = site.altitude(b.p.x, b.p.z)
          }
          if (f.seen && range < 450) for (const b of f.birds) settle(f, b, dt, time, range < 120)
        }
        f.wait += dt
        // Out of view it need not be flown every frame.
        if (f.state === 'down' || (!f.seen && range > 200 && f.wait < (range > sight + stray ? 0.25 : 0.1))) continue
        fly(f, Math.min(f.wait, 0.5), time, plane, noise)
        f.wait = 0
      }
    },
    startle(x: number, z: number) {
      for (const flocks of cells.values()) for (const f of flocks) if (!f.passing && Math.hypot(f.x - x, f.z - z) < 260) lift(f, { x, z })
    },
    /**
     * Calls back for each bird within `sight` that `sees` lets through: how it stands, or how its wings are. `under` is
     * told what it does to the ground or the water, within `close` metres.
     */
    show(time: number, eye: T.Vector3, sight: number, close: number, sees: (p: T.Vector3) => boolean, draw: (pose: Pose) => void, under: Under) {
      for (const flocks of cells.values()) for (const f of flocks) {
        const { kind, afloat } = f, hz = beats[kind] * 2 * Math.PI
        f.seen = false
        if (Math.hypot(f.x - eye.x, f.z - eye.z) > sight + stray) continue
        for (const b of f.birds) {
          const away = b.p.distanceTo(eye)
          if (away > sight || !sees(b.p)) continue
          f.seen = true
          const who = kind === 'duck' && b.nerve < 0.55 ? 'hen' : kind, unit = wingUnit[who] * b.scale
          const sunk = afloat ? draught(who) * unit : 0
          pose.id = b
          pose.kind = who
          pose.yaw = b.yaw
          pose.scale = b.scale
          pose.bank = b.bank
          pose.pitch = b.pitch
          pose.p.copy(b.p)
          pose.p.y -= sunk
          pose.grounded = !b.up && !b.open
          if (!b.up && away < close) {
            const plain = 1 - smooth(0.6 * close, close, away)
            if (afloat) under('swim', b.p.x, b.home.y, b.p.z, b.yaw, 4.2 * 1.25 * unit, plain, b.speed, (time * 3 + b.nerve * 40) % (2 * Math.PI))
            else under('stand', b.p.x, b.p.y, b.p.z, b.yaw, 1.7 * unit, plain, 0, 0)
          }
          if (pose.grounded) {
            const stride = smooth(0.02, 0.15, b.speed), t = b.step - Math.floor(b.step), reach = afloat ? 0 : pacing * looks[who].legs.long * stride
            // A foot goes back with the ground for half of the time, and forward through the air for the rest.
            pose.flap = reach * (t < 0.5 ? 1 - 4 * t : 4 * t - 3)
            pose.bend = -0.45 * reach * Math.sin(2 * Math.PI * t)
            pose.over = smooth(0, 1, b.down)
            if (afloat) pose.pitch = 0.02 * Math.sin(time * 1.3 + b.nerve * 9)
            draw(pose)
            continue
          }
          // Gulls and cranes rest on their wings between bouts. The rest beat all the way.
          const bout = (kind === 'gull' || kind === 'crane') && b.run <= 0 ? smooth(-0.1, 0.5, Math.sin(time * 0.6 + b.nerve * 17) + Math.max(0, -b.pitch) * 3) : 1
          const cycle = time * hz * (0.96 + 0.08 * b.nerve) + b.nerve * 6.28, power = b.up ? bout * (kind === 'duck' ? 0.75 : 0.55) : 0
          // Beating along the water it keeps its wingtips out of it.
          pose.flap = 0.09 + (afloat ? 0.35 * smooth(0, 3, b.run) : 0) + power * Math.sin(cycle)
          pose.bend = -0.03 + power * (0.5 * Math.cos(cycle - 0.2) + 0.22)
          pose.over = 1 - smooth(0, 1, b.open)
          // It is drawn about the middle of its body, and its feet are where it is.
          pose.p.y += standing(who) * unit
          draw(pose)
        }
      }
      for (const { x, y, z, size, born, seed } of splashes) {
        const age = (time - born) / 1.3
        if (age < 0 || age >= 1 || Math.hypot(x - eye.x, z - eye.z) > 4 * close || !sees(slot.set(x, y, z))) continue
        under('foam', x, y, z, seed * 6, size * (0.7 + 0.5 * age), 1, age, seed)
        if (age < 0.6) under('spray', x, y, z, 0, size * 0.75, 1, age / 0.6, seed)
      }
    },
  }
}
