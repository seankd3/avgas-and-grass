import * as T from 'three'
import { lastSoil } from '../ecology'
import { coverPlots, density, type CoverPlot } from './coverPlots'
import { nursery, sendFootprints } from './nursery'
import { landPlots } from './plots'

// The instance buffers are refreshed after one metre of camera travel.
// Beyond that margin the vertex shader has already collapsed the plant.
export const coverReach = { inner: 14, outer: 32 }
export const capacity = 11 * 11 * density.outer + 5 * 5 * density.inner

// Two grids that never move with the pilot. A plot stays the same however often it is laid out.
export function groundPlots(
  surface: (x: number, z: number) => number,
  plants: T.InstancedMesh[],
  logs: T.InstancedMesh,
  alder: T.InstancedMesh,
  willow: T.InstancedMesh,
) {
  const allMeshes = [...plants, logs, alder, willow]
  const prints = allMeshes.map(m => new Float32Array(m.geometry.getAttribute('position').array))
  const lay = coverPlots(surface, prints), last = new T.Vector3(NaN)
  sendFootprints(prints)
  const beds = nursery<CoverPlot>('cover', (i, j, layer) => lay(i, j, layer === 1), () => ({ count: 0, meshIdx: new Uint8Array(), matrices: new Float32Array() }), {
    pitch: () => 8, reach: layer => layer ? coverReach.inner : coverReach.outer,
    lost() {
      fine = grid(true)
      coarse = grid(false)
    },
    // The forest asks again only once the eye has moved. Whoever stands still sees them come up too.
    back() {
      if (Number.isNaN(last.x) || (beds.busy && ++waited < 12)) return
      waited = 0
      for (const mesh of allMeshes) mesh.count = 0
      gather(last)
      for (const mesh of allMeshes) {
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        mesh.instanceMatrix.clearUpdateRanges()
        mesh.instanceMatrix.addUpdateRange(0, 16 * mesh.count)
        mesh.instanceMatrix.needsUpdate = true
        // The forest leaves an empty mesh where it was, so bring its bounds along.
        mesh.boundingSphere ??= new T.Sphere()
        mesh.boundingSphere.center.copy(last)
        mesh.boundingSphere.radius = coverReach.outer + 12
      }
    },
  })
  const { material } = plants[0]
  if (!Array.isArray(material)) material.addEventListener('dispose', () => beds.close())
  let waited = 0
  function grid(inner: boolean) {
    // The worker needs a little time to lay out a plot before it can be seen.
    const cache = landPlots<CoverPlot>(8, inner ? 2 + +beds.remote : 5, (u, v) => beds.lay(u, v, +inner), Infinity, beds.stale)
    const limit = (inner ? coverReach.inner : coverReach.outer) + 1
    const limit2 = limit * limit
    return (camera: T.Vector3) => {
      // Nothing shows from higher up than the plants do from the side. Start a little before that on the way down.
      if (camera.y > lastSoil + limit + 8) return
      const groundHi = Math.max(
        surface(camera.x, camera.z),
        surface(camera.x + limit, camera.z),
        surface(camera.x - limit, camera.z),
        surface(camera.x, camera.z + limit),
        surface(camera.x, camera.z - limit),
      )
      if (camera.y - groundHi > limit + 8) return
      const cx = camera.x,
        cy = camera.y,
        cz = camera.z
      cache(Math.floor(cx / 8), Math.floor(cz / 8), ({ count: n, meshIdx, matrices }) => {
        for (let k = 0; k < n; k++) {
          const base = k * 16
          const dx = matrices[base + 12] - cx,
            dy = matrices[base + 13] - cy,
            dz = matrices[base + 14] - cz
          if (dx * dx + dy * dy + dz * dz <= limit2) {
            const mesh = allMeshes[meshIdx[k]]
            const array = mesh.instanceMatrix.array, dst = mesh.count++ * 16
            for (let c = 0; c < 16; c++) array[dst + c] = matrices[base + c]
          }
        }
      })
    }
  }
  let fine = grid(true), coarse = grid(false)
  function gather(camera: T.Vector3) {
    if (camera.y >= lastSoil + 60) return
    const agl = camera.y - surface(camera.x, camera.z)
    if (agl < 56) coarse(camera)
    if (agl < 26) fine(camera)
  }
  return (camera: T.Vector3) => {
    last.copy(camera)
    beds.fresh.clear()
    gather(camera)
    beds.send(camera)
  }
}
