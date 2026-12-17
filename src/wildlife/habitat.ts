import * as T from 'three'
import { apron, bank, noise, random, runway } from '../land'
import type { Obstacle } from '../world'
import { Behavior, bird, type Species } from './behavior'

type Obstacles = Obstacle[] & { nearby?: (pos: T.Vector3, test: (o: Obstacle) => boolean) => boolean }
export type Habitat = {
  altitude: (x: number, z: number) => number
  obstacles?: Obstacles
  surface?: (x: number, z: number) => number
}

export function clearings(obstacles: Obstacles = []) {
  const grid = new Map<number, Obstacle[]>()
  const key = (x: number, z: number) => Math.floor(x / 16) * 65536 + Math.floor(z / 16)
  for (const o of obstacles) {
    for (let i = Math.floor((o.x - o.w / 2 - 1) / 16); i <= Math.floor((o.x + o.w / 2 + 1) / 16); i++)
      for (let j = Math.floor((o.z - o.d / 2 - 1) / 16); j <= Math.floor((o.z + o.d / 2 + 1) / 16); j++) {
        const id = key(i * 16, j * 16)
        if (!grid.has(id)) grid.set(id, [])
        grid.get(id)!.push(o)
      }
  }
  return (p: T.Vector3) => {
    const overlaps = (o: Obstacle) =>
      Math.abs(o.x - p.x) < o.w / 2 + 0.55 && Math.abs(o.z - p.z) < o.d / 2 + 0.55
    return !grid.get(key(p.x, p.z))?.some(overlaps) && !obstacles.nearby?.(p, overlaps)
  }
}

export function habitat(
  y: number,
  shore: number,
  slope: number,
  cover: number,
  hour: number,
  roll: number,
): Species | undefined {
  const h = ((hour % 24) + 24) % 24
  const twilight = Math.abs(h - 6) < 2 || Math.abs(h - 19) < 2
  if (roll < 0.046) return shore < 145 && h >= 5 && h < 22 ? 'eagle' : 'raven'
  if (y < 0.6 || y > 1370 || slope > 0.74 || shore < 3) return
  if (y > 630 || (y > 360 && slope > 0.36)) return roll < 0.26 ? 'sheep' : undefined
  if (roll < 0.09) return 'fox'
  if (shore < 26 || (slope > 0.13 && cover > 0.41 && cover < 0.72))
    return roll < (twilight ? 0.69 : 0.39) ? 'bear' : undefined
  if (shore < 115 || (y < 115 && cover > 0.53 && slope < 0.15))
    return roll < (twilight ? 0.66 : 0.43) ? 'moose' : undefined
  if (y > 260 || cover < 0.37) return roll < (twilight ? 0.33 : 0.23) ? 'caribou' : undefined
}

export const cellSize = 124
export function populate(
  i: number,
  j: number,
  hour: number,
  land: Habitat,
  clear: (p: T.Vector3) => boolean,
) {
  const rng = random(Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 37491)
  const x = (i + 0.15 + 0.7 * rng()) * cellSize,
    z = (j + 0.15 + 0.7 * rng()) * cellSize
  const y = land.altitude(x, z),
    shore = bank(x, z)
  const slope = Math.hypot(land.altitude(x + 6, z) - y, land.altitude(x, z + 6) - y) / 6
  const s = habitat(y, shore, slope, noise(x / 138, z / 138), hour, rng())
  if (!s) return []
  const count =
    s === 'caribou'
      ? 9 + Math.floor(11 * rng())
      : s === 'sheep'
        ? 3 + Math.floor(5 * rng())
        : s === 'raven'
          ? 3
          : 1
  const course = rng() * Math.PI * 2,
    animals = []
  for (let k = 0; k < count; k++) {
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
      scale: 0.88 + rng() * 0.22,
      brain: new Behavior(s, rng()),
      elapsed: 0,
    })
  }
  return animals
}
export type Animal = ReturnType<typeof populate>[number]
