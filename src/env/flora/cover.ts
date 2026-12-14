import * as T from 'three'
import { apron, bank, barren, ecology, noise, random, stripDistance, strips } from '../../land'
import { plotCache } from '../../render/plots'
import { canopy } from '../canopy'

// The instance buffers are refreshed after one metre of camera travel.
// Beyond that margin the vertex shader has already collapsed the plant.
export const coverReach = { inner: 14, outer: 32 }
const density = { outer: 43, inner: 134 }
export const capacity = 11 * 11 * density.outer + 5 * 5 * density.inner
type Surface = (x: number, z: number) => number

// Two stable world-space grids. The short grass and lichen infill is only
// generated inside the walking ring, and never has to move with the pilot.
export function groundPlots(
  surface: Surface,
  plants: T.InstancedMesh[],
  logs: T.InstancedMesh,
  alder: T.InstancedMesh,
  willow: T.InstancedMesh,
) {
  const [grass, sedge, dwarf, berry, fireweed, moss, lichen, reindeer, singles] = plants
  const obj = new T.Object3D()
  function grid(inner: boolean) {
    const radius = inner ? 2 : 5
    const count = inner ? density.inner : density.outer
    const cache = plotCache(radius, (u, v) => {
      const items: { mesh: T.InstancedMesh; matrix: T.Matrix4 }[] = []
      const rng = random(Math.imul(u, 23849) ^ Math.imul(v, 513943) ^ (inner ? 7483 : 0))
      const pads = strips.filter((s) => stripDistance(s, u * 8 + 4, v * 8 + 4) < 62)
      for (let i = 0; i < count; i++) {
        const x = (u + rng()) * 8,
          z = (v + rng()) * 8
        const roll = rng(),
          scale = rng(),
          angle = rng() * Math.PI * 2
        if (
          apron(x, z) < 3 ||
          barren(x, z) ||
          pads.some((s) => stripDistance(s, x, z) < (s.surface === 'sand' ? 55 : 5))
        )
          continue
        const shore = bank(x, z)
        if (shore < 4) continue
        const patch = noise(x / 4, z / 4)
        if (patch < (inner ? 0.1 : 0.17)) continue
        const y = surface(x, z)
        if (y < 0.6 || y > 575) continue
        const habitat = ecology(x, z)
        if (habitat && scale < habitat.scree) continue
        obj.rotation.set(0, angle, 0)
        const moist = habitat ? habitat.wetness + habitat.tussock > 0.5 :
          shore < 53 || noise(x / 17 + 7, z / 18) > 0.68
        const heath = noise(x / 8 - 13, z / 6)
        let mesh: T.InstancedMesh
        if (!inner && i === 0 && (habitat?.canopy ?? canopy(x, z)) > 0.43 && angle < 2.7) {
          mesh = logs
          const length = 2.85 + scale ** 1.55 * 4.35
          const dx = Math.cos(angle) * length * 0.5,
            dz = -Math.sin(angle) * length * 0.5
          const left = surface(x - dx, z - dz),
            right = surface(x + dx, z + dz)
          obj.position.set(x, (left + right) * 0.5 + 0.015 * length, z)
          obj.rotation.z = Math.atan2(right - left, length)
          obj.scale.setScalar(length)
        } else if (!inner && i < 6 && (habitat
          ? roll < habitat.alder + habitat.willow
          : shore < 88 && y < 145 && heath + roll * 0.27 > 0.63)) {
          // Flexible, multi-stem river brush never enters the solid tree list.
          mesh = (habitat ? roll < habitat.willow : shore < 32) ? willow : alder
          const h = 0.76 + 1.46 * scale
          obj.position.set(x, y - 0.075, z)
          obj.scale.set(h * 1.52, h, h * 1.52)
        } else {
          const cushion = inner && roll < 0.15
          const blades = inner && roll > 0.57
          const bush = !inner && roll < 0.24
          const flower = bush && (habitat && habitat.burnAge < 15 || heath > 0.64 && roll < 0.085)
          if (habitat && bush) mesh = flower ? fireweed : patch < habitat.dwarfBirch ? dwarf : berry
          else if (blades) mesh = singles
          else if (cushion) mesh = moist ? moss : heath > 0.49 ? reindeer : lichen
          else if (bush) mesh = flower ? fireweed : patch > 0.53 ? dwarf : berry
          // Only mature tussocks set seed. The same heath field groups
          // them into drifts, more frequent along the wet margins.
          else mesh = !inner && heath > (moist ? 0.45 : 0.65) && roll < 0.64 ? sedge : grass
          const h = cushion
            ? 0.074 + scale * 0.14
            : flower
              ? 0.58 + scale * 0.66
              : inner
                ? 0.14 + scale * 0.23
                : (0.32 + scale * 0.42) * (0.7 + 0.58 * patch)
          const width = blades
            ? 0.8 + scale * 0.59
            : cushion
              ? 0.19 + scale * 0.31
              : h * (bush ? 1.12 : inner ? 2.3 : 1.7)
          obj.position.set(x, y - (cushion ? 0.02 : 0.045), z)
          obj.scale.set(width, h, width)
        }
        obj.updateMatrix()
        items.push({ mesh, matrix: obj.matrix.clone() })
      }
      return items
    })
    const limit = (inner ? coverReach.inner : coverReach.outer) + 1
    return (camera: T.Vector3) => {
      cache(Math.floor(camera.x / 8), Math.floor(camera.z / 8), (items) => {
        for (const { mesh, matrix } of items) {
          const m = matrix.elements
          if (
            (m[12] - camera.x) ** 2 + (m[13] - camera.y) ** 2 + (m[14] - camera.z) ** 2 <=
            limit ** 2
          )
            mesh.setMatrixAt(mesh.count++, matrix)
        }
      })
    }
  }
  const fine = grid(true),
    coarse = grid(false)
  return (camera: T.Vector3) => {
    if (camera.y >= 615) return
    const agl = camera.y - surface(camera.x, camera.z)
    if (agl < 56) coarse(camera)
    if (agl < 26) fine(camera)
  }
}
