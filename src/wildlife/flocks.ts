import * as T from 'three'
import { altitude as survey, bank, clamp, ice, noise, random, runway, smooth } from '../land'
import { ecology } from '../env/ecology'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import { townGap } from '../clearings'
import { freshwaterKind, signedInland } from '../worldsim'
import { wingUnit } from './behavior'
import type { Fowl } from './flight'

// Water birds and the great autumn flocks. Gulls keep to beaches and towns, ducks and swans to quiet
// water, geese and cranes to open flats, and long skeins of them pass over on their way south. A
// flock is one leader and the places the rest keep behind it, so its cost is a few sums for each bird.

type Bird = {
  p: T.Vector3
  yaw: number
  bank: number
  pitch: number
  speed: number
  /** Its spot on the ground or the water, and which way it stands there. */
  home: T.Vector3
  faces: number
  up: boolean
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
  /** The height of the ground beneath, and how long ago that was looked up, s. */
  floor: number
  looked: number
}
type Land = { altitude: (x: number, z: number) => number; season?: () => Season }

const cell = 640, reach = 2, pace: Record<Kind, number> = { gull: 9.5, duck: 19, goose: 16, swan: 18, crane: 14.5 }
/** How far off a bird can be made out through binoculars, and how far one strays from its leader, m. */
export const birdsight = 2200
const stray = 300
/** Wingbeats a second. Bigger birds beat slower. */
const beats: Record<Kind, number> = { gull: 2.7, duck: 6.5, goose: 4.2, swan: 3.2, crane: 2.4 }
const legs: Record<Kind, number> = { gull: 0.55, duck: 0.3, goose: 0.6, swan: 0.5, crane: 2.1 }

export function settleFlock(i: number, j: number, land: Land): Flock[] {
  const rng = random(Math.imul(i, 60493) ^ Math.imul(j, 19990303) ^ 7331), flocks: Flock[] = []
  const between = (low: number, high: number) => Math.floor(low + (high - low + 1) * rng())
  const add = (kind: Kind, count: number, x: number, z: number, room: number, spot: (x: number, z: number) => number | undefined, high: number, passing = false) => {
    const birds: Bird[] = [], course = rng() * Math.PI * 2, afloat = !passing && signedInland(x, z) > 0.25 && land.altitude(x, z) > 0
    for (let k = 0; k < count; k++) {
      const a = k * 2.4 + rng(), r = room * Math.sqrt(k + 0.3) * (0.8 + 0.5 * rng()), px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, y = passing ? 0 : spot(px, pz)
      if (y === undefined) continue
      const nerve = rng(), home = new T.Vector3(px, y, pz)
      birds.push({
        p: home.clone(), home, yaw: course, faces: course + (rng() - 0.5) * (kind === 'gull' ? 1 : 2.6), bank: 0, pitch: 0, speed: 0, up: passing, lag: rng() * 1.4 + r * 0.05, nerve,
        // Cygnets, goslings and hens are smaller.
        scale: 0.9 + 0.16 * rng(),
      })
    }
    if (birds.length) flocks.push({ kind, birds, x, z, y: 0, course, high, homeX: x, homeZ: z, state: passing ? 'up' : 'down', passing, afloat, age: 0, calm: 0, wait: 0, seen: false, floor: 0, looked: Infinity })
  }
  const water = (x: number, z: number) => {
    if (signedInland(x, z) < 0.22 || freshwaterKind(x, z) !== 'lake') return
    const c = contact(x, z, land.season?.(), land.altitude(x, z))
    return c.ice ? undefined : c.top
  }
  const ground = (x: number, z: number) => {
    const y = land.altitude(x, z)
    return y > 0.25 && signedInland(x, z) < 0.02 && !runway(x, z) ? y : undefined
  }
  const roll = rng(), wanted = rng()
  // A few places looked at, and the first that suits someone is taken.
  for (let n = 0; n < 14; n++) {
    const x = (i + rng()) * cell, z = (j + rng()) * cell, y = land.altitude(x, z)
    if (y <= 0.3 || y > 420) continue
    if (water(x, z) !== undefined) {
      if (roll > 0.8) break
      if (wanted < 0.3) add('swan', between(2, 5), x, z, 3.2, water, 40)
      else add('duck', between(5, 13), x, z, 1.7, water, 40)
      break
    }
    // Down among trees or tall fern none of them could see what is coming.
    if (ecology(x, z).canopy > 0.22) continue
    const shore = bank(x, z), town = townGap(x, z)
    if (y < 4 && shore < 16 || town > 4 && town < 60) {
      if (roll > 0.75 || ground(x, z) === undefined) continue
      add('gull', between(6, 16), x, z, 1.1, ground, 22)
      break
    }
    if (roll > 0.5 || y > 160 || ice(x, z) > 0.02 || noise(x / 138, z / 138) > 0.45) continue
    const slope = Math.hypot(land.altitude(x + 8, z) - y, land.altitude(x, z + 8) - y) / 8
    if (slope > 0.06) continue
    if (wanted < 0.6) add('goose', between(9, 26), x, z, 1.9, ground, 55)
    else add('crane', between(4, 11), x, z, 3.4, ground, 60)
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
        if (f.state !== 'up' || f.age < b.lag) return
        b.up = true
        b.speed = speed * 0.35
        b.yaw = f.course + (b.nerve - 0.5) * 0.8
      }
      left++
      const home = f.state === 'landing' && (away < 90 || f.age > 30) && f.age > b.lag * 2
      const to = home ? slot.copy(b.home) : place(f, k, b, time)
      let dx = to.x - b.p.x, dy = to.y - b.p.y, dz = to.z - b.p.z
      const flat = Math.hypot(dx, dz)
      if (!home && (flat > 400 || Math.abs(dy) > 90)) {
        // Out of sight for a while. It has kept up.
        b.p.copy(to)
        b.yaw = f.course
        return
      }
      if (home && flat < 0.5 && Math.abs(dy) < 0.3) {
        b.p.copy(b.home)
        b.up = false
        b.yaw = b.faces
        b.speed = b.bank = b.pitch = 0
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
      const turn = Math.atan2(Math.sin(Math.atan2(ux, uz) - b.yaw), Math.cos(Math.atan2(ux, uz) - b.yaw)), rate = clamp(turn * 1.8, -1.5, 1.5) * (home ? 1.8 : 1)
      b.yaw += rate * dt
      b.speed += clamp(pull - b.speed, -9 * dt, 7 * dt)
      const climb = clamp(dy * (home ? Math.max(0.25, b.speed / Math.max(3, flat)) : 0.7), loud && near < 70 ? -11 : -4.5, 3.6)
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
        else if (f.state === 'down' && !f.afloat && range < 400) {
          const b = f.birds[turn % f.birds.length]
          b.home.y = site.altitude(b.home.x, b.home.z)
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
    /** Calls back for each bird within `sight` that `sees` lets through. `flap` is how it stands, or its wing's angle in flight. */
    show(time: number, eye: T.Vector3, sight: number, sees: (p: T.Vector3) => boolean, draw: (kind: Fowl, p: T.Vector3, yaw: number, scale: number, flap: number | 'up' | 'down', bend: number, bank: number, pitch: number) => void) {
      for (const flocks of cells.values()) for (const f of flocks) {
        const { kind, afloat } = f, hz = beats[kind] * 2 * Math.PI
        f.seen = false
        if (Math.hypot(f.x - eye.x, f.z - eye.z) > sight + stray) continue
        for (const b of f.birds) {
          if (b.p.distanceToSquared(eye) > sight * sight || !sees(b.p)) continue
          f.seen = true
          const who = kind === 'duck' && b.nerve < 0.55 ? 'hen' : kind
          if (!b.up) {
            const feeding = Math.sin(time * 0.21 + b.nerve * 37) > (kind === 'gull' ? 0.75 : 0.05)
            slot.copy(b.home)
            // Afloat it sits in the water to its belly and drifts a little.
            if (afloat) {
              slot.y -= (legs[kind] + 0.14) * wingUnit[kind] * b.scale
              slot.x += 1.1 * Math.sin(time * 0.05 + b.nerve * 30)
              slot.z += 1.1 * Math.cos(time * 0.043 + b.nerve * 19)
            }
            draw(who, slot, b.faces + 0.5 * Math.sin(time * 0.09 + b.nerve * 21), b.scale, feeding ? 'down' : 'up', 0, 0, afloat ? 0.02 * Math.sin(time * 1.3 + b.nerve * 9) : 0)
            continue
          }
          // Gulls and cranes rest on their wings between bouts. The rest beat all the way.
          const bout = kind === 'gull' || kind === 'crane' ? smooth(-0.1, 0.5, Math.sin(time * 0.6 + b.nerve * 17) + Math.max(0, -b.pitch) * 3) : 1
          const cycle = time * hz * (0.96 + 0.08 * b.nerve) + b.nerve * 6.28, power = bout * (kind === 'duck' ? 0.75 : 0.55)
          draw(who, b.p, b.yaw, b.scale, 0.09 + power * Math.sin(cycle), -0.03 + power * (0.5 * Math.cos(cycle - 0.2) + 0.22), b.bank, b.pitch)
        }
      }
    },
  }
}
