import { localPoint, type Strip } from '../land'
import type { Roof } from '../weather/shelter'

// Spruce Creek, in strip-local metres. The roof covers the full raised slab.
// Retracted door panels leave a 4.6 m central opening on the runway side (+x).
export const hangarBay = { x: -36, z: 186, width: 19, depth: 23, doorWidth: 4.6, floor: 0.085 }

// Offsets from the bay centre. Keep the wing sweep, door track and rear
// access to the racks free. Face both banks of controls into the shop.
export const shopStations = [
  ['workbench', -4.45, -10.23, 0],
  ['drill-press', -2.42, -10.28, 0],
  ['lathe', -0.32, -10.31, 0],
  ['milling-machine', 2.3, -10.08, 0],
  ['welder', -3.8, 10.37, 2],
  ['hydraulic-press', -1.95, 10.36, 2],
  ['engine-hoist', 0.25, 9.91, 2],
  ['generator', 2.55, 10.35, 2],
] as const

export const pendants = { pitch: 5.54, row: 4.9, height: 5.603 }

/** The hangar's gable, for keeping the weather out. Its ridge runs across the bay, wall to door. */
export const hangarRoof = (strip: Strip): Roof => ({
  kind: 'hangar', ...localPoint(strip, hangarBay.x, hangarBay.z), yaw: -Math.atan2(strip.sin, strip.cos),
  halfX: hangarBay.width / 2, halfZ: hangarBay.depth / 2,
  floor: strip.y - 0.5, top: strip.y + 9.22, pitch: 2.74 / (hangarBay.depth / 2),
})
