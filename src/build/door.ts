// A shelter's door, where it really is: the wall on the front of an air space, hung on its edge and
// standing open. The renderer draws it here and the view ray meets it here, so what the pilot sees
// is what they touch. Headless and pure.

import { type CompiledAssembly, composePose, type Pose, type Quat, rotate } from '../engineering'
import { halfExtents } from './state'

type Part = CompiledAssembly['parts'][number]

/** How far an open door stands swung about its hinge, rad. */
export const DOOR_SWING = 1.3

const doors = new WeakMap<CompiledAssembly, ReadonlySet<string>>()

/**
 * A shelter's door: of the walls closing in an air space, the one on its front (−Z) side. It stands
 * open on its hinge so the pilot can step in out of the weather.
 */
export function doorsOf(c: CompiledAssembly): ReadonlySet<string> {
  let found = doors.get(c)
  if (!found) doors.set(c, (found = find(c)))
  return found
}
function find(c: CompiledAssembly): Set<string> {
  const best = new Map<string, { path: string; facing: number }>()
  for (const k of c.connections) {
    const zoneEnd = [k.a, k.b].find((e) => e.port === 'envelope' && c.byPath.get(e.part)?.spec.zone)
    if (!zoneEnd) continue
    const wall = c.byPath.get(zoneEnd === k.a ? k.b.part : k.a.part)
    const zone = c.byPath.get(zoneEnd.part)!
    if (!wall) continue
    const h = halfExtents(wall.spec.shape)
    const n: [number, number, number] = [0, 0, 0]
    n[h.indexOf(Math.min(...h))] = 1
    const w = rotate(wall.pose.quaternion, n)
    if (Math.abs(w[1]) > 0.5) continue // a roof or a floor
    const facing = (zone.pose.position[2] - wall.pose.position[2]) * Math.abs(w[2])
    const b = best.get(zone.path)
    if (!b || facing > b.facing) best.set(zone.path, { path: wall.path, facing })
  }
  return new Set([...best.values()].map((d) => d.path))
}

/** The pose of an open door in its assembly: hung on its edge at local −X, swung about its height (local Z). */
export function openDoorPose(p: Part): Pose {
  const h = halfExtents(p.spec.shape)
  const swing: Quat = [0, 0, Math.sin(DOOR_SWING / 2), Math.cos(DOOR_SWING / 2)]
  const back = rotate(swing, [h[0], 0, 0])
  return composePose(p.pose, { position: [back[0] - h[0], back[1], back[2]], quaternion: swing })
}

/** Where a part stands as built: an open door on its hinge, everything else where the assembly put it. */
export const standingPose = (c: CompiledAssembly, p: Part): Pose => (doorsOf(c).has(p.path) ? openDoorPose(p) : p.pose)
