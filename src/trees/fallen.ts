// Broken trees as they are drawn: every prototype comes already cut in two at the rings its trunk is
// built from, so a break only picks a pair. The lower half stays rooted; the upper one goes over about
// the break, away from the blow, and lies where it lands.

import * as T from 'three'
import { stemMatrix } from '../env/flora/standForm'
import { species } from '../env/boughs'
import type { Obstacle } from '../world'
import { points } from '../sim/damage'
import { type BrokenList, type BrokenStem, type Stem } from './broken'
import { restAngle, strike, topple, type Toppling, woodOf } from './breakage'

/** The forest's near models by prototype, one unit tall, and the leaf and bark sheet they are drawn with. */
export type Prototypes = { readonly models: readonly T.BufferGeometry[]; readonly map: T.Texture }

/** Heights of the trunk's own rings (src/env/flora/treeForm.ts): no trunk face crosses one. */
export const CUTS = [0.045, 0.16, 0.29, 0.45] as const
export const nearestCut = (at: number) => CUTS.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a))

/** Both halves share the whole model's vertices; each has its own triangles, split by where their middles are. */
export function halves(model: T.BufferGeometry, cut: number): [T.BufferGeometry, T.BufferGeometry] {
  const y = model.getAttribute('position'), index = model.index!
  const below: number[] = [], above: number[] = []
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
    ;((y.getY(t[0]) + y.getY(t[1]) + y.getY(t[2])) / 3 < cut ? below : above).push(...t)
  }
  return [below, above].map((list) => {
    const g = new T.BufferGeometry()
    for (const name of ['position', 'normal', 'uv', 'color']) if (model.hasAttribute(name)) g.setAttribute(name, model.getAttribute(name))
    g.setIndex(list)
    return g
  }) as [T.BufferGeometry, T.BufferGeometry]
}

/** Torn wood at a break: a ring of splinters of uneven length, one unit across, pointing up. */
function splinters() {
  const position: number[] = []
  const n = 9
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2
    const tall = 0.5 + 1.5 * Math.abs(Math.sin(i * 2.4 + 1)), m = (a + b) / 2
    const p = (t: number, r: number, y: number) => [r * Math.cos(t), y, r * Math.sin(t)]
    position.push(...p(b, 0.5, 0), ...p(a, 0.5, 0), ...p(m, 0.34, tall), ...p(a, 0.5, 0), 0, 0.12, 0, ...p(m, 0.34, tall), 0, 0.12, 0, ...p(b, 0.5, 0), ...p(m, 0.34, tall))
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.computeVertexNormals()
  return g
}

type Drawn = { stem: BrokenStem; group: T.Group; top: T.Group; rest: number; fall?: Toppling }
const reach = 400, most = 24

export function fallenTrees(scene: T.Scene, broken: BrokenList, ground: (x: number, z: number) => number, look?: Prototypes) {
  const root = new T.Group()
  root.name = 'broken trees'
  scene.add(root)
  const drawn = new Map<BrokenStem, Drawn>()
  const falling = new Map<BrokenStem, Toppling>()
  const pairs = new Map<string, [T.BufferGeometry, T.BufferGeometry]>()
  const wood = new T.MeshLambertMaterial({ map: look?.map, vertexColors: true, alphaTest: 0.21, side: T.DoubleSide, userData: { snowCap: 'true' } })
  const torn = new T.MeshLambertMaterial({ color: 0xc9a46c, side: T.DoubleSide })
  const splinter = splinters()
  const axis = new T.Vector3()
  // Cut every model once while the world loads, not in the frame a tree breaks.
  look?.models.forEach((m, id) => CUTS.forEach((c) => pairs.set(id + ':' + c, halves(m, c))))

  function mesh(g: T.BufferGeometry, m: T.Material) {
    const o = new T.Mesh(g, m)
    o.castShadow = o.receiveShadow = true
    o.matrixAutoUpdate = false
    return o
  }
  function draw(s: BrokenStem): Drawn | undefined {
    const pair = pairs.get(s.id + ':' + s.at)
    if (!pair) return
    const { x, z, h, width, id, angle } = s
    const group = new T.Group(), top = new T.Group()
    const cut = s.at * h
    // Both halves are placed as the standing tree was, about the break.
    const matrix = stemMatrix(new T.Matrix4(), 0, 0, 0, h, width, id, angle, true)
    const [dx, , dz] = [matrix.elements[4] * s.at, 0, matrix.elements[6] * s.at]
    group.position.set(x + dx, s.y + cut, z + dz)
    const thick = 0.018 * (h - cut)
    for (const [i, part] of [group, top].entries()) {
      const half = mesh(pair[i], wood)
      half.matrix.copy(matrix).setPosition(-dx, -cut, -dz)
      const jag = mesh(splinter, torn)
      jag.matrix.makeScale(thick, i ? -thick : thick, thick)
      part.add(half, jag)
    }
    group.add(top)
    root.add(group)
    const d: Drawn = { stem: s, group, top, rest: restAngle(x + dx, s.y + cut, z + dz, s.heading, h - cut, ground), fall: falling.get(s) }
    lean(d, d.fall?.angle ?? d.rest)
    return d
  }
  const lean = (d: Drawn, angle: number) => d.top.quaternion.setFromAxisAngle(axis.set(Math.cos(d.stem.heading), 0, -Math.sin(d.stem.heading)), angle)

  /** Break a stem at the nearest ready-made cut and start its top falling along `heading`. */
  function fell(stem: Stem, at: number, heading: number, spin: number) {
    const { x, y, z, h, width, id, angle } = stem
    const s: BrokenStem = { x, y, z, h, width, id, angle, at: nearestCut(at / h), heading }
    if (broken.add(s)) falling.set(s, { angle: 0, spin: Math.max(spin, 0.05), left: 0 })
  }

  return {
    /**
     * The airplane meets a tree: if the part that hit can snap it, the top goes over ahead of the blow
     * and the share of its speed the airplane keeps comes back. Otherwise nothing, and the tree stops it.
     */
    hit(met: { tree: Obstacle & Partial<Stem>; height: number } | undefined, what: 'cabin' | 'left' | 'right', plane: { mass: number; vx: number; vy: number; vz: number }) {
      // Without the forest's models there is nothing to show falling, so every tree stands.
      if (!met || !look) return
      const { tree, height } = met
      const strength = points[what === 'cabin' ? 'nose' : what === 'left' ? 'tipLeft' : 'tipRight'].strength
      const blow = strike(tree.h, height, woodOf(tree.id), plane.mass, Math.hypot(plane.vx, plane.vy, plane.vz), strength)
      if (!blow.breaks) return
      const { x, y, z, h, id = species.white.start, angle = 0, width = h * species.white.width } = tree
      fell({ x, y, z, h, id, angle, width }, blow.at, Math.atan2(plane.vx, plane.vz), blow.spin)
      return blow.kept
    },
    /** Move falling tops on and keep the nearest broken trees drawn. */
    update(dt: number, camera: T.Vector3) {
      if (!broken.size && !drawn.size) return
      for (const s of broken.all()) {
        const near = Math.hypot(s.x - camera.x, s.z - camera.z) < reach
        if (near && !drawn.has(s) && drawn.size < most) {
          const d = draw(s)
          if (d) drawn.set(s, d)
        } else if (!near) falling.delete(s)
      }
      for (const [s, d] of drawn) {
        if (!broken.has(s.x, s.z) || Math.hypot(s.x - camera.x, s.z - camera.z) > reach * 1.1) {
          d.group.removeFromParent()
          drawn.delete(s)
          falling.delete(s)
        } else if (d.fall) {
          const down = topple(d.fall, s.h * (1 - s.at), d.rest, dt)
          lean(d, d.fall.angle)
          if (down) {
            d.fall = undefined
            falling.delete(s)
          }
        }
      }
    },
    dispose() {
      root.removeFromParent()
      for (const pair of pairs.values()) for (const g of pair) g.dispose()
      for (const o of [splinter, wood, torn]) o.dispose()
    },
  }
}
