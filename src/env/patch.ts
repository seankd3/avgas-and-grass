import * as T from 'three'
import { ecology, hardwoods, lastSoil, lastTree } from './ecology'
import { cliffFace, cliffTile, nearCliff } from './alpine/cliff'
import { altitude, approach, apron, bank, ice, smooth, stripsBy, type Strip } from '../land'
import { ecology as simulated } from '../worldsim'
import { bluejoint } from './flora/groundGroups'
import { height, lieAt, lieOf, pitch, type Lie } from '../sim/lie'

// A fixed sample lattice keeps the edges coincident at every other vertex.
// The duplicated outer ring hangs below the next LOD to hide the T-junctions.
export const cells = 16,
  row = cells + 1,
  count = row * row + cells * 4
const rim: number[] = []
/** The grid node each skirt vertex hangs from. */
export const edgeNodes: readonly number[] = rim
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

/** Which plants stand at a point and how near it lies to water, a yard and ice, for the ground's material. */
export function dress(u: number, v: number, y: number, nx: number, ny: number, nz: number, biome: Float32Array, trees: Float32Array, at: number) {
  biome[at] = bank(u, v)
  biome[at + 1] = Math.min(100, apron(u, v))
  if (y > 2.4 && y < lastTree) {
    const c = ecology(u, v, y, biome[at], Math.max(Math.abs(nx), Math.abs(nz)) / ny, nz)
    // Young trees at the edge of a clearing shade the floor less than old ones, so it darkens step by step.
    biome[at + 2] = c.canopy * c.grown
    // Signed mix in the existing grove channel. Negative is low river brush.
    const brush = c.willow + c.alder
    trees[at] = hardwoods(c) * (1 - brush) - brush
    trees[at + 1] = c.burn
    trees[at + 3] = (c.clearing ?? 0) + c.canopy * (1 - c.grown)
  }
  biome[at + 3] = ice(u, v)
}
const kinds = { gravel: 1, grass: 2, sand: 3, ice: 4, rock: 5 }
/** Where a point lies on an airfield, for the ground's material. */
export function pave(u: number, v: number, s: Strip, field: Float32Array, at: number) {
  field[at] = (u - s.x) * s.cos + (v - s.z) * s.sin
  field[at + 1] = (v - s.z) * s.cos - (u - s.x) * s.sin
  field[at + 2] = s.width / 2
  field[at + 3] = s.length / 2 + 1000 * kinds[s.surface]
}

// The eight points about one, going round: this one across, and the one two on along.
const around = [1, 1, 0, -1, -1, -1, 0, 1]

export function patch(x: number, z: number, size: number) {
  const spacing = size / cells
  const position = new Float32Array(3 * count),
    normal = new Float32Array(3 * count)
  const biome = new Float32Array(4 * count),
    field = new Float32Array(4 * count)
  const trees = new Float32Array(4 * count)
  // How the land here sorts snow and water, a quarter of it in a short. The last is 1 where the mesh is fine enough
  // to follow a rut. Anywhere coarser it is under a half, and tells how thick bluejoint stands.
  const lies = new Int16Array(4 * count), lie: Lie = [0, 0, 0]
  const pad = row + 2,
    heights = new Float32Array(pad * pad)
  for (let j = 0; j < pad; j++)
    for (let i = 0; i < pad; i++)
      // At the pitch of the lie the two want the same points, so they are worked out once.
      heights[j * pad + i] = spacing === pitch ? height(x / pitch + i - 1, z / pitch + j - 1)
        : altitude(x + (i - 1) * spacing, z + (j - 1) * spacing)

  // Steep rock stands out from the height field. Keep the halo, so shared
  // edges get the same normal from both sides.
  let faces: Float32Array | undefined
  if (size <= cliffTile && nearCliff(x, z, size))
    for (let j = 0; j < pad; j++)
      for (let i = 0; i < pad; i++) {
        const k = j * pad + i
        const u = x + (i - 1) * spacing, v = z + (j - 1) * spacing
        const face = cliffFace(u, heights[k], v)
        if (!face) continue
        faces ??= new Float32Array(pad * pad * 3)
        faces[3 * k] = face.x - u
        faces[3 * k + 1] = face.y - heights[k]
        faces[3 * k + 2] = face.z - v
      }

  // At most one airfield within a detailed tile. Interpolate signed local
  // coordinates so the fragment shader doesn't loop over the entire gazetteer.
  const s =
    // Seen from the air a field is a scar long before its tile is fine. Its own coordinates run
    // straight across any tile, so a coarse one draws it as true. stripsBy() reaches 4 km.
    size <= 4096 &&
    stripsBy(x + size / 2, z + size / 2).find((s) => {
      if (s.staked) return false
      const halfX = Math.abs(s.cos) * (s.width / 2) + Math.abs(s.sin) * (s.length / 2) + 80
      const halfZ = Math.abs(s.sin) * (s.width / 2) + Math.abs(s.cos) * (s.length / 2) + 80
      return Math.abs(x + size / 2 - s.x) < size / 2 + halfX && Math.abs(z + size / 2 - s.z) < size / 2 + halfZ
    })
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
      // Classify the ground from the plain slope. Only the drawn face moves.
      const { x: nx, y: ny, z: nz } = n
      if (faces) {
        position[3 * index] += faces[3 * k]
        position[3 * index + 1] += faces[3 * k + 1]
        position[3 * index + 2] += faces[3 * k + 2]
        const e = 3 * (k + 1), w = 3 * (k - 1), s = 3 * (k + pad), t = 3 * (k - pad)
        const ax = 2 * spacing + faces[e] - faces[w]
        const ay = heights[k + 1] - heights[k - 1] + faces[e + 1] - faces[w + 1]
        const az = faces[e + 2] - faces[w + 2]
        const bx = faces[s] - faces[t]
        const by = heights[k + pad] - heights[k - pad] + faces[s + 1] - faces[t + 1]
        const bz = 2 * spacing + faces[s + 2] - faces[t + 2]
        n.set(by * az - bz * ay, bz * ax - bx * az, bx * ay - by * ax).normalize()
      }
      n.toArray(normal, index * 3)
      dress(u, v, y, nx, ny, nz, biome, trees, 4 * index)
      // Nothing burns on a wall. Under zero the burn tells how sheer the steepest side of this point is, for snow
      // to keep back from. By its own slope a point on a narrow ledge is level, and white would run up the wall in spikes.
      if (!trees[4 * index + 1]) {
        let sheer = 0
        for (let turn = 0; turn < 8; turn++) {
          const di = around[turn], dj = around[(turn + 2) % 8], to = k + di + dj * pad
          let dx = di * spacing, dy = heights[to] - y, dz = dj * spacing
          if (faces) {
            dx += faces[3 * to] - faces[3 * k]
            dy += faces[3 * to + 1] - faces[3 * k + 1]
            dz += faces[3 * to + 2] - faces[3 * k + 2]
          }
          sheer = Math.max(sheer, Math.abs(dy) / Math.max(0.01, Math.hypot(dx, dz)))
        }
        trees[4 * index + 1] = 0 - smooth(1.4, 2.2, sheer)
      }
      // Signed concavity in rise/run units. The one-sample halo also
      // supplies the neighbours for vertices shared by adjacent patches.
      trees[index * 4 + 2] =
        (heights[k - 1] + heights[k + 1] + heights[k - pad] + heights[k + pad] - 4 * y) / spacing
      // From 16 m up, the tile's own slopes are the very ones that lieAt would look for.
      if (y > 0) {
        const here = spacing >= 16 ? lieOf(u, v, -nx / ny, -nz / ny, trees[index * 4 + 2]) : lieAt(u, v, lie)
        for (let c = 0; c < 3; c++) lies[4 * index + c] = Math.round(32767 * Math.max(-1, Math.min(1, here[c] / 4)))
      }
      lies[4 * index + 3] = spacing < 0.13 ? 32767 : y > 2.4 && y < lastSoil ? Math.round(14745 * bluejoint(simulated(u, v), approach(u, v)) * smooth(3, 14, apron(u, v))) : 0
      if (s) pave(u, v, s, field, 4 * index)
    }
  rim.forEach((index, i) => {
    const k = row * row + i
    for (const [a, width] of [
      [position, 3],
      [normal, 3],
      [biome, 4],
      [field, 4],
      [trees, 4],
      [lies, 4],
    ] as const)
      a.copyWithin(width * k, width * index, width * (index + 1))
    position[k * 3 + 1] -= spacing * 2.5
  })
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(position, 3))
  g.setAttribute('normal', new T.BufferAttribute(normal, 3))
  g.setAttribute('biome', new T.BufferAttribute(biome, 4))
  g.setAttribute('grove', new T.BufferAttribute(trees, 4))
  g.setAttribute('lie', new T.BufferAttribute(lies, 4, true))
  g.setAttribute('airfield', new T.BufferAttribute(field, 4))
  g.setIndex(new T.BufferAttribute(indices, 1))
  return g
}
