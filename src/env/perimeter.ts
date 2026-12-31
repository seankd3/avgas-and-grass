import { detail, noise, smooth } from '../land'
import { farCanopy } from '../worldsim'
import { cells, patch, row } from './patch'

// Only tiles wholly beyond the detailed land can drop the near LOD.
export function exteriorTile(x: number, z: number, size: number) {
  return detail(x + size / 2, z + size / 2) <= -size / 2
}

export function terrainPatch(x: number, z: number, size: number) {
  const tile = patch(x, z, size)
  if (detail(x + size / 2, z + size / 2) >= size / 2) return tile

  // Use the material's existing canopy, hardwood and burn channels, also
  // on the skirts. The whole map says where forest grows.
  const { position, normal, biome, grove } = tile.attributes
  for (let k = 0; k < position.count; k++) {
    const u = position.getX(k), v = position.getZ(k)
    if (detail(u, v) >= 0) continue
    const y = position.getY(k) + (k < row * row ? 0 : size / cells * 2.5)
    const forest = farCanopy(u, v)
    if (y <= 2 || !forest) continue
    const aspect = normal.getZ(k)
    const woods = smooth(0.18, 0.67, noise(u / 410, v / 355) * 0.65 + noise(u / 132, v / 126) * 0.35)
    const growth = smooth(3, 26, biome.getX(k)) * smooth(0.66, 0.92, normal.getY(k)) * smooth(0.02, 0.6, forest)
    const burn = smooth(0.77, 0.92, noise(u / 790, v / 510))
    biome.setZ(k, growth * (0.12 + 0.73 * woods) * (1 - burn))
    grove.setX(k, smooth(0.54, 0.84, noise(u / 242, v / 189) + aspect * 0.18))
    grove.setY(k, growth * burn)
  }
  return tile
}
