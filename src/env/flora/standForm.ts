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

// Shear the vertical axis in world space, equally on the turning card and
// its fixed mesh. Keep the root, vertical height and atlas yaw independent.
export function stemMatrix(
  matrix: Matrix4, x: number, y: number, z: number, h: number, width: number,
  id: number, angle: number, close: boolean,
) {
  const spruce = id < species.birch.start
  const wind = spruce ? exposure(y) * width * 0.45 : 0
  const lean = width * (id === species.poplar.start ? 0.19 : spruce ? 0.08 : 0)
  const c = Math.cos(angle), s = Math.sin(angle)
  const a = close ? width * c : width, b = close ? width * s : 0
  return matrix.set(
    a, wind + lean * c, b, x,
    0, h, 0, y,
    -b, wind * 0.26 - lean * s, a, z,
    0, 0, 0, 1,
  )
}
