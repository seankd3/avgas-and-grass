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
  const allMeshes = [...plants, logs, alder, willow]
  const [iGrass, iSedge, iDwarf, iBerry, iFireweed, iMoss, iLichen, iReindeer, iSingles, iLogs, iAlder, iWillow] =
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  const obj = new T.Object3D()
  type PackedPlot = { count: number; meshIdx: Uint8Array; matrices: Float32Array }
  function grid(inner: boolean) {
    const radius = inner ? 2 : 5
    const count = inner ? density.inner : density.outer
    const scratchIdx = new Uint8Array(count)
    const scratchMat = new Float32Array(count * 16)
    const cache = plotCache<PackedPlot>(radius, (u, v) => {
      let n = 0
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
        let meshIdx: number
        if (!inner && i === 0 && (habitat?.canopy ?? canopy(x, z)) > 0.43 && angle < 2.7) {
          meshIdx = iLogs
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
          meshIdx = (habitat ? roll < habitat.willow : shore < 32) ? iWillow : iAlder
          const h = 0.76 + 1.46 * scale
          obj.position.set(x, y - 0.075, z)
          obj.scale.set(h * 1.52, h, h * 1.52)
        } else {
          const cushion = inner && roll < 0.15
          const blades = inner && roll > 0.57
          const bush = !inner && roll < 0.24
          const flower = bush && (habitat && habitat.burnAge < 15 || heath > 0.64 && roll < 0.085)
          if (habitat && bush) meshIdx = flower ? iFireweed : patch < habitat.dwarfBirch ? iDwarf : iBerry
          else if (blades) meshIdx = iSingles
          else if (cushion) meshIdx = moist ? iMoss : heath > 0.49 ? iReindeer : iLichen
          else if (bush) meshIdx = flower ? iFireweed : patch > 0.53 ? iDwarf : iBerry
          // Only mature tussocks set seed. The same heath field groups
          // them into drifts, more frequent along the wet margins.
          else meshIdx = !inner && heath > (moist ? 0.45 : 0.65) && roll < 0.64 ? iSedge : iGrass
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
        scratchIdx[n] = meshIdx
        scratchMat.set(obj.matrix.elements, n * 16)
        n++
      }
      return {
        count: n,
        meshIdx: scratchIdx.slice(0, n),
        matrices: scratchMat.slice(0, n * 16),
      }
    })
    const limit = (inner ? coverReach.inner : coverReach.outer) + 1
    const limit2 = limit * limit
    return (camera: T.Vector3) => {
      // Skip 8 m plot generation entirely when flying well above ground cover.
      if (camera.y > 575 + limit) return
      const groundHi = Math.max(
        surface(camera.x, camera.z),
        surface(camera.x + limit, camera.z),
        surface(camera.x - limit, camera.z),
        surface(camera.x, camera.z + limit),
        surface(camera.x, camera.z - limit),
      )
      if (camera.y - groundHi > limit + 25) return
      const cx = camera.x,
        cy = camera.y,
        cz = camera.z
      cache(Math.floor(cx / 8), Math.floor(cz / 8), (plot) => {
        const { count: n, meshIdx, matrices } = plot
        for (let k = 0; k < n; k++) {
          const base = k * 16
          const dx = matrices[base + 12] - cx,
            dy = matrices[base + 13] - cy,
            dz = matrices[base + 14] - cz
          if (dx * dx + dy * dy + dz * dz <= limit2) {
            const mesh = allMeshes[meshIdx[k]]
            const dst = mesh.count++ * 16
            ;(mesh.instanceMatrix.array as Float32Array).set(matrices.subarray(base, base + 16), dst)
          }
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
