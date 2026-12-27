import type { Matrix4 } from 'three'
import { smooth } from '../../land'
import { species } from '../boughs'

// Exposed spruce keep a broad skirt while the leader is stunted. Use the
// existing yaw as the per-tree seed so no placement rolls or roots move.
function exposure(y: number) {
  return smooth(225, 365, y)
}

export function stemHeight(y: number, id: number, angle: number, h: number) {
  if (id >= species.birch.start) return h
  const stress = exposure(y)
  const shelter = (angle * 1.73) % 1
  return h * (1 - (1 - shelter) ** 2 * 0.17 - stress * (0.47 - 0.19 * shelter))
}

// Sixteen prototypes make a whole forest. Each tree grows a little wider or
// slimmer than its prototype and bends its own way, seeded by its yaw, so its
// mesh, its shadow and its card agree at every distance.
const own = (angle: number, rate: number) => (angle * rate) % 1

/** Breadth of the crown against its prototype. */
export function stemSpread(id: number, angle: number) {
  if (id >= species.snag.start) return 1
  const vigour = own(angle, 13.73)
  return id < species.birch.start ? 0.84 + 0.44 * vigour : 0.88 + 0.29 * vigour
}

// Horizontal displacement from the root to the top of the instance axis.
export function stemLean(y: number, width: number, id: number, angle: number) {
  const spruce = id < species.birch.start
  const wind = spruce ? exposure(y) * width * 0.45 : 0
  const lean = width * (id === species.poplar.start ? 0.19 : spruce ? 0.08 : 0)
  const bend = id < species.snag.start ? width * (own(angle, 8.79) - 0.5) * (spruce ? 0.3 : 0.23) : 0
  const c = Math.cos(angle), s = Math.sin(angle)
  return { x: wind + lean * c + bend * s, z: wind * 0.26 - lean * s + bend * c }
}

// Shear the vertical axis in world space, equally on the turning card and
// its fixed mesh. Keep the root, vertical height and atlas yaw independent.
export function stemMatrix(
  matrix: Matrix4, x: number, y: number, z: number, h: number, width: number,
  id: number, angle: number, close: boolean,
) {
  const lean = stemLean(y, width, id, angle)
  const breadth = width * stemSpread(id, angle)
  const a = close ? breadth * Math.cos(angle) : breadth, b = close ? breadth * Math.sin(angle) : 0
  return matrix.set(
    a, lean.x, b, x,
    0, h, 0, y,
    -b, lean.z, a, z,
    0, 0, 0, 1,
  )
}
