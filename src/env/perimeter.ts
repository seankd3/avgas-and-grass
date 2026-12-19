import { noise, worldBounds } from '../land'
import { smooth } from '../math'
import { cells, patch, row } from './patch'

// Only fully exterior tiles can drop the near LOD. Mixed tiles keep their
// usual detail right up to the playable boundary.
export function exteriorTile(x: number, z: number, size: number) {
  return x >= worldBounds.maxX || z >= worldBounds.maxZ ||
    x + size <= worldBounds.minX || z + size <= worldBounds.minZ
}

export function terrainPatch(x: number, z: number, size: number) {
  const tile = patch(x, z, size)
  if (x >= worldBounds.minX && z >= worldBounds.minZ &&
      x + size <= worldBounds.maxX && z + size <= worldBounds.maxZ) return tile

  // Use the material's existing canopy, hardwood and burn channels, also
  // on the skirts. Slopes and treeline open up the higher ridge shoulders.
  const { position, normal, biome, grove } = tile.attributes
  for (let k = 0; k < position.count; k++) {
    const u = position.getX(k), v = position.getZ(k)
    if (Math.abs(u) <= worldBounds.maxX && Math.abs(v) <= worldBounds.maxZ) continue
    const y = position.getY(k) + (k < row * row ? 0 : size / cells * 2.5)
    if (y <= 2 || y > 425) continue
    const aspect = normal.getZ(k)
    const limit = 298 + 103 * noise(u / 540, v / 380) + 24 * aspect
    const woods = smooth(0.18, 0.67, noise(u / 410, v / 355) * 0.65 + noise(u / 132, v / 126) * 0.35)
    const growth = smooth(3, 26, biome.getX(k)) * smooth(0.76, 0.97, normal.getY(k)) *
      (1 - smooth(limit - 125, limit, y))
    const burn = smooth(0.77, 0.92, noise(u / 790, v / 510))
    biome.setZ(k, growth * (0.12 + 0.73 * woods) * (1 - burn))
    grove.setX(k, smooth(0.54, 0.84, noise(u / 242, v / 189) + aspect * 0.18))
    grove.setY(k, growth * burn)
  }
  return tile
}
