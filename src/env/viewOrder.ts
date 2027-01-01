import type { Vector3 } from 'three'

/** Queue detail by range, charging extra for work outside the forward view.
 * Keep the foreground in every direction for quick turns and shadows.
 * The horizontal component of the unit sightline fades the bias out when
 * looking straight down. No visibility or detail threshold uses this cost. */
export function viewOrder(distance: number, dx: number, dz: number, view: Vector3 | undefined, foreground: number, bias = 3) {
  if (!view || distance <= foreground) return distance
  const level = Math.sqrt(view.x * view.x + view.z * view.z)
  const along = (dx * view.x + dz * view.z) / Math.sqrt(dx * dx + dz * dz)
  // Full priority through about 45 degrees either side, then a soft shoulder.
  const outside = Math.min(level, Math.max(0, 2 * (0.7 * level - along)))
  return distance + (distance - foreground) * bias * outside
}
