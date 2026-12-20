import type { Matrix4, Vector4 } from 'three'
import { smooth } from '../../land'
import type { Conditions } from '../../weather/atmosphere'
import { species } from '../boughs'

export type CanopyAir = Pick<Conditions, 'wx' | 'wz' | 'gust'>

// One wind vector for both the full tree and its distant silhouette. Bend
// in world space so the model's random yaw can't reverse the direction.
// The last component lets individual shoots tremble even in still air.
export function canopyWind(out: Vector4, seconds: number, air?: CanopyAir) {
  const x = air?.wx ?? 0, z = air?.wz ?? 0
  const speed = Math.hypot(x, z)
  const force = Math.min(1, (speed + (air?.gust ?? 0) * 0.5) / 9)
  const drift = 0.008 * force / Math.max(1, speed)
  return out.set(seconds, x * drift, z * drift, 0.2 + 0.8 * force)
}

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

// Horizontal displacement from the root to the top of the instance axis.
export function stemLean(y: number, width: number, id: number, angle: number) {
  const spruce = id < species.birch.start
  const wind = spruce ? exposure(y) * width * 0.45 : 0
  const lean = width * (id === species.poplar.start ? 0.19 : spruce ? 0.08 : 0)
  return { x: wind + lean * Math.cos(angle), z: wind * 0.26 - lean * Math.sin(angle) }
}

// Shear the vertical axis in world space, equally on the turning card and
// its fixed mesh. Keep the root, vertical height and atlas yaw independent.
export function stemMatrix(
  matrix: Matrix4, x: number, y: number, z: number, h: number, width: number,
  id: number, angle: number, close: boolean,
) {
  const lean = stemLean(y, width, id, angle)
  const a = close ? width * Math.cos(angle) : width, b = close ? width * Math.sin(angle) : 0
  return matrix.set(
    a, lean.x, b, x,
    0, h, 0, y,
    -b, lean.z, a, z,
    0, 0, 0, 1,
  )
}
