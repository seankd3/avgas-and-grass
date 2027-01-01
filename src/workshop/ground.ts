import R from '@dimforge/rapier3d-compat'
import { obstacleCollider } from '../sim/rapierCollider'
import { Vector3 } from 'three'
import type { Obstacle, Obstacles } from '../world'

export type Field = {
  x: number
  z: number
  obstacles: Obstacles
  sample: (x: number, z: number) => { bed: number; top: number }
}

// Keep Rapier close to the launch point even at distant lakes. All terrain,
// water and obstacle queries use the same world coordinates as the landscape.
export function ground(world: R.World, field: Field) {
  const sample = (x: number, z: number) => field.sample(x + field.x, z + field.z)
  let cx = Infinity,
    cz = Infinity
  const geometry: R.Collider[] = []
  function update(x: number, z: number) {
    if (Math.hypot(cx - x, cz - z) < 14) return
    cx = Math.round(x / 8) * 8
    cz = Math.round(z / 8) * 8
    for (const collider of geometry) world.removeCollider(collider, false)
    geometry.length = 0
    const n = 32,
      size = 64
    const heights = new Float32Array((n + 1) ** 2)
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++)
        heights[i * (n + 1) + j] = sample(cx - size / 2 + (i * size) / n, cz - size / 2 + (j * size) / n).bed
    geometry.push(
      world.createCollider(
        R.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size }).setTranslation(cx, 0, cz),
      ),
    )
    const added = new Set<string>()
    function obstacle(o: Obstacle) {
      const key = `${o.x},${o.y},${o.z},${o.w},${o.d},${o.h},${o.lean?.x ?? 0},${o.lean?.z ?? 0}`
      if (added.has(key)) return false
      const dx = o.x - field.x,
        dz = o.z - field.z
      if (Math.abs(dx - cx) > size / 2 + o.w / 2 || Math.abs(dz - cz) > size / 2 + o.d / 2) return false
      added.add(key)
      geometry.push(world.createCollider(obstacleCollider(o, true, field.x, field.z)))
      return false
    }
    for (const o of field.obstacles) obstacle(o)
    // The forest index serves nine metres either side of each query.
    for (const i of [-18, 0, 18])
      for (const j of [-18, 0, 18])
        field.obstacles.nearby?.(
          new Vector3(cx + i + field.x, sample(cx + i, cz + j).bed + 2, cz + j + field.z),
          obstacle,
        )
  }
  return { sample, update }
}
