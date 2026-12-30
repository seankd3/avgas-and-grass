import { gradeSite } from '../build/strips'
import { cub, stock, takeoffRoll } from '../career/loadsheet'
import { localPoint, type Strip } from '../land'
import { contact } from '../wilderness/water'
import type { Obstacle } from '../world'
import type { Point } from './features'

export interface Site {
  strip: Strip
  /** Everywhere the work takes the pilot on foot. */
  stops: readonly (Point & { what: string })[]
  obstacles: readonly Obstacle[]
}
export interface Land {
  /** The ground as surveyed, before the game levels the runway over it. */
  surveyed: (x: number, z: number) => number
  /** The ground underfoot. */
  altitude: (x: number, z: number) => number
  water?: typeof contact
}
export interface Finding {
  place: string
  type: string
  check: 'length' | 'ground' | 'approach' | 'walk'
  problem: string
  /** What was measured and the limit it broke, where there is one. */
  measured?: number
  limit?: number
  x: number
  z: number
}

/** One metre up in twenty, the clear way every bush strip needs off its open ends. */
export const glide = 0.05
/** The longest takeoff roll a pilot accepts leaves half the strip over. */
const margin = 1.5
const near = 60, far = 1500, side = 30
/** What a full Cub climbs on a warm day in the hills, and how far past the straight part to look. */
const climbing = 0.07, beyond = 2500

/** Off each end the strip is flown from: the steepest climb over the ground ahead, and the easiest after a turn. */
export function approaches(s: Strip, altitude: Land['altitude']) {
  // A strip that ends at a wall is flown into and out of over its other end.
  return (s.oneWay ? [1] : [1, -1]).map(end => {
    let climb = -Infinity, at: Point = s, distance = 0
    for (let out = near; out <= far; out += 20) for (const across of [-side, 0, side]) {
      const p = localPoint(s, across, end * (s.length / 2 + out))
      const rise = (Math.max(0, altitude(p.x, p.z)) - s.y) / out
      if (rise > climb) [climb, at, distance] = [rise, p, out]
    }
    // Past the straight part a pilot turns for the lowest ground. Some way out must stay below the climb.
    const from = localPoint(s, 0, end * (s.length / 2 + far)), ahead = s.heading + (end > 0 ? Math.PI : 0)
    let out = Infinity
    for (let turn = -90; turn <= 90; turn += 15) {
      const way = ahead + turn * Math.PI / 180
      let steep = -Infinity
      for (let d = 100; d <= beyond; d += 50) for (const across of [-side, 0, side]) {
        const x = from.x + Math.sin(way) * d + Math.cos(way) * across, z = from.z - Math.cos(way) * d + Math.sin(way) * across
        steep = Math.max(steep, (Math.max(0, altitude(x, z)) + 30 - s.y) / (far + d))
      }
      out = Math.min(out, steep)
    }
    return { end: Math.round((s.heading * 180 / Math.PI + (end > 0 ? 180 : 0)) % 360), climb, at, distance, out, from }
  })
}
/** The runway a full Cub wants on a warm, still, wet day. */
export const wanted = (s: Strip) =>
  margin * takeoffRoll(cub.maxGrossKg, { surface: s.surface, elevationM: s.y, temperatureC: 22, headwindMs: 0, wetness: 1, engine: 1 }, stock)

export function checkSite({ strip: s, stops, obstacles }: Site, land: Land): Finding[] {
  const out: Finding[] = []
  const find = (check: Finding['check'], problem: string, at: Point = s, measured?: number, limit?: number) => {
    const round = (n: number) => Math.round(n * 1000) / 1000
    out.push({ place: s.name, type: s.type, check, problem, ...(measured !== undefined && { measured: round(measured), limit: round(limit!) }), x: Math.round(at.x), z: Math.round(at.z) })
  }

  const need = wanted(s)
  if (need > s.length) find('length', `a full Cub needs ${Math.ceil(need)} m on a warm day`, s, s.length, need)

  const graded = gradeSite(s.x, s.z, s.heading, { altitude: land.surveyed, strips: [], water: () => ({ depth: 0, ice: false, top: 0 }) }, s.length, s.width)
  if (!graded.ok) find('ground', graded.reason)

  for (const { end, climb, at, distance, out, from } of approaches(s, land.altitude)) {
    const which = `the ${String(end).padStart(3, '0')}° end`
    if (climb > glide) find('approach', `ground in the way ${distance} m off ${which}`, at, climb, glide)
    else if (out > climbing) find('approach', `no turn off ${which} clears the hills`, from, out, climbing)
  }

  const lost = unreached(s, stops, obstacles, land)
  for (const stop of lost) find('walk', `no way on foot from the strip to ${stop.what}`, stop)
  return out
}

/** Flood out from the runway over ground a person can cross, a metre at a time. */
function unreached(s: Strip, stops: Site['stops'], obstacles: readonly Obstacle[], land: Land) {
  if (!stops.length) return []
  const water = land.water ?? contact
  // Start on the runway, level with each stop, so the walk along it need not be searched.
  const starts = stops.map(p => {
    const along = (p.z - s.z) * s.cos - (p.x - s.x) * s.sin
    return localPoint(s, 0, Math.max(-s.length / 2, Math.min(s.length / 2, along)))
  })
  const all = [...stops, ...starts], room = 25
  const west = Math.min(...all.map(p => p.x)) - room, north = Math.min(...all.map(p => p.z)) - room
  const cols = Math.ceil(Math.max(...all.map(p => p.x)) + room - west), rows = Math.ceil(Math.max(...all.map(p => p.z)) + room - north)
  const height = new Float32Array(cols * rows).fill(NaN), shut = new Uint8Array(cols * rows)
  const ground = (i: number) => {
    if (height[i] === height[i]) return height[i]
    const x = west + i % cols, z = north + Math.floor(i / cols), y = height[i] = land.altitude(x, z)
    // The same water that stops the pilot's feet in src/player/body.ts.
    const w = water(x, z, undefined, y)
    if (!w.ice && (w.top - w.bed > 0.21 || w.bed < 0.1)) shut[i] = 1
    return y
  }
  for (const o of obstacles) {
    const w = o.w / 2 + 0.31, d = o.d / 2 + 0.31
    for (let r = Math.max(0, Math.ceil(o.z - d - north)); r <= Math.min(rows - 1, Math.floor(o.z + d - north)); r++)
      for (let c = Math.max(0, Math.ceil(o.x - w - west)); c <= Math.min(cols - 1, Math.floor(o.x + w - west)); c++) {
        const i = r * cols + c, y = ground(i)
        // Low enough to step on, or high enough to walk under.
        if (o.y + o.h > y + 0.4 && o.y < y + 1.8) shut[i] = 1
      }
  }
  const cell = (p: Point) => Math.round(p.z - north) * cols + Math.round(p.x - west)
  const seen = new Uint8Array(cols * rows), queue: number[] = []
  for (const p of starts) if (!seen[cell(p)]) {
    seen[cell(p)] = 1
    queue.push(cell(p))
  }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], c = i % cols, y = ground(i)
    for (const j of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
      if (j < 0 || j >= seen.length || seen[j]) continue
      if (Math.abs(ground(j) - y) > 0.96 || shut[j]) continue
      seen[j] = 1
      queue.push(j)
    }
  }
  return stops.filter(p => {
    const c = Math.round(p.x - west), r = Math.round(p.z - north)
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (seen[(r + b) * cols + c + a]) return false
    return true
  })
}
