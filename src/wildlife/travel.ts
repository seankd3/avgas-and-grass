// How animals use the game trails (trails.ts). One band makes one trip in single file: it joins the
// nearest trail, walks some hundreds of metres either way, takes the plainer turn at most forks,
// then steps off to feed. Anyone who is alarmed leaves at once.
import { clamp } from '../land'
import { stature } from './behavior'
import type { Animal } from './habitat'
import { tread, type Line, type Near, type Trails } from './trails'

type Leg = { line: Line; forward: boolean; from: number }
/** One walk along the trails, shared by everyone on it. Distances run from the start of its first leg. */
type Trip = { legs: Leg[]; end: number; order: Animal[] }
export type Travel = {
  trip: Trip
  /** How far along the trip this animal is, m. */
  along: number
  /** Seconds of walking that brought it no further. */
  lost: number
  /** Seconds left of going round something in the way. */
  skirt: number
}

/** How far off an animal notices a trail worth taking, m. */
const notice = 60
const spacing = (a: Animal) => stature[a.brain.species] * a.scale * (1.6 + 0.9 * a.brain.nerve)

/** A way of `distance` metres from a place on a trail with `room` behind it, choosing at each fork by the rolls of `rng`. */
function plan(trails: Trails, from: Near, forward: boolean, distance: number, room: number, rng: () => number): Trip & { start: number } {
  let line = from.line, l = trails.lines[line], length = l.at[l.at.length - 1]
  const legs: Leg[] = [{ line: l, forward, from: 0 }], start = Math.max(Math.min(room, 0.8 * length), forward ? from.at : length - from.at)
  let total = length
  while (total < start + distance) {
    // Straight on along a worn trail is the likely way. Nobody doubles back.
    const [x, z] = heading(l, forward, true)
    let best = -0.2, next: { line: number; end: boolean } | undefined
    for (const m of trails.meeting(line, forward)) {
      const o = trails.lines[m.line], [u, v] = heading(o, !m.end, false), turn = x * u + z * v
      const worth = turn + 0.6 * o.use + 0.9 * rng()
      if (turn > -0.5 && worth > best) {
        best = worth
        next = m
      }
    }
    if (!next || legs.length > 11) break
    line = next.line
    forward = !next.end
    l = trails.lines[line]
    legs.push({ line: l, forward, from: total })
    total += l.at[l.at.length - 1]
  }
  return { legs, end: Math.min(total, start + distance), order: [], start }
}
// Which way a line runs over its last few points, or its first few.
function heading({ x, z }: Line, forward: boolean, leaving: boolean) {
  const n = x.length - 1, few = Math.min(4, n), far = forward === leaving
  const a = far ? n - few : few, b = far ? n : 0, dx = x[b] - x[a], dz = z[b] - z[a], d = (Math.hypot(dx, dz) || 1) * (leaving ? 1 : -1)
  return [dx / d, dz / d]
}

/** The place `along` metres into a trip. */
export function place({ legs }: Pick<Trip, 'legs'>, along: number, out: { x: number; z: number }) {
  let n = legs.length - 1
  while (n && legs[n].from > along) n--
  const { line: { x, z, at }, forward, from } = legs[n], last = at.length - 1
  const s = clamp(forward ? along - from : at[last] - along + from, 0, at[last])
  let lo = 0, hi = last
  while (hi - lo > 1) {
    const k = (lo + hi) >> 1
    if (at[k] > s) hi = k
    else lo = k
  }
  const t = (s - at[lo]) / (at[hi] - at[lo] || 1)
  out.x = x[lo] + (x[hi] - x[lo]) * t
  out.z = z[lo] + (z[hi] - z[lo]) * t
}

const spot: Near = { line: 0, at: 0, distance: 0 }
function start(trails: Trails, band: readonly Animal[], from: Near, room: number, rng: () => number) {
  const trip = plan(trails, from, rng() < 0.5, 200 + 500 * rng(), room, rng)
  let along = trip.start
  for (const a of band) {
    if (!a.brain.hp || a.brain.action === 'flee' || a.brain.alert) continue
    trip.order.push(a)
    a.travel = { trip, along, lost: 0, skirt: 0 }
    along -= spacing(a)
  }
}

/** Sets a new band down on the trail near (x, z), already under way. False when there is none or it has other plans. */
export function settle(trails: Trails, band: readonly Animal[], x: number, z: number, range: number, rng: () => number) {
  if (!trails.near(x, z, range, spot) || rng() > 0.65) return false
  start(trails, band, spot, band.reduce((sum, a) => sum + spacing(a), 0), rng)
  for (const a of band) {
    const { trip, along } = a.travel!
    place(trip, along, here)
    a.p.x = here.x
    a.p.z = here.z
    place(trip, along + 2, ahead)
    a.yaw = a.course = Math.atan2(ahead.x - here.x, ahead.z - here.z)
  }
  return true
}

/** Off the trail, and not back on it for `rest` seconds. */
export function leave(a: Animal, rest: number) {
  a.travel = undefined
  a.rest = rest
}

const here = { x: 0, z: 0 }, ahead = { x: 0, z: 0 }
/**
 * The heading for an animal that is walking or feeding and has nothing else on its mind, or nothing
 * when it is on no trail. Sets how hard it walks, to keep its place in the file.
 */
export function follow(a: Animal, dt: number, trails: Trails) {
  const { p, brain } = a
  if (!a.travel) {
    a.rest = (a.rest ?? 0) - dt
    if (a.rest > 0 || brain.action !== 'walk') return
    a.rest = 5
    const under = a.band.find((m) => m.travel && m.brain.hp)
    if (under) {
      const { trip } = under.travel!, tail = trip.order.at(-1)!.travel
      a.travel = { trip, along: (tail?.trip === trip ? tail.along : under.travel!.along) - spacing(a), lost: 0, skirt: 0 }
      trip.order.push(a)
    } else if (a.band.find((m) => m.brain.hp) === a && trails.near(p.x, p.z, notice, spot)) {
      // Its own rolls, the same whenever it stands here.
      let seed = (Math.imul(a.id.i, 73856093) ^ Math.imul(a.id.j, 19349663) ^ Math.floor(spot.at)) >>> 0
      start(trails, a.band, spot, 0, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    }
    if (!a.travel) return
  }
  const travel = a.travel, { trip } = travel
  brain.follow()
  place(trip, travel.along, here)
  const off = Math.hypot(p.x - here.x, p.z - here.z), was = travel.along
  if (off < 9)
    for (let k = 0; k < 2; k++) {
      // Slide on to the point of the trail abreast of it.
      place(trip, travel.along, here)
      place(trip, travel.along + 1, ahead)
      travel.along += clamp((p.x - here.x) * (ahead.x - here.x) + (p.z - here.z) * (ahead.z - here.z), 0, 3)
    }
  if (travel.along > was + 1e-3 || off >= 9) travel.lost = 0
  else if (brain.speed > 0.4) travel.lost += dt
  if (travel.lost > 20) return void leave(a, 60)

  let first: Animal | undefined, before: Animal | undefined, last = a
  for (const m of trip.order) {
    if (m.travel?.trip !== trip || !m.brain.hp) continue
    first ??= m
    if (m === a) before = last === a ? undefined : last
    last = m
  }
  if (first === a) {
    if (travel.along >= trip.end - 0.5) {
      // Everyone steps off to the same side and feeds.
      const course = a.yaw + (brain.nerve < 0.5 ? -1 : 1) * 1.1, rest = 60 + 90 * brain.nerve
      for (const m of trip.order)
        if (m.travel?.trip === trip) {
          leave(m, rest)
          m.course = course
        }
      return
    }
    // The leader does not walk away from its tail.
    brain.effort = travel.along - last.travel!.along > 4.5 * trip.order.length + 8 ? 0.5 : 1
  } else if (before) brain.effort = clamp(1 + 0.3 * (before.travel!.along - travel.along - spacing(before)), 0, 2.4)
  if ((travel.skirt -= dt) > 0) return a.course
  place(trip, travel.along + (off < 9 ? 2.2 : 0), ahead)
  // Each keeps its own side of the tread.
  const side = (brain.nerve - 0.5) * tread(0.5), dx = ahead.x - p.x, dz = ahead.z - p.z, d = Math.hypot(dx, dz) || 1
  return (a.course = Math.atan2(dx + (dz / d) * side, dz - (dx / d) * side))
}
