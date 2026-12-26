import { altitude } from '../../land'
import { inland } from '../../worldsim'
import type { Point } from '../solid'

export type Runway = Point & { y: number; length: number; width: number; heading: number }

/** All a village is grown from. Every line is optional: what is missing is found on the land. */
export type Site = Point & {
  name: string
  /** What the place lives on, such as 'village', 'port' or 'river town'. */
  kind: string
  people: number
  /** A further street of a town, whose store, school and church stand elsewhere. */
  homesOnly?: boolean
  strip?: Runway
  road?: readonly Point[]
  shore?: readonly Point[]
  seed?: number
}

/**
 * The ground the village stands on. One height serves for what is drawn and for
 * what is solid, so the two always agree. It must not change afterwards: give it
 * the surveyed ground, not the detail worked out around the player.
 */
export type Land = {
  ground(x: number, z: number): number
  /** Under water, or low enough to flood. */
  wet(x: number, z: number): boolean
  /** Dry, but spoken for: another street, a trail or the way into a runway. */
  taken?(x: number, z: number): boolean
}
export const landFrom = (ground: Land['ground']): Land => ({
  ground,
  wet: (x, z) => ground(x, z) < 0.9 || inland(x, z) > 0,
})
export const earth = landFrom(altitude)

export function mix(a: number, b: number) {
  let n = Math.imul(a ^ (b + 0x9e3779b9), 0x85ebca6b)
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35)
  return (n ^ (n >>> 16)) >>> 0
}
export function seedOf(site: Site) {
  let n = mix(Math.round(site.x), Math.round(site.z))
  for (const c of site.name) n = mix(n, c.charCodeAt(0))
  return mix(n, site.seed ?? 0)
}

/**
 * How high something may stand here above the runway. Nothing at all along the
 * roll and under the first 440 m of either approach, which widens by 15%. From
 * its edges the limit climbs one metre in four.
 */
export function ceiling(strip: Runway | undefined, x: number, z: number) {
  if (!strip) return Infinity
  const cos = Math.cos(strip.heading), sin = Math.sin(strip.heading)
  const across = Math.abs((x - strip.x) * cos + (z - strip.z) * sin)
  const beyond = Math.max(0, Math.abs((z - strip.z) * cos - (x - strip.x) * sin) - strip.length / 2)
  const side = across - strip.width / 2 - 10 - 0.15 * beyond
  if (beyond > 440) return Math.max(side / 4, beyond / 20)
  return Math.max(0, side / 4)
}

/**
 * Average directions of lines, which point both ways. Doubling each angle first
 * lets north and south agree instead of cancelling. Returns the end of the
 * average nearest to `facing`.
 */
export function blend(facing: number, lines: readonly { angle: number; weight: number }[]) {
  let c = 0, s = 0
  for (const { angle, weight } of lines) {
    c += weight * Math.cos(2 * angle)
    s += weight * Math.sin(2 * angle)
  }
  if (Math.hypot(c, s) < 1e-6) return facing
  const axis = Math.atan2(s, c) / 2
  return Math.cos(axis - facing) < 0 ? axis + Math.PI : axis
}
