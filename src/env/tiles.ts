import * as T from 'three'
import { grove } from './canopy'
import { treeline } from './treeline'
import { altitude, apron, bank, ice, strips } from '../land'

// A fixed sample lattice keeps the edges coincident at every other vertex.
// The duplicated outer ring hangs below the next LOD to hide the T-junctions.
const cells = 16,
  row = cells + 1,
  count = row * row + cells * 4
const rim: number[] = []
for (let i = 0; i < cells; i++) rim.push(i)
for (let i = 0; i < cells; i++) rim.push(i * row + cells)
for (let i = 0; i < cells; i++) rim.push(row * row - 1 - i)
for (let i = 0; i < cells; i++) rim.push((cells - i) * row)
const indices = new Uint16Array((cells * cells + rim.length) * 6)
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
  const trees = new Float32Array(3 * count)
  const pad = row + 2,
    heights = new Float32Array(pad * pad)
  for (let j = 0; j < pad; j++)
    for (let i = 0; i < pad; i++)
      heights[j * pad + i] = altitude(x + (i - 1) * spacing, z + (j - 1) * spacing)

  // At most one airfield within a detailed tile. Interpolate signed local
  // coordinates so the fragment shader doesn't loop over the entire gazetteer.
  const s =
    size <= 1024 &&
    strips.find(
      (s) =>
        Math.abs(x + size / 2 - s.x) < size / 2 + 150 &&
        Math.abs(z + size / 2 - s.z) < size / 2 + 390,
    )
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
        const c = grove(u, v, y, biome[4 * index], Math.max(Math.abs(n.x), Math.abs(n.z)) / n.y)
        biome[4 * index + 2] = c.density
        trees[index * 3] = c.birch
        trees[index * 3 + 1] = c.burn
      }
      // Signed concavity in rise/run units. The one-sample halo also
      // supplies the neighbours for vertices shared by adjacent patches.
      trees[index * 3 + 2] =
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
      [trees, 3],
    ] as const)
      a.copyWithin(width * k, width * index, width * (index + 1))
    position[k * 3 + 1] -= spacing * 2.5
  })
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(position, 3))
  g.setAttribute('normal', new T.BufferAttribute(normal, 3))
  g.setAttribute('biome', new T.BufferAttribute(biome, 4))
  g.setAttribute('grove', new T.BufferAttribute(trees, 3))
  g.setAttribute('airfield', new T.BufferAttribute(field, 4))
  g.setIndex(new T.BufferAttribute(indices, 1))
  return g
}

type Tile = {
  x: number
  z: number
  size: number
  mesh?: T.Mesh
  points?: T.Points
  children?: Tile[]
}
const root = 4096,
  horizon = 15100
export function stream(
  scene: T.Scene,
  material: T.Material,
  atlas: T.Texture,
  attachWater: (tile: T.Mesh) => void,
) {
  const silhouettes = treeline(atlas)
  const roots = new Map<number, Tile>()
  const last = new T.Vector3(Infinity, 0, 0)
  function build(t: Tile) {
    t.mesh = new T.Mesh(patch(t.x, t.z, t.size), material)
    t.mesh.receiveShadow = true
    t.mesh.renderOrder = 1
    if (t.size === 1024) {
      t.points = silhouettes(t.x, t.z)
      if (t.points) scene.add(t.points)
    }
    // Three reuses a single childadded event. A nested add during that
    // dispatch would clear event.child before weather can bind the tile.
    attachWater(t.mesh)
    scene.add(t.mesh)
  }
  function release(t: Tile) {
    t.children?.forEach(release)
    if (t.points) {
      scene.remove(t.points)
      t.points.geometry.dispose()
    }
    if (t.mesh) {
      scene.remove(t.mesh)
      t.mesh.geometry.dispose()
    }
  }
  function distance(t: Tile, p: T.Vector3) {
    const dx = Math.max(0, t.x - p.x, p.x - t.x - t.size)
    const dz = Math.max(0, t.z - p.z, p.z - t.z - t.size)
    return Math.sqrt(dx * dx + dz * dz)
  }
  // Keep parents resident until all four replacements are ready. A turn or
  // a cancelled split never exposes a hole. Hysteresis avoids rebuilding on
  // every frame when orbiting close to a boundary.
  let pending = false
  return (p: T.Vector3) => {
    if (!pending && last.distanceToSquared(p) < 36) return
    const initial = !Number.isFinite(last.x)
    last.copy(p)
    const budget = performance.now() + 1.6
    const height = Math.max(0, p.y - altitude(p.x, p.z))
    pending = false
    const queue: Tile[] = []
    function visit(t: Tile) {
      const d = distance(t, p)
      if (t.size <= 32 || Math.max(d, height * 0.5) > t.size * (t.children ? 1.48 : 1.28)) {
        t.children?.forEach(release)
        t.children = undefined
        t.mesh!.visible = true
        return
      }
      const size = t.size / 2
      t.children ??= [0, 1, 2, 3].map((i) => ({
        x: t.x + (i % 2) * size,
        z: t.z + (i >> 1) * size,
        size,
      }))
      const ready = t.children.every((c) => c.mesh)
      t.mesh!.visible = !ready
      if (ready) t.children.forEach(visit)
      else queue.push(t)
    }
    for (const [id, t] of roots)
      if (distance(t, p) > horizon + 500) {
        release(t)
        roots.delete(id)
      }
    const a = Math.floor(p.x / root),
      b = Math.floor(p.z / root)
    for (let i = a - 4; i <= a + 4; i++)
      for (let j = b - 4; j <= b + 4; j++) {
        const id = i * 128 + j
        const t = { x: i * root, z: j * root, size: root }
        if (roots.has(id) || distance(t, p) > horizon) continue
        if (!initial && performance.now() > budget) {
          pending = true
          continue
        }
        roots.set(id, t)
        build(t)
      }
    roots.forEach(visit)
    while (queue.length) {
      queue.sort((a, b) => distance(b, p) - distance(a, p))
      const t = queue.pop()!
      for (const child of t.children!) {
        if (child.mesh) continue
        // The title screen renders once. Finish its foreground immediately.
        if ((!initial || distance(t, p) > 160) && performance.now() > budget) {
          pending = true
          return
        }
        build(child)
        child.mesh!.visible = false
      }
      visit(t)
    }
  }
}
