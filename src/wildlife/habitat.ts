import * as T from 'three'
import { apron, bank, ice, noise, random, runway } from '../land'
import { ecology } from '../env/ecology'
import type { Season } from '../wilderness/seasons'
import type { Obstacles } from '../world'
import { Behavior, bird, type Species } from './behavior'
import type { Carriage } from './bones'
import { designs } from './designs'
import type { Loose } from './impact'
import type { Kill } from './kills'
import type { Trails } from './trails'
import { settle, type Travel } from './travel'

export type Habitat = {
  altitude: (x: number, z: number) => number
  obstacles?: Obstacles
  surface?: (x: number, z: number) => number
  /** Whether the lakes are open or frozen. Autumn when left out. */
  season?: () => Season
  /** Game trails, for those that walk. */
  trails?: Trails
}

export function habitat(
  y: number,
  shore: number,
  slope: number,
  cover: number,
  hour: number,
  roll: number,
  glacier = 0,
): Species | undefined {
  const h = ((hour % 24) + 24) % 24
  const twilight = Math.abs(h - 6) < 2 || Math.abs(h - 19) < 2
  if (roll < 0.046) return shore < 145 && h >= 5 && h < 22 ? 'eagle' : 'raven'
  // Nothing grows on a glacier, so nothing stands about on one.
  if (glacier > 0.12) return
  if (y < 0.6 || y > 1370 || slope > 0.74 || shore < 3) return
  if (y > 630 || (y > 360 && slope > 0.36)) return roll < 0.26 ? 'sheep' : undefined
  if (roll < 0.09) return 'fox'
  if (shore < 26 || (slope > 0.13 && cover > 0.41 && cover < 0.72))
    return roll < (twilight ? 0.69 : 0.39) ? 'bear' : undefined
  if (shore < 115 || (y < 115 && cover > 0.53 && slope < 0.15))
    return roll < (twilight ? 0.66 : 0.43) ? 'moose' : undefined
  if (y > 260 || cover < 0.37) return roll < (twilight ? 0.33 : 0.23) ? 'caribou' : undefined
}

export type Animal = {
  p: T.Vector3
  flight: number
  yaw: number
  course: number
  scale: number
  /** Bull, cow or calf: its place in its species' list. */
  form: number
  brain: Behavior
  elapsed: number
  /** The way it is turning to, round something it walked up to, and how long it then keeps to it, s. */
  round?: { way: number; left: number }
  /** The cell it was grown in and its place there: who it is, for as long as the world lasts. */
  id: { i: number; j: number; k: number }
  /** Everyone it runs with, itself included. */
  band: Animal[]
  /** How open its view of the pilot was when last checked, and when. */
  view: number
  looked: number
  /** Where it last knew the pilot to be. */
  seen?: { x: number; z: number }
  /** How it holds itself, and the slope it stands on: up to the front and to the right, and where that was measured. */
  how?: Carriage
  lie?: { x: number; z: number; yaw: number; ahead: number; right: number }
  /** How steeply a bird is rolled into its turn and nosed up, radians. */
  bank?: number
  pitch?: number
  loose?: Loose
  /** Its walk along a game trail, while it is on one, and how long it stays off them, s. */
  travel?: Travel
  rest?: number
  kill?: Kill
}
export const cellSize = 124
/** Which form of its kind an animal is, settled by who it is. One alone is grown. */
export function formOf(s: Species, { i, j, k }: Animal['id'], alone: boolean) {
  if (bird(s)) return 0
  const forms = designs[s].forms, grown = alone ? forms.filter((f) => f.name !== 'calf') : forms
  let roll = random(Math.imul(i, 40503) ^ Math.imul(j, 30029) ^ Math.imul(k + 1, 9176))() * grown.reduce((sum, f) => sum + f.share, 0)
  return Math.max(0, grown.findIndex((f) => (roll -= f.share) < 0))
}
export function populate(
  i: number,
  j: number,
  hour: number,
  land: Habitat,
  clear: (p: T.Vector3) => boolean,
): Animal[] {
  const rng = random(Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 37491)
  const x = (i + 0.15 + 0.7 * rng()) * cellSize,
    z = (j + 0.15 + 0.7 * rng()) * cellSize
  const y = land.altitude(x, z),
    shore = bank(x, z)
  const slope = Math.hypot(land.altitude(x + 6, z) - y, land.altitude(x, z + 6) - y) / 6
  const s = habitat(y, shore, slope, noise(x / 138, z / 138), hour, rng(), ice(x, z))
  if (!s) return []
  // Bands keep to the open, where they can see a wolf coming.
  if (s === 'sheep' && ecology(x, z).canopy > 0.2) return []
  const count =
    s === 'caribou'
      ? 9 + Math.floor(11 * rng())
      : s === 'sheep'
        ? 3 + Math.floor(5 * rng())
        : s === 'raven'
          ? 3
          : 1
  const course = rng() * Math.PI * 2,
    animals: Animal[] = []
  for (let k = 0; k < count; k++) {
    const id = { i, j, k }, form = formOf(s, id, count === 1)
    const a = k * 2.4,
      radius = 5 * Math.sqrt(k) * (0.8 + rng() * 0.48)
    let px = x + Math.sin(a) * radius,
      pz = z + Math.cos(a) * radius
    // Fishing bears prefer open gravel to the adjoining dense willow belt.
    if (s === 'bear' && shore < 18) {
      let best = Infinity
      for (let u = -28; u <= 28; u += 4)
        for (let v = -28; v <= 28; v += 4) {
          const d = bank(x + u, z + v)
          if (d < 4 || d > 12) continue
          const cover = noise((x + u) / 27, (z + v) / 32)
          const cost = cover + 0.002 * Math.hypot(u, v)
          if (cost < best) {
            best = cost
            px = x + u
            pz = z + v
          }
        }
    }
    const p = new T.Vector3(px, (land.surface ?? land.altitude)(px, pz), pz)
    const flight = bird(s) ? (s === 'eagle' ? 49 : 23) + rng() * 28 : 0
    if (flight) p.y = Math.max(0, p.y) + flight
    else if (p.y < 0.6 || runway(px, pz) || apron(px, pz) < 3 || !clear(p)) continue
    const yaw = course + (rng() - 0.5) * 0.54
    animals.push({
      p,
      flight,
      yaw,
      course: yaw,
      scale: (0.92 + rng() * 0.16) * (bird(s) ? 1 : designs[s].forms[form].scale),
      form,
      brain: new Behavior(s, rng()),
      elapsed: 0,
      id,
      band: animals,
      view: 0,
      looked: -Infinity,
    })
  }
  if (land.trails && animals.length && !bird(s) && settle(land.trails, animals, x, z, cellSize / 2, rng))
    for (const { p } of animals) p.y = (land.surface ?? land.altitude)(p.x, p.z)
  return animals
}
