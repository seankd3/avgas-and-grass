// Staking a bush strip anywhere in the valley. The ground decides: the proposed corridor is walked
// station by station, and a site is turned down for the physical reason a pilot pacing it out
// would find (open water, a grade or side slope a Cub can't use, a hump, standing timber, or another
// strip's runway or approach). A strip that passes joins the live strip list, so the GPS, the chart
// and the wheels on its surface all know it.

import { stakedStrip, stripDistance, strips, type Strip } from '../land'
import { contact } from '../wilderness/water'
import { baseline, type Season } from '../wilderness/seasons'
import type { CustomStrip, StripSurface } from './state'

/** A staked strip: 120 m of usable runway, 18 m wide (a Super Cub needs about 60 m at gross on gravel). */
export const STAKE = { lengthM: 120, widthM: 18, maxGradeDeg: 6, maxCrossDeg: 6, maxHumpM: 0.9, stationM: 10 } as const

export type Ground = {
  readonly altitude: (x: number, z: number) => number
  readonly season?: Season
  /** Water over the ground at a point: its depth and whether it is frozen (default: the world's rivers, lakes and sea). */
  readonly water?: (x: number, z: number, y: number) => { readonly depth: number; readonly ice: boolean; readonly top: number }
  /** Standing trees (or other solid things) within r of a point. */
  readonly timber?: (x: number, z: number, r: number) => number
  /** Places that must stay clear, like the wreck and survey sites. */
  readonly keepClear?: readonly { readonly x: number; readonly z: number; readonly radius: number; readonly name: string }[]
  /** The strips already in the world (default: the live list). */
  readonly strips?: readonly Strip[]
  /** What the pilot has built: each as the box the airplane would hit (centre, east-west and north-south size). */
  readonly built?: readonly { readonly x: number; readonly z: number; readonly w: number; readonly d: number; readonly name: string }[]
}

export type Grading =
  | { readonly ok: true; readonly strip: Omit<CustomStrip, 'id' | 'name'>; readonly gradeDeg: number; readonly crossDeg: number }
  | { readonly ok: false; readonly reason: string }

const deg = (r: number) => (r * 180) / Math.PI

/**
 * Walk a proposed corridor centred at (x, z) running along `heading` (clockwise from −Z) and say
 * whether it can be a strip, or exactly why not.
 */
export function gradeSite(x: number, z: number, heading: number, ground: Ground, lengthM: number = STAKE.lengthM, widthM: number = STAKE.widthM): Grading {
  const sin = Math.sin(heading), cos = Math.cos(heading)
  // Along +heading is (sin, −cos); across is (cos, sin), as land.ts localPoint has it.
  const at = (across: number, along: number) => ({ x: x + across * cos + along * sin, z: z + across * sin - along * cos })
  const season = ground.season ?? baseline
  const water = ground.water ?? ((wx: number, wz: number, y: number) => {
    const c = contact(wx, wz, season, y)
    return { depth: y < 0.15 && !c.ice ? Math.max(c.top - c.bed, -y, 0.1) : c.top - c.bed, ice: c.ice, top: c.top }
  })
  const half = lengthM / 2, side = widthM / 2
  const stations = Math.round(lengthM / STAKE.stationM)
  const acrossAt = [-side, -side / 2, 0, side / 2, side]
  const centre: number[] = []
  let frozen = 0
  let sum = 0, count = 0
  const heights: { a: number; l: number; y: number }[] = []
  for (let i = 0; i <= stations; i++) {
    const along = -half + (i * lengthM) / stations
    for (const across of acrossAt) {
      const p = at(across, along)
      const y = ground.altitude(p.x, p.z)
      if (!Number.isFinite(y)) return { ok: false, reason: `no ground surveyed ${Math.round(along + half)} m down the line` }
      const c = water(p.x, p.z, y)
      if (c.ice) frozen++
      else if (c.depth > 0.05)
        return { ok: false, reason: `open water ${(Math.round(c.depth * 10) / 10).toFixed(1)} m deep ${Math.round(along + half)} m down the line` }
      heights.push({ a: across, l: along, y: c.ice ? c.top : y })
      if (across === 0) centre.push(c.ice ? c.top : y)
      sum += c.ice ? c.top : y
      count++
    }
  }
  // Grade: the steepest 10 m of the centreline, and the overall slope.
  let grade = 0, gradeAt = 0
  for (let i = 1; i < centre.length; i++) {
    const g = Math.atan(Math.abs(centre[i] - centre[i - 1]) / (lengthM / stations))
    if (g > grade) (grade = g), (gradeAt = i * (lengthM / stations))
  }
  if (deg(grade) > STAKE.maxGradeDeg) return { ok: false, reason: `the ground falls ${deg(grade).toFixed(1)}° ${Math.round(gradeAt)} m down the line (${STAKE.maxGradeDeg}° at most)` }
  // Side slope across each station.
  let cross = 0, crossAt = 0
  for (let i = 0; i <= stations; i++) {
    const row = heights.slice(i * acrossAt.length, (i + 1) * acrossAt.length)
    const c = Math.atan(Math.abs(row[row.length - 1].y - row[0].y) / widthM)
    if (c > cross) (cross = c), (crossAt = (i * lengthM) / stations)
  }
  if (deg(cross) > STAKE.maxCrossDeg) return { ok: false, reason: `a ${deg(cross).toFixed(1)}° side slope ${Math.round(crossAt)} m down the line (${STAKE.maxCrossDeg}° at most)` }
  // Humps and hollows: how far the ground stands off a plane fitted through it.
  const mean = sum / count
  let sl = 0, sll = 0, sa = 0, saa = 0
  for (const h of heights) (sl += h.l * (h.y - mean)), (sll += h.l * h.l), (sa += h.a * (h.y - mean)), (saa += h.a * h.a)
  const kl = sll ? sl / sll : 0, ka = saa ? sa / saa : 0
  let hump = 0, humpAt = 0
  for (const h of heights) {
    const off = Math.abs(h.y - (mean + kl * h.l + ka * h.a))
    if (off > hump) (hump = off), (humpAt = h.l + half)
  }
  if (hump > STAKE.maxHumpM) return { ok: false, reason: `a ${hump.toFixed(1)} m hump or hollow ${Math.round(humpAt)} m down the line` }
  // Standing timber in the corridor.
  if (ground.timber) {
    let trees = 0
    for (let i = 0; i <= stations; i++) {
      const p = at(0, -half + (i * lengthM) / stations)
      trees += ground.timber(p.x, p.z, Math.max(side, lengthM / stations / 2 + 1))
    }
    if (trees > 0) return { ok: false, reason: `${trees} standing ${trees === 1 ? 'tree' : 'trees'} in the corridor` }
  }
  // Other strips: their runways, and the clear approaches beyond their ends.
  for (const s of ground.strips ?? strips) {
    if (Math.hypot(s.x - x, s.z - z) > s.length / 2 + 440 + half + 100) continue
    for (let i = 0; i <= stations; i++)
      for (const across of [-side, 0, side]) {
        const p = at(across, -half + (i * lengthM) / stations)
        if (stripDistance(s, p.x, p.z) < 12) return { ok: false, reason: `it runs onto ${s.name}` }
        const dx = p.x - s.x, dz = p.z - s.z
        if (Math.abs(dx * s.cos + dz * s.sin) < 62 && Math.abs(dz * s.cos - dx * s.sin) < s.length / 2 + 440)
          return { ok: false, reason: `it lies across the approach to ${s.name}` }
      }
  }
  // Anything built in the corridor: the runway's rectangle against each build's box.
  for (const b of ground.built ?? []) {
    const dx = b.x - x, dz = b.z - z
    const apart = (nx: number, nz: number, runway: number) => Math.abs(dx * nx + dz * nz) > runway + (b.w / 2) * Math.abs(nx) + (b.d / 2) * Math.abs(nz)
    const runway = (nx: number, nz: number) => half * Math.abs(sin * nx - cos * nz) + side * Math.abs(cos * nx + sin * nz)
    if (![[sin, -cos], [cos, sin], [1, 0], [0, 1]].some(([nx, nz]) => apart(nx, nz, runway(nx, nz))))
      return { ok: false, reason: `it runs into the ${b.name}` }
  }
  for (const k of ground.keepClear ?? []) {
    for (let i = 0; i <= stations; i++) {
      const p = at(0, -half + (i * lengthM) / stations)
      if (Math.hypot(p.x - k.x, p.z - k.z) < k.radius + side) return { ok: false, reason: `it runs through ${k.name}` }
    }
  }
  const surface: StripSurface = frozen > count / 2 ? 'ice' : mean > 700 ? 'rock' : 'grass'
  return { ok: true, strip: { x, z, y: Math.round(mean * 100) / 100, heading, lengthM, widthM, surface }, gradeDeg: deg(grade), crossDeg: deg(cross) }
}

/** Name the next strip the pilot stakes. */
export const stripName = (n: number) => `Bush Strip ${n}`

/**
 * Make the live strip list carry exactly these custom strips (by name), after any surveyed ones.
 * Returns the live Strip for each.
 */
export function syncStrips(custom: readonly CustomStrip[], live: Strip[] = strips): Strip[] {
  const names = new Set(custom.map((c) => c.name))
  for (let i = live.length - 1; i >= 0; i--) if (live[i].staked && !names.has(live[i].name)) live.splice(i, 1)
  return custom.map((c) => {
    const have = live.find((s) => s.staked && s.name === c.name)
    if (have && have.x === c.x && have.z === c.z && have.heading === c.heading) return have
    if (have) live.splice(live.indexOf(have), 1)
    const s = stakedStrip(c.name, c.surface, c.x, c.z, c.lengthM, c.widthM, c.y, c.heading)
    live.push(s)
    return s
  })
}

/** Where the cones go: both ends and both edges at every 30 m, and the windsock beside the threshold. */
export function stripMarks(s: Pick<CustomStrip, 'x' | 'z' | 'heading' | 'lengthM' | 'widthM'>) {
  const sin = Math.sin(s.heading), cos = Math.cos(s.heading)
  const at = (across: number, along: number) => ({ x: s.x + across * cos + along * sin, z: s.z + across * sin - along * cos })
  const cones: { x: number; z: number }[] = []
  const half = s.lengthM / 2, side = s.widthM / 2
  for (let along = -half; along <= half + 1e-6; along += 30) for (const across of [-side, side]) cones.push(at(across, along))
  for (const end of [-half, half]) for (const across of [-side / 2, 0, side / 2]) cones.push(at(across, end))
  return { cones, windsock: at(side + 6, -half + 15) }
}
