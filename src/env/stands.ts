import * as T from 'three'
import { scatter } from './scatter'
import { altitude, bank, random } from '../land'
import type { Obstacle, Obstacles } from '../world'
import { species } from './boughs'
import { grove } from './canopy'

// The authored flyway keeps its dense old-growth stands and baked shadow
// atlas. Outside it, share the same renderers with a rolling set of plots.
export const flyway = { left: -198, right: 330, top: -546, bottom: 240 }
export const crownRange = 1430
const size = 192
type Stem = Obstacle & { id: number; tint: T.Color; width: number; angle: number }
type Plot = { trees: Stem[]; mesh?: T.InstancedMesh }
function plant(i: number, j: number) {
  const rng = random(Math.imul(i, 174337) ^ Math.imul(j, 751813) ^ 92)
  const trees: Stem[] = []
  scatter(i * size, j * size, (i + 1) * size, (j + 1) * size, 8, (x, z) => {
    if (x >= flyway.left && x < flyway.right && z >= flyway.top && z < flyway.bottom) return
    const y = altitude(x, z)
    if (y < 2.4 || y > 425) return
    const { density, high, birch: autumn, burn } = grove(x, z, y, bank(x, z), 0)
    if (rng() >= density) return
    const slope = Math.max(Math.abs(altitude(x + 6, z) - y), Math.abs(altitude(x, z + 6) - y)) / 6
    if (slope > 0.72) return
    const birch = rng() < autumn
    const kind =
      rng() < burn
        ? species.snag
        : birch
          ? species.birch
          : high + rng() < 0.72
            ? species.white
            : species.black
    const h = (birch ? 8 + rng() * 10 : 10 + rng() * 13) * (1 - high * 0.54)
    const width = h * kind.width,
      w = Math.min(width * 0.44, h * 0.15)
    const id = kind.start + Math.floor(rng() * kind.count)
    const tint = new T.Color(birch ? 0xffcb75 : 0xc8d7cc).multiplyScalar(0.78 + rng() * 0.68)
    trees.push({ x, y, z, h, w, d: w, width, id, tint, angle: rng() * 6.28 })
  })
  return trees
}

export function streamStands(
  scene: T.Scene,
  obstacles: Obstacles,
  cards: T.BufferGeometry,
  far: T.Material,
  near: T.InstancedMesh[],
) {
  const plots = new Map<number, Plot>()
  const matrix = new T.Matrix4(),
    color = new T.Color(),
    obj = new T.Object3D()
  const key = (i: number, j: number) => i * 1024 + j
  function load(i: number, j: number) {
    const trees = plant(i, j)
    const plot: Plot = { trees }
    plots.set(key(i, j), plot)
    if (!trees.length) return
    const mesh = new T.InstancedMesh(cards, far, trees.length)
    mesh.renderOrder = 2
    for (const [k, t] of trees.entries()) {
      mesh.setMatrixAt(k, matrix.makeScale(t.width, t.h, t.width).setPosition(t.x, t.y - 0.28, t.z))
      mesh.setColorAt(k, color.setRGB(t.id, t.tint.r, t.tint.g))
    }
    mesh.computeBoundingSphere()
    scene.add(mesh)
    plot.mesh = mesh
  }
  cards.addEventListener('dispose', () => {
    for (const plot of plots.values()) plot.mesh?.dispose()
    plots.clear()
  })
  // Rapier's static broad phase is built once. Narrow-phase queries need only
  // test the few solid stems that overlap a wing, cockpit or walking player.
  obstacles.nearby = (p, test) => {
    for (let i = Math.floor((p.x - 9) / size); i <= Math.floor((p.x + 9) / size); i++)
      for (let j = Math.floor((p.z - 9) / size); j <= Math.floor((p.z + 9) / size); j++) {
        const plot = plots.get(key(i, j))
        if (!plot) continue
        for (const tree of plot.trees) {
          if (
            Math.abs(p.x - tree.x) > 9 ||
            Math.abs(p.z - tree.z) > 9 ||
            p.y > tree.y + tree.h + 7 ||
            p.y < tree.y - 7
          )
            continue
          if (test(tree)) return true
        }
      }
    return false
  }
  const offsets: { a: number; b: number; d: number }[] = []
  for (let a = -9; a <= 9; a++)
    for (let b = -9; b <= 9; b++) if (a * a + b * b <= 81) offsets.push({ a, b, d: a * a + b * b })
  offsets.sort((a, b) => a.d - b.d)
  let last = Infinity,
    next = 0
  return {
    update(p: T.Vector3) {
      const i = Math.floor(p.x / size),
        j = Math.floor(p.z / size)
      if (key(i, j) !== last) {
        last = key(i, j)
        next = 0
        for (const [id, plot] of plots) {
          const dx = Math.round((id - last) / 1024),
            dz = id - last - dx * 1024
          if (dx * dx + dz * dz <= 100) continue
          plot.mesh?.removeFromParent()
          plot.mesh?.dispose()
          plots.delete(id)
        }
      }
      const end = performance.now() + 1.1
      while (next < offsets.length && (next < 9 || performance.now() < end)) {
        const { a, b } = offsets[next++]
        if (!plots.has(key(i + a, j + b))) load(i + a, j + b)
      }
      // Keep a buffer outside the shader fade. Returning across a plot edge
      // reuses the same matrices, and never draws a fully faded stand.
      for (const { mesh } of plots.values()) {
        if (!mesh?.boundingSphere) continue
        const { center, radius } = mesh.boundingSphere
        const limit = crownRange + radius + (mesh.visible ? 48 : 0)
        mesh.visible = center.distanceToSquared(p) <= limit * limit
      }
    },
    close(p: T.Vector3) {
      for (let i = Math.floor((p.x - 54) / size); i <= Math.floor((p.x + 54) / size); i++)
        for (let j = Math.floor((p.z - 54) / size); j <= Math.floor((p.z + 54) / size); j++) {
          const plot = plots.get(key(i, j))
          if (!plot) continue
          for (const t of plot.trees) {
            if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 + (t.y - p.y) ** 2 > 54 ** 2) continue
            obj.position.set(t.x, t.y - 0.28, t.z)
            obj.rotation.set(0, t.angle, 0)
            obj.scale.set(t.width, t.h, t.width)
            obj.updateMatrix()
            const mesh = near[t.id]
            mesh.setColorAt(mesh.count, t.tint)
            mesh.setMatrixAt(mesh.count++, obj.matrix)
          }
        }
    },
  }
}
