import * as T from 'three'
import { stature } from './behavior'
import type { Animal } from './habitat'

// Where a bullet goes in and what it finds on the way through.

export type Zone = 'brain' | 'skull' | 'vitals' | 'body'
export type Wound = { distance: number; zone: Zone; damage: number }
/** Damage for each zone, times the cartridge's. */
const harm: Record<Zone, number> = { brain: 4, skull: 0.8, vitals: 2.4, body: 1 }

const forward = new T.Vector3(),
  reach = new T.Vector3(),
  sphere = new T.Sphere()

// Distance along the ray into a sphere at (along the body, up), or -1.
function into(ray: T.Ray, a: Animal, along: number, up: number, radius: number) {
  sphere.center.copy(a.p).addScaledVector(forward, along)
  sphere.center.y += up
  reach.subVectors(sphere.center, ray.origin)
  const middle = reach.dot(ray.direction),
    gap = radius * radius - (reach.lengthSq() - middle * middle)
  if (gap < 0) return -1
  const enter = middle - Math.sqrt(gap)
  // From inside the body counts as touching it.
  return enter >= 0 ? enter : middle + Math.sqrt(gap) >= 0 ? 0 : -1
}

/** What a shot along `ray` does to an animal, taking what it meets in the order it meets it. */
export function strike(ray: T.Ray, a: Animal): Wound | undefined {
  const h = stature[a.brain.species] * a.scale,
    rise = a.brain.rise
  forward.set(Math.sin(a.yaw), 0, Math.cos(a.yaw))
  const chestZ = -rise * 0.32,
    chestY = a.flight ? 0 : h * (0.64 + rise * 0.41),
    headZ = h * (0.75 - rise * 0.92),
    headY = a.flight ? 0 : h * (0.83 + rise * 0.88)
  const head = into(ray, a, headZ, headY, h * 0.218),
    body = into(ray, a, chestZ, chestY, h * 0.39)
  if (head < 0 && body < 0) return
  if (head >= 0 && (body < 0 || head <= body)) {
    // The brain is a small target high in the skull. A shot that misses it glances or breaks a jaw.
    const brain = into(ray, a, headZ - 0.02 * h, headY + 0.03 * h, h * 0.085) >= 0
    const zone = brain ? 'brain' : 'skull'
    return { distance: head, zone, damage: harm[zone] }
  }
  // Heart and lungs lie low behind the shoulder. Reached from behind, the bullet spends itself in
  // the paunch first.
  const front = 0.2 * h * (1 - rise)
  const vitals = into(ray, a, chestZ + front, chestY - 0.06 * h + rise * 0.14 * h, h * 0.15)
  if (vitals < 0) return { distance: body, zone: 'body', damage: harm.body }
  const through = Math.exp(-Math.max(0, vitals - body - 0.2 * h) / 0.35)
  return { distance: body, zone: 'vitals', damage: harm.body + (harm.vitals - harm.body) * through }
}
