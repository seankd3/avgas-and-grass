import * as T from 'three'
import { ecology, hardwoods } from './ecology'
import { altitude, apron, bank, ice, strips } from '../land'

// Maximum vertex displacement from the distant forest canopy, in metres.
export const canopyLift = 11

// A fixed sample lattice keeps the edges coincident at every other vertex.
// The duplicated outer ring hangs below the next LOD to hide the T-junctions.
export const cells = 16,
  row = cells + 1,
  count = row * row + cells * 4
const rim: number[] = []
for (let i = 0; i < cells; i++) rim.push(i)
for (let i = 0; i < cells; i++) rim.push(i * row + cells)
for (let i = 0; i < cells; i++) rim.push(row * row - 1 - i)
for (let i = 0; i < cells; i++) rim.push((cells - i) * row)
export const patchIndices = new Uint16Array((cells * cells + rim.length) * 6)
const indices = patchIndices
for (let j = 0; j < cells; j++)
  for (let i = 0; i < cells; i++) {
    const a = j * row + i
    indices.set([a, a + row, a + row + 1, a, a + row + 1, a + 1], (j * cells + i) * 6)
  }
rim.forEach((a, i) => {
  const j = (i + 1) % rim.length,
    b = rim[j],
    start = row * row
  indices.set([a, b, start + j, a, start + j, start + i], (cells * cells + i) * 6)
})

export function patch(x: number, z: number, size: number) {
  const spacing = size / cells
  const position = new Float32Array(3 * count),
    normal = new Float32Array(3 * count)
  const biome = new Float32Array(4 * count),
    field = new Float32Array(4 * count)
  const trees = new Float32Array(4 * count)
  const pad = row + 2,
    heights = new Float32Array(pad * pad)
  for (let j = 0; j < pad; j++)
    for (let i = 0; i < pad; i++)
      heights[j * pad + i] = altitude(x + (i - 1) * spacing, z + (j - 1) * spacing)

  // At most one airfield within a detailed tile. Interpolate signed local
  // coordinates so the fragment shader doesn't loop over the entire gazetteer.
  const s =
    size <= 1024 &&
    strips.find((s) => {
      if (s.staked) return false
      const halfX = Math.abs(s.cos) * (s.width / 2) + Math.abs(s.sin) * (s.length / 2) + 80
      const halfZ = Math.abs(s.sin) * (s.width / 2) + Math.abs(s.cos) * (s.length / 2) + 80
      return Math.abs(x + size / 2 - s.x) < size / 2 + halfX && Math.abs(z + size / 2 - s.z) < size / 2 + halfZ
    })
  const surface = s && { gravel: 1, grass: 2, sand: 3, ice: 4, rock: 5 }[s.surface]
  const n = new T.Vector3()
  for (let j = 0; j < row; j++)
    for (let i = 0; i < row; i++) {
      const index = j * row + i,
        k = (j + 1) * pad + i + 1
      const u = x + i * spacing,
        v = z + j * spacing,
        y = heights[k]
      position[3 * index] = u
      position[3 * index + 1] = y
      position[3 * index + 2] = v
      n.set(heights[k - 1] - heights[k + 1], 2 * spacing, heights[k - pad] - heights[k + pad])
        .normalize()
        .toArray(normal, index * 3)
      biome[4 * index] = bank(u, v)
      biome[4 * index + 1] = Math.min(100, apron(u, v))
      if (y > 2.4 && y < 425) {
        const c = ecology(
          u,
          v,
          y,
          biome[4 * index],
          Math.max(Math.abs(n.x), Math.abs(n.z)) / n.y,
          n.z,
        )
        biome[4 * index + 2] = c.canopy
        // Signed mix in the existing grove channel. Negative is low river brush.
        const brush = c.willow + c.alder
        trees[index * 4] = hardwoods(c) * (1 - brush) - brush
        trees[index * 4 + 1] = c.burn
      }
      // Signed concavity in rise/run units. The one-sample halo also
      // supplies the neighbours for vertices shared by adjacent patches.
      trees[index * 4 + 2] =
        (heights[k - 1] + heights[k + 1] + heights[k - pad] + heights[k + pad] - 4 * y) / spacing
      biome[4 * index + 3] = ice(u, v)
      if (s && surface) {
        field[4 * index] = (u - s.x) * s.cos + (v - s.z) * s.sin
        field[4 * index + 1] = (v - s.z) * s.cos - (u - s.x) * s.sin
        field[4 * index + 2] = s.width / 2
        field[4 * index + 3] = s.length / 2 + 1000 * surface
      }
    }
  rim.forEach((index, i) => {
    const k = row * row + i
    for (const [a, width] of [
      [position, 3],
      [normal, 3],
      [biome, 4],
      [field, 4],
      [trees, 4],
    ] as const)
      a.copyWithin(width * k, width * index, width * (index + 1))
    position[k * 3 + 1] -= spacing * 2.5
  })
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(position, 3))
  g.setAttribute('normal', new T.BufferAttribute(normal, 3))
  g.setAttribute('biome', new T.BufferAttribute(biome, 4))
  g.setAttribute('grove', new T.BufferAttribute(trees, 4))
  g.setAttribute('airfield', new T.BufferAttribute(field, 4))
  g.setIndex(new T.BufferAttribute(indices, 1))
  return g
}
