import * as T from 'three'
import { random } from '../land'
import { brushAtlas, closeAtlas, shootAtlas, tile } from './flora/atlas'
import { limbs as branch, sample, taper, treeForm, type Point } from './flora/treeForm'

// Each row is a family of silhouettes. Width is crown diameter / height.
export const species = {
  white: { start: 0, count: 4, width: 0.32 },
  black: { start: 4, count: 4, width: 0.21 },
  birch: { start: 8, count: 2, width: 0.44 },
  aspen: { start: 10, count: 1, width: 0.36 },
  poplar: { start: 11, count: 1, width: 0.4 },
  alder: { start: 12, count: 1, width: 1.3 },
  willow: { start: 13, count: 1, width: 1.12 },
  snag: { start: 14, count: 2, width: 0.21 },
}
type Kind = keyof typeof species

const V = T.Vector3
// The rows of each tree cell that hold leaves, from the packer's layout.
const sprayBand: Record<number, [number, number]> = {
  [tile.white]: [0.14, 0.86], [tile.black]: [0.12, 0.88], [tile.birch]: [0.16, 0.8],
  [tile.aspen]: [0.38, 0.86], [tile.alder]: [0.18, 0.74], [tile.willow]: [0.15, 0.75],
}
const pick = (p: T.Vector3): [number, number] => [p.x, p.z]

// Spruce near enough to count its needles. The same boughs as the tree, set
// with shoots a hand long that stand every way. Lengths are in crown widths,
// for a tree of middling size. Each card keeps the point it grows from.
const shootLength = { white: 0.07, black: 0.115 }
// Black spruce has short boughs, so its shoots crowd together along them and
// stand out past the fan they grow from.
const shootStep = { white: 0.84, black: 0.4 }, shootReach = { white: 1, black: 1.25 }
class Shoots {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  uv: number[] = []
  flex: number[] = []
  sway: number[] = []
  joints: number[] = []
  indices: number[] = []
  bough = { from: new V(), phase: 0 }
  private rng: () => number

  constructor(private id: number, private ratio: number, private kind: 'white' | 'black', private size = shootLength[kind]) {
    this.rng = random(9043 + 67 * id)
  }

  // Everything here is laid out in crown widths along every axis.
  private point(p: T.Vector3, n: T.Vector3, shade: number[], u: number, v: number, flex: number, free: number, joint: T.Vector3) {
    const { from, phase } = this.bough
    this.positions.push(p.x, Math.min(1.012, p.y * this.ratio), p.z)
    this.normals.push(n.x, n.y, n.z)
    this.colors.push(shade[0], shade[1], shade[2])
    this.uv.push(u, v)
    this.flex.push(flex)
    this.sway.push(this.id, phase, Math.hypot(p.x - from.x, p.y - from.y / this.ratio, p.z - from.z), free)
    this.joints.push(joint.x, joint.y * this.ratio, joint.z)
  }

  // One shoot, folded a little along its stem so it has a back and two sides.
  private card(root: T.Vector3, along: T.Vector3, up: T.Vector3, length: number, normal: T.Vector3, shade: number) {
    const rng = this.rng, i = this.flex.length
    const way = along.normalize(), side = new V().crossVectors(up, way).normalize(), top = new V().crossVectors(way, side)
    const fold = 0.04 + 0.3 * rng(), half = 0.2344 * length, flip = rng() < 0.5
    const reach = half * Math.cos(fold), drop = -half * Math.sin(fold)
    const lit = [shade * 0.92, shade * 1.14]
    for (let k = 0; k < 6; k++) {
      const out = k & 1, edge = (k >> 1) - 1
      const p = root.clone().addScaledVector(way, out * length).addScaledVector(side, edge * reach)
      if (edge) p.addScaledVector(top, drop)
      const n = normal.clone().addScaledVector(side, edge * 0.45).normalize()
      this.point(p, n, [lit[out], lit[out], lit[out]], out ? 0.998 : 0.002, 0.5 + (flip ? -edge : edge) * 0.5, 0, out, root)
    }
    this.indices.push(i, i + 1, i + 3, i, i + 3, i + 2, i + 2, i + 3, i + 5, i + 2, i + 5, i + 4)
  }

  /** Shoots along one side of a branch. `line` and `out` hold its path and its breadth at even steps. */
  clothe(line: T.Vector3[], out: T.Vector3[], normal: T.Vector3, shade: [number, number], tip: boolean) {
    const { rng, ratio, size, kind } = this
    const metric = (list: T.Vector3[]) => list.map((p) => p.clone().setY(p.y / ratio))
    const path = metric(line), wide = metric(out)
    const at = (list: T.Vector3[], f: number) => {
      const x = f * (list.length - 1), i = Math.min(list.length - 2, Math.floor(x))
      return list[i].clone().lerp(list[i + 1], x - i)
    }
    const span = path.reduce((s, p, i) => (i ? s + p.distanceTo(path[i - 1]) : 0), 0)
    const stations = Math.max(2, Math.round(span / (shootStep[kind] * size)))
    const tone = (f: number) => (shade[0] + (shade[1] - shade[0]) * f) * (0.86 + 0.28 * rng())
    for (let k = 0; k < stations; k++) {
      const f = 0.04 + 0.92 * (k + 0.9 * rng()) / stations
      const from = at(path, f), across = at(wide, f), breadth = across.length()
      const axis = at(path, Math.min(1, f + 0.05)).sub(at(path, Math.max(0, f - 0.05))).normalize()
      const lean = 1.08 - 0.46 * f + 0.24 * (rng() - 0.5)
      const way = across.normalize().multiplyScalar(Math.sin(lean)).addScaledVector(axis, Math.cos(lean)).normalize()
      // The outline of the photographed bough: broad a third of the way out.
      const reach = breadth * Math.min(0.55 + 1.9 * f, 1.22 * (1 - f) ** 0.8 + 0.08, 1) * (0.72 + 0.4 * rng()) * shootReach[kind]
      const links = Math.max(1, Math.round(reach / (0.8 * size)))
      const up = new V().crossVectors(axis, way).normalize()
      if (up.y < 0) up.negate()
      // Each side branch leaves at its own tilt and hangs toward its end, so
      // a fan seen along its edge is as deep as a hand and not a ruled line.
      way.addScaledVector(up, 0.5 * (rng() - 0.5)).normalize()
      for (let j = 0; j < links; j++) {
        const q = j / links
        const length = links === 1 ? Math.max(0.55 * size, Math.min(size, reach * 1.1)) : size * (0.82 + 0.36 * rng())
        const swing = (j === links - 1 ? 0.3 : 0.75) * (rng() - 0.5)
        const along = way.clone().addScaledVector(axis, swing).addScaledVector(up, 0.42 * (rng() - 0.42))
        const face = up.clone().addScaledVector(axis, 1.1 * (rng() - 0.5)).addScaledVector(way, 0.7 * (rng() - 0.5))
        this.card(from.clone().addScaledVector(way, reach * q).addScaledVector(up, -0.22 * reach * q * q), along, face, length, normal, tone(0.45 * f + 0.55 * (q + 1 / links)))
      }
    }
    if (!tip) return
    const last = path[path.length - 1], axis = last.clone().sub(at(path, 0.86)).normalize()
    const up = new V(0, 1, 0).addScaledVector(at(wide, 0.9).normalize(), 0.3 * (rng() - 0.5))
    this.card(last.clone().addScaledVector(axis, -0.7 * size), axis, up, size, normal, shade[1])
  }

  /** Shoots all round the upper trunk, which is never bare between the whorls. */
  bole(points: Point[]) {
    const { rng, ratio, size } = this
    const from = 0.24, to = 0.95, count = Math.round((to - from) / ratio / (0.13 * size))
    for (let k = 0; k < count; k++) {
      const y = from + (to - from) * (k + rng()) / count, a = k * 2.4 + rng()
      const i = points.findIndex((p) => p[1] > y), [x0, y0] = points[i - 1], [x1, y1] = points[i]
      const root = new V(x0 + (x1 - x0) * (y - y0) / (y1 - y0), y / ratio, 0)
      const out = new V(Math.cos(a), 0, Math.sin(a)), across = new V(-out.z, 0, out.x)
      this.bough = { from: root.clone().setY(y), phase: a }
      const along = out.clone().addScaledVector(across, rng() - 0.5).add(new V(0, 1.1 * rng() - 0.3, 0))
      const face = across.multiplyScalar(rng() < 0.5 ? -1 : 1).addScaledVector(out, 0.6 * rng()).add(new V(0, 0.7 * rng(), 0))
      this.card(root, along, face, size * (0.65 + 0.4 * rng()) * (1 - 0.35 * y), out.add(new V(0, 0.5, 0)).normalize(), 0.6 + 0.5 * y * (0.7 + 0.6 * rng()))
    }
  }

  /** The wood of a branch, round and tapering, and the shoots that stand on it. */
  limb(line: T.Vector3[], radius: number, shade: number, normal: T.Vector3, light: number) {
    const { rng, size } = this
    const sides = 5, path = line.map((p) => p.clone().setY(p.y / this.ratio)), first = this.flex.length
    // Wood grows from joint to joint, a little to one side and then the other.
    const bent = path[path.length - 1].distanceTo(path[0]) * 0.006
    for (let i = 1; i < path.length - 1; i++) for (const axis of ['x', 'y', 'z'] as const) path[i][axis] += bent * (2 * rng() - 1)
    let run = 0
    path.forEach((p, i) => {
      const axis = path[Math.min(path.length - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize()
      const s = new V(-axis.z, 0, axis.x).normalize(), t = new V().crossVectors(axis, s)
      if (i) run += p.distanceTo(path[i - 1])
      const r = radius * (1 - 0.86 * i / (path.length - 1))
      for (let k = 0; k <= sides; k++) {
        const a = k * 2 * Math.PI / sides
        const n = s.clone().multiplyScalar(Math.cos(a)).addScaledVector(t, Math.sin(a))
        // The instance stretches a normal's height away. Give it back first.
        this.point(p.clone().addScaledVector(n, r), n.clone().setY(n.y / this.ratio), [shade * 1.12, shade * 0.9, shade * 0.7], run * 4, Math.abs(1 - 2 * k / sides), -1, 0, path[0])
      }
    })
    for (let i = 0; i < path.length - 1; i++)
      for (let k = 0; k < sides; k++) {
        const a = first + i * (sides + 1) + k, b = a + sides + 1
        this.indices.push(a, a + 1, b + 1, a, b + 1, b)
      }
    // They stand on it and hang under it all the way along. Without them a
    // fan seen along its edge is a bare rod.
    const brush = Math.max(2, Math.round(1.5 * run / (shootStep[this.kind] * size)))
    for (let k = 0; k < brush; k++) {
      const x = (0.06 + 0.88 * (k + rng()) / brush) * (path.length - 1), i = Math.floor(x), turn = k * 2.4 + rng()
      const axis = path[i + 1].clone().sub(path[i]).normalize(), side = new V(-axis.z, 0, axis.x).normalize()
      const out = side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(side.cross(axis), Math.sin(turn))
      const along = out.clone().multiplyScalar(0.75).addScaledVector(axis, 0.8)
      this.card(path[i].clone().lerp(path[i + 1], x - i), along, axis.cross(out), size * (0.6 + 0.3 * rng()), normal, light * (0.9 + 0.5 * rng()))
    }
  }

  geometry() {
    const g = new T.BufferGeometry()
    for (const [name, values, size] of [
      ['position', this.positions, 3], ['normal', this.normals, 3], ['color', this.colors, 3], ['uv', this.uv, 2],
      ['flex', this.flex, 1], ['limb', this.sway, 4], ['joint', this.joints, 3],
    ] as const) g.setAttribute(name, new T.Float32BufferAttribute(values, size))
    // From the ground up, so the heights near the eye are one run of the index.
    const height = (i: number) => this.joints[3 * this.indices[3 * i] + 1]
    const order = Array.from({ length: this.indices.length / 3 }, (_, i) => i).sort((a, b) => height(a) - height(b))
    g.userData.heights = Float32Array.from(order, height)
    return g.setIndex(order.flatMap((i) => this.indices.slice(3 * i, 3 * i + 3)))
  }
}
// One mesh per prototype, including its wood and flexible sprays.
class Branches {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  uv: number[] = []
  indices: number[] = []
  flex: number[] = []
  // How the wind moves each corner: species, phase of its bough, reach from
  // the trunk in crown widths and how free the end of its shoot is.
  sway: number[] = []
  bough?: { from: T.Vector3; phase: number }
  shoots?: Shoots

  constructor(private id?: number, private ratio = 1) {}

  quad(
    vertices: T.Vector3[],
    normals: T.Vector3[],
    cell: number,
    shade: T.Color,
    // The far end of a spray (a gain) or the upper ring of a stem (a colour).
    tip: number | T.Color = 1,
    rect = [0.01, 0.01, 0.99, 0.99],
    free = [0, 0, 0, 0],
    mark = false,
  ) {
    const i = this.positions.length / 3
    for (let j = 0; j < 4; j++) {
      this.positions.push(...vertices[j].toArray())
      this.normals.push(...normals[j % normals.length].toArray())
      const outer = j === 1 || j === 2
      const tint = typeof tip !== 'number' ? (j > 1 ? tip : shade)
        : shade.clone().multiplyScalar(outer ? tip : 1)
      this.colors.push(...tint.toArray())
      // Wood is rigid, needles transmit little light, broad leaves more.
      const wood = cell === tile.bark || cell === tile.paper
      this.flex.push(mark ? -2 : wood ? -1 : cell <= tile.black ? 0 : 0.5)
      if (this.id !== undefined) {
        const { x, y, z } = vertices[j], { from, phase } = this.bough ?? { from: vertices[j], phase: 0 }
        this.sway.push(this.id, phase, Math.hypot(x - from.x, (y - from.y) / this.ratio, z - from.z), free[j])
      }
      this.uv.push(
        ((cell % 4) + rect[outer ? 2 : 0]) / 4,
        1 - (Math.floor(cell / 4) + rect[j < 2 ? 3 : 1]) / 4,
      )
    }
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  stem(
    base: T.Vector3,
    top: T.Vector3,
    radius: number,
    taper: number,
    tint: T.Color,
    sides = 7,
    surface: number = tile.bark,
    widthRatio = 1,
    tintTop = tint,
  ) {
    // Transverse branches need round sections after the instance is
    // stretched to tree height. Build in crown-width units, then undo
    // that stretch on the vertices and its inverse on the normals.
    const axis = top.clone().sub(base)
    axis.y /= widthRatio
    axis.normalize()
    const s = new V().crossVectors(axis, new V(0, 0, 1))
    if (s.lengthSq() < 1e-8) s.set(1, 0, 0)
    s.normalize()
    const t = new V().crossVectors(axis, s)
    const ring = (i: number) =>
      s
        .clone()
        .multiplyScalar(Math.cos((i * 2 * Math.PI) / sides))
        .addScaledVector(t, Math.sin((i * 2 * Math.PI) / sides))
    for (let i = 0; i < sides; i++) {
      const a = ring(i),
        b = ring(i + 1)
      const pa = a.clone().setY(a.y * widthRatio)
      const pb = b.clone().setY(b.y * widthRatio)
      a.y /= widthRatio
      b.y /= widthRatio
      this.quad(
        [
          base.clone().addScaledVector(pa, radius),
          base.clone().addScaledVector(pb, radius),
          top.clone().addScaledVector(pb, taper),
          top.clone().addScaledVector(pa, taper),
        ],
        [a, b, b, a],
        surface,
        tint,
        tintTop,
        [0.02 + (0.96 * i) / sides, 0.01, 0.02 + (0.96 * (i + 1)) / sides, 0.99],
      )
      // A stem that ends in a point needs one triangle a side.
      if (!taper) this.indices.length -= 3
    }
  }

  // A flat shoot growing from `root` toward `along`, rolled so that `face`
  // looks out of its upper side. Directions are in metres, before the
  // instance stretches the prototype to its height.
  spray(
    root: T.Vector3, along: T.Vector3, face: T.Vector3, length: number, breadth: number, ratio: number,
    cell: number, normal: T.Vector3, shade: T.Color, tip: number,
  ) {
    const axis = along.clone().normalize()
    const side = face.clone().cross(axis).normalize()
    const [low, high] = sprayBand[cell] ?? [0.15, 0.85]
    const place = (l: number, b: number) => {
      const p = axis.clone().multiplyScalar(l * length).addScaledVector(side, b * breadth)
      p.y *= ratio
      return p.add(root)
    }
    // Keep the shoot inside the crown and off the ground without bending it.
    const far = Math.max(Math.hypot(...pick(place(1, -0.4))), Math.hypot(...pick(place(1, 0.4))))
    if (far > 0.535) {
      const near = Math.hypot(root.x, root.z)
      const keep = Math.max(0.3, (0.535 - near) / Math.max(1e-3, far - near))
      if (keep < 1) length *= keep, breadth *= Math.max(0.6, keep)
    }
    const corners = [place(0, -0.5), place(1, -0.5), place(1, 0.5), place(0, 0.5)]
    const top = Math.max(...corners.map((p) => p.y)), foot = Math.min(...corners.map((p) => p.y))
    const shift = Math.min(0, 1.008 - top) + Math.max(0, 0.004 - foot)
    for (const p of corners) p.y += shift
    // Each edge of the shoot leans its light a little to its own side.
    const left = normal.clone().addScaledVector(side, -0.35).normalize()
    const right = normal.clone().addScaledVector(side, 0.35).normalize()
    this.quad(corners, [left, left, right, right], cell, shade, tip, [0.004, low, 0.985, high], [0, 1, 1, 0])
    if (this.shoots) {
      const line = [corners[0].clone().lerp(corners[3], 0.5), corners[1].clone().lerp(corners[2], 0.5)]
      const wide = corners[3].clone().sub(corners[0]).multiplyScalar(0.5)
      const light: [number, number] = [shade.r, shade.r * tip]
      this.shoots.clothe(line, [wide, wide], right, light, true)
      wide.negate()
      this.shoots.clothe(line, [wide, wide], left, light, false)
    }
    return length
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('flex', new T.Float32BufferAttribute(this.flex, 1))
    if (this.id !== undefined) g.setAttribute('limb', new T.Float32BufferAttribute(this.sway, 4))
    g.setIndex(this.indices)
    return g
  }
}

// `foliage` scales the leaves of a hardwood and never moves its wood.
export function prototype(kind: Kind, id: number, foliage = 1, shoots?: Shoots) {
  const tree = new Branches(id, species[kind].width)
  tree.shoots = shoots
  const spruce = kind === 'white' || kind === 'black',
    sparse = kind === 'black',
    dead = kind === 'snag'
  const shrub = kind === 'alder' || kind === 'willow'
  const pale = kind === 'birch' || kind === 'aspen'
  const bark = new T.Color(pale ? 0xb3ac9e : dead ? 0xaab3be : 0x847769)
  // Separate the close-up detail stream from the original projection seed.
  const detail = random(12345 + 19 * id)
  // Shelves get their own stream so the bough geometry never changes.
  const shelves = random(8191 + 31 * id)
  // Wood and leaves draw apart, so more leaves never move a branch.
  const wood = random(6151 + 43 * id), leaves = random(6151 + 43 * id + 893)
  const radius = (shrub ? 0.0085 : 0.009) / species[kind].width
  const { limbs, boughs, marks } = treeForm(kind, id, radius)
  const skin = pale || dead ? tile.paper : tile.bark
  const ratio = species[kind].width
  const branchRatio = spruce || pale ? ratio : 1
  // Aspen bark is the grey of weathered paper, birch nearly white.
  const bole = new T.Color(dead ? 0xb8c3cf : kind === 'aspen' ? 0xc2c4b6 : pale ? 0xfff9ef : 0xc9bfb2)
  // Balsam poplar bark is grey and deeply furrowed.
  if (kind === 'poplar') bole.setRGB(0.95, 1.12, 1.22)
  // The dark footing blends up into the pale stem over the ring between them.
  // The young top of a spruce is clad in needles of its own.
  const leader = new T.Color(0.32, 0.5, 0.42)
  const ring = (i: number, dark: number) =>
    i < dark ? bark
      : i === dark && dark ? bark.clone().lerp(bole, 0.45)
        : spruce && i > 3 ? (i > 4 ? leader : bole.clone().multiplyScalar(0.7)) : bole
  for (const { points, radii, sides, dark } of limbs)
    for (let i = 1; i < points.length; i++)
      tree.stem(
        new V(...points[i - 1]),
        new V(...points[i]),
        radii[i - 1],
        radii[i],
        ring(i - 1, dark),
        sides,
        skin,
        1,
        ring(i, dark),
      )
  shoots?.bole(limbs[0].points)
  // Peeling strips of birch paper.
  for (const { at, out: o, size } of marks) {
    const out = new V(...o),
      root = new V(...at)
    const edge = new V(-out.z, 0, out.x).multiplyScalar(size * (0.18 + detail() * 0.6))
    const flap = root.clone().addScaledVector(out, size * 0.23)
    flap.y -= 0.001 + detail() * 0.004
    tree.quad(
      [root.clone().sub(edge), root, flap, flap.clone().addScaledVector(edge, -0.83)],
      [out],
      tile.paper,
      bole,
      1,
      [0.2, 0.3, 0.42, 0.32],
      undefined,
      true,
    )
  }
  if (spruce) {
    // This year's leader: one slender shoot, needled all round, that stands
    // clear of the last whorl.
    const [x, top] = limbs[0].points[limbs[0].points.length - 1]
    const foot = new V(x, top - 0.052, 0)
    tree.bough = { from: foot, phase: id }
    if (shoots) shoots.bough = tree.bough
    for (const a of [0.4 + id, 1.97 + id]) {
      const face = new V(Math.cos(a), 0, Math.sin(a))
      tree.spray(foot, new V(0, 1, 0), face, 0.066 / ratio, sparse ? 0.075 : 0.05, ratio, sparse ? tile.black : tile.white,
        new V(face.x, 0.6, face.z).normalize(), new T.Color().setScalar(1.05), 1.25)
    }
  }
  boughs.forEach((bough) => {
    const { start: from, angle, t, length, rise, shade, slump, bare, cone } = bough
    const start = new V(...from),
      y = start.y
    const radial = new V(Math.cos(angle), 0, Math.sin(angle))
    const end = start.clone().addScaledVector(radial, length)
    end.y += rise
    tree.bough = { from: start, phase: (angle * 3.1 + t * 17) % 6.28 }
    if (shoots) shoots.bough = tree.bough
    if (bare) {
      const elbow = start.clone().lerp(end, 0.54).addScaledVector(radial, 0.035)
      elbow.y -= detail() * 0.011
      if (spruce) {
        const bend = 0.029 * Math.sin(angle * 4.2)
        elbow.add(new V(-radial.z * bend, -0.007, radial.x * bend))
      }
      tree.stem(start, elbow, spruce ? 0.0052 : 0.0038, 0.0021, bark, 3, skin, branchRatio)
      tree.stem(elbow, end, 0.0021, 0.0005, bark, 3, skin, branchRatio)
      tree.stem(
        elbow,
        elbow.clone().add(new V(-radial.z * 0.09, -0.02, radial.x * 0.09)),
        0.0018,
        0.0005,
        bark,
        3,
        skin,
        branchRatio,
      )
      return
    }
    const across = new V(-radial.z, 0, radial.x)
    const normal = new V(radial.x, 0.57 + t * 0.55, radial.z).normalize()
    const metres = (p: T.Vector3) => p.clone().setY(p.y / ratio)
    const run = metres(end).sub(metres(start))
    const span = run.length()
    if (spruce) {
      // A roof of needles over the branch: two slopes that meet along the
      // wood, sagging at mid length and turning up at the young tip.
      const needle = sparse ? tile.black : tile.white
      const color = new T.Color().setScalar(shade * 0.98)
      const [low, high] = sprayBand[needle]
      const roll = Math.sin(angle * 3.7 + t * 19)
      const sag = span * (0.05 + 0.13 * slump) * (1 - 0.6 * t)
      const along = [0, 0.52, 1]
      const spine = along.map((f) => start.clone().lerp(end, f)
        .addScaledVector(across, length * 0.09 * roll * Math.sin(Math.PI * f))
        .add(new V(0, (-sag * Math.sin(Math.PI * f) + span * 0.05 * f * f) * ratio, 0)))
      // The roof folds at mid length. The wood itself curves through there.
      const steps = shoots ? new T.CatmullRomCurve3(spine.map(metres)).getPoints(8).map((p) => p.setY(p.y * ratio)) : []
      const breadth = Math.max(length * (0.4 + 0.3 * t * t), 0.006 + 0.074 * (1 - t)) * (sparse ? 1.2 : 1)
      const pitch = 0.42 + 0.42 * (1 - t) * slump
      const shelf = shelves() < 0.35 + 0.55 * t ? 1.12 : 0.9
      for (const side of [-1, 1]) {
        const eave = spine.map((p, i) => {
          const wide = breadth * (i === 1 ? 1 : i ? 0.82 : 0.9)
          return p.clone()
            .addScaledVector(across, side * wide * Math.cos(pitch))
            .add(new V(0, Math.max(0.003 - p.y, -wide * Math.sin(pitch) * ratio), 0))
        })
        const slope = normal.clone().addScaledVector(across, side * 0.62).normalize()
        for (let i = 0; i < 2; i++) {
          const inner = color.clone().multiplyScalar(i ? 1.42 * shelf : 0.86)
          // Each slope runs on past the wood. Seen along one of them, the other
          // still ends in shoots and not in a ruled line.
          const past = 0.6
          const [v0, v1] = side < 0 ? [low, 0.5 + past * (0.5 - low)] : [0.5 - past * (high - 0.5), high]
          const u: [number, number] = [0.004 + 0.985 * along[i], 0.004 + 0.985 * along[i + 1]]
          const edge = [eave[i], eave[i + 1]]
          const ridge = [spine[i], spine[i + 1]].map((p, j) => {
            const over = p.clone().addScaledVector(edge[j].clone().sub(p), -past)
            over.y = Math.min(over.y, 1.008)
            return over
          })
          tree.quad(
            side < 0 ? [edge[0], edge[1], ridge[1], ridge[0]] : [ridge[0], ridge[1], edge[1], edge[0]],
            side < 0 ? [slope, slope, normal, normal] : [normal, normal, slope, slope],
            needle, inner, i ? 1.22 : 1.42 * shelf / 0.86,
            [u[0], v0, u[1], v1],
            // A negative end marks where the slope runs out past the wood.
            side < 0 ? [0, 0, -1, -1] : [-1, -1, 0, 0],
          )
        }
        const wide = eave.map((p, i) => p.clone().sub(spine[i]))
        shoots?.clothe(steps, steps.map((_, i) => wide[i >> 2].clone().lerp(wide[Math.min(2, (i >> 2) + 1)], (i % 4) / 4)), slope, [color.r * 0.86, color.r * 1.7 * shelf], side > 0)
      }
      shoots?.limb(steps, 0.001 + 0.0055 * length, 0.7, normal, color.r)
      // Shoots that hang from the branch and stand on it. They close the
      // gaps between tiers and give the crown body when seen end-on.
      const sprays = length > 0.17 || t > 0.45 ? 3 : 2
      for (let k = 0; k < sprays; k++) {
        // The first shoot of an upper branch stands against the bole and
        // hides it. Young spruce are green right up to the leader.
        const clad = k === 0 && t > 0.3
        const f = clad ? 0.02 : 0.16 + (0.66 * (k + detail() * 0.8)) / sprays
        const side = (k + (roll > 0 ? 1 : 0)) % 2 ? 1 : -1
        const hang = !clad && (k < sprays - 1 || t < 0.4)
        const joint = start.clone().lerp(end, f)
        joint.y -= sag * Math.sin(Math.PI * f) * ratio
        const dir = radial.clone().multiplyScalar(0.72 + 0.3 * detail())
          .addScaledVector(across, side * (0.3 + 0.55 * detail()))
          .multiplyScalar(clad ? 0.42 : 1)
          .add(new V(0, hang ? -0.38 - 0.42 * slump * detail() : 0.5 + 0.4 * detail(), 0))
        const face = across.clone().multiplyScalar(clad ? 0.3 * side : side)
          .addScaledVector(radial, clad ? 1.2 : 0.5 * (detail() - 0.5))
          .add(new V(0, 0.45 + 0.4 * detail(), 0))
        const reach = Math.max(0.02 + 0.19 * Math.min(0.4, 1 - t), length * (0.5 + 0.16 * detail()))
        const n = normal.clone().addScaledVector(across, side * 0.8).add(new V(0, hang ? -0.25 : 0.4, 0)).normalize()
        tree.spray(joint, dir, face, reach, reach * 0.74, ratio, needle, n,
          color.clone().multiplyScalar(hang ? 0.8 : 1.2), hang ? 1.18 : 1.36)
      }
      if (cone) {
        const top = start.clone().lerp(end, 0.8)
        const belly = top.clone().add(new V(0, -0.003, 0))
        const tip = belly.clone().add(new V(0.002, -0.005, 0))
        const brown = new T.Color(0xf9ba75)
        tree.stem(top, belly, 0.002, 0.006, brown, 4)
        tree.stem(belly, tip, 0.006, 0.001, brown, 4)
      }
      return
    }
    const leaf = kind === 'birch' ? tile.birch
      : kind === 'aspen' ? tile.aspen
        : kind === 'willow' ? tile.willow
          : tile.alder
    const { limb, twigs } = branch(bough, kind as 'birch', ratio, radius, wood)
    const place = ([x, y, z]: Point) => new V(x, y * ratio, z)
    // Tips end in a point. The taper leaves them a fortieth of the base.
    // White paper covers the limbs. The young wood beyond them is brown.
    const elbow = kind === 'birch' ? bark.clone().multiply(new T.Color(0.7, 0.58, 0.5)) : bark
    const young = kind === 'birch' ? bark.clone().multiply(new T.Color(0.5, 0.4, 0.36)) : bark
    for (const { points, radius: r } of [limb, ...twigs])
      for (let i = 1; i < points.length; i++) {
        const last = i === points.length - 1
        tree.stem(place(points[i - 1]), place(points[i]), taper(r, (i - 1) / (points.length - 1)),
          last ? 0 : taper(r, i / (points.length - 1)), points === limb.points && i === 1 ? elbow : young, last ? 3 : 4, skin, branchRatio)
      }
    // Many short shoots hang on the outer limb and its side branches, each at
    // its own angle. A crown is a cloud of these with sky between them.
    const hosts = [limb, ...twigs]
    const count = Math.round((shrub ? 5 : 11) * foliage)
    const size = shrub ? 0.355 : Math.max(0.15, Math.min(0.23, length * 0.62))
    for (let k = 0; k < count; k++) {
      const host = hosts[k % hosts.length], own = Math.ceil((count - k % hosts.length) / hosts.length)
      // Side branches leaf from near their tips, the limb from further in.
      const inner = host === limb ? (shrub ? 0.05 : 0.15) : 0.3
      const f = inner + ((1 - inner) * (Math.floor(k / hosts.length) + 0.35 + 0.65 * leaves())) / own
      const joint = place(sample(host.points, f))
      const ahead = new V(Math.cos(host.angle), 0, Math.sin(host.angle)), beside = new V(-ahead.z, 0, ahead.x)
      const out = host === limb ? f : host.at + (1 - host.at) * 0.4 * f
      const turn = (k % 2 ? 1 : -1) * (0.25 + 1.15 * leaves()) * (1.15 - 0.55 * f)
      const climb = -0.35 + 1.15 * leaves() + (kind === 'birch' ? -0.22 : 0) + 0.25 * t
      const dir = ahead.clone().multiplyScalar(Math.cos(turn)).addScaledVector(beside, Math.sin(turn)).add(new V(0, climb, 0))
      const face = new V(leaves() - 0.5, 0.55 + 0.6 * leaves(), leaves() - 0.5)
        .addScaledVector(beside, (leaves() - 0.5) * 1.7)
      const reach = size * (0.72 + 0.56 * leaves())
      const n = normal.clone().addScaledVector(beside, Math.sin(turn) * 0.7).add(new V(0, 0.3 * (leaves() - 0.35), 0)).normalize()
      // Leaves deep in the crown sit in the shade of the outer ones.
      const depth = 0.55 + 0.5 * out + 0.16 * (leaves() - 0.5)
      const tone = new T.Color().setScalar(shade * 0.94 * depth)
      const grown = tree.spray(joint, dir, face, reach, reach * 0.8, ratio, leaf, n, tone, 1.4)
      if (kind === 'aspen' && k % 3 === 0) {
        // A loose blade at the end of its long flat stalk, free to tremble.
        const stem = joint.clone().addScaledVector(dir.clone().setY(dir.y * ratio).normalize(), grown * 0.8)
        const edge = radial.clone().multiplyScalar(0.0052).addScaledVector(across, 0.0046)
        const blade = stem.clone().add(new V((leaves() - 0.5) * 0.01, -0.005, (leaves() - 0.5) * 0.01))
        tree.quad([stem.clone().sub(edge), stem.clone().add(edge), blade.clone().add(edge), blade.clone().sub(edge)],
          [n], leaf, tone, 1.2, [0.75, 0, 1, 0.25], [0.8, 0.8, 1, 1])
      }
    }
  })
  return tree.geometry()
}

/** Draws only the shoots that grow between two heights, as shares of the tree. */
export function reachShoots(g: T.BufferGeometry, low: number, high: number) {
  const heights: Float32Array = g.userData.heights
  const below = (y: number) => {
    let lo = 0, hi = heights.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (heights[mid] < y) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const first = below(low)
  g.setDrawRange(3 * first, 3 * Math.max(0, below(high) - first))
}

export function treeModels() {
  const models: T.BufferGeometry[] = [], shoots: T.BufferGeometry[] = []
  for (const kind of Object.keys(species) as Kind[]) {
    const { start, count } = species[kind]
    for (let id = start; id < start + count; id++) {
      const close = kind === 'white' || kind === 'black' ? new Shoots(id, species[kind].width, kind) : undefined
      models[id] = prototype(kind, id, 1, close)
      if (close) shoots[id] = close.geometry()
    }
  }
  return { models, shoots, branches: brushAtlas(), detail: closeAtlas(), close: shootAtlas() }
}

/**
 * A cushion of moss or lichen: a low dome that ends in loose sprigs on the ground, a dark one
 * inside it that closes the gaps and goes into the soil, and a few sprigs on top.
 */
function cushion(id: number) {
  const mound = new Branches(), rng = random(4177 + id), sides = 6
  // The scan of lichen is cold and pale, and would turn blue in the shade. That of moss is all but without blue, and would glow.
  const tint = id === tile.moss ? new T.Color(0.36, 0.42, 1.2) : new T.Color(0.68, 0.6, 0.42)
  // Where the top and each ring lie on the scan, from the middle of its feathered side inward and
  // back, and how far a side of the ring reaches along it. Every other corner takes the other end,
  // so the sides mirror each other, the rim is ragged all round and nothing smears.
  const lies = [[0.46, 0.58, 0], [0.68, 0.62, 0.11], [0.48, 0.56, 0.2], [0.22, 0.53, 0.3]]
  const point = (x: number, y: number, z: number, light: number, lie: number, k: number) => {
    const [u, v, reach] = lies[lie], along = (k % 2 ? 1 : -1) * reach * (0.85 + 0.3 * rng())
    mound.positions.push(x, y, z)
    mound.normals.push(...new V(1.5 * x, 0.8, 1.5 * z).normalize().toArray())
    mound.colors.push(tint.r * light, tint.g * light, tint.b * light)
    mound.uv.push(((id % 4) + u + 0.43 * along) / 4, 1 - (Math.floor(id / 4) + v - 0.9 * along) / 4)
    mound.flex.push(0.5)
    return mound.flex.length - 1
  }
  const dome = (rings: [number, number, number][], tall: number, light: number) => {
    const top = point(0.04 * (rng() - 0.5), tall, 0.04 * (rng() - 0.5), light, 0, 0)
    let inner: number[] = [], lie = 0
    for (const [out, up, shade] of rings) {
      lie++
      const ring = Array.from({ length: sides }, (_, k) => {
        const a = (k + 0.5 * (rng() - 0.5)) * 2 * Math.PI / sides, d = out * (0.82 + 0.34 * rng())
        return point(d * Math.cos(a), up + 0.12 * (rng() - 0.5), d * Math.sin(a), light * shade, lie, k)
      })
      for (let k = 0; k < sides; k++) {
        const n = (k + 1) % sides
        if (inner.length) mound.indices.push(inner[k], inner[n], ring[k], inner[n], ring[n], ring[k])
        else mound.indices.push(top, ring[n], ring[k])
      }
      inner = ring
    }
  }
  // The ground shader darkens plants toward the foot. A cushion is open to the sky almost down to its
  // rim, and in its gaps lie more sprigs, so give that light back or it looks like a speckled stone.
  dome([[0.24, 0.86, 1], [0.44, 0.52, 1.25], [0.62, -0.02, 2]], 0.97, 1)
  dome([[0.38, -0.4, 2.4]], 0.64, 0.95)
  for (let k = 0; k < 2; k++) {
    const a = k * 2.6 + rng(), out = new V(Math.cos(a), 0, Math.sin(a)), across = new V(-out.z, 0, out.x).multiplyScalar(0.15 + 0.05 * rng())
    const foot = out.clone().multiplyScalar(0.1 + 0.2 * rng()).setY(0.62), tip = foot.clone().addScaledVector(out, 0.1).setY(1.04 + 0.12 * rng())
    mound.quad([foot.clone().sub(across), foot.clone().add(across), tip.clone().add(across), tip.clone().sub(across)],
      [out.clone().setY(1.2).normalize()], id, tint, 1, [0.3, 0.13, 0.7, 0.42])
  }
  return mound.geometry()
}

/**
 * A fallen spruce, round so that whichever side it comes to rest on shows. Each side has stubs,
 * scars and lengths without bark of its own. One end was torn off, the other snapped.
 */
function fallenLog() {
  const log = new Branches(), rng = random(7219), sides = 11
  const bark = new T.Color(1.12, 1.16, 1.12), bare = new T.Color(0.36, 0.31, 0.25), heart = new T.Color(0.6, 0.46, 0.3)
  // The atlas cannot repeat, so every length of bark is the whole scan, turned back on itself.
  const at = [-0.5, -0.44, -0.38, -0.3, -0.18, -0.05, 0.08, 0.21, 0.33, 0.43, 0.5]
  const thick = (x: number) => 0.0262 - 0.0125 * (x + 0.5) + 0.006 * Math.max(0, (-0.4 - x) / 0.1)
  // Knots and hollows stay on their side of the trunk for some way along it.
  const knots = Array.from({ length: 9 }, () => ({ x: rng() - 0.5, a: 2 * Math.PI * rng(), rise: 0.09 + 0.12 * rng() }))
  const section = (x: number, k: number) => {
    const a = 2 * Math.PI * k / sides + 0.5 * x
    let r = thick(x) * (0.965 + 0.05 * Math.sin(3 * a + 1.3) + 0.03 * Math.sin(5 * a - 9 * x))
    for (const knot of knots) r *= 1 + knot.rise * Math.exp(-(((x - knot.x) / 0.03) ** 2)) * Math.max(0, Math.cos(a - knot.a)) ** 3
    // It is never quite straight.
    return new V(x, r * Math.sin(a) + 0.0015 * Math.sin(5 * x + 1), r * Math.cos(a) + 0.004 * Math.sin(4.2 * x + 0.4))
  }
  const ends = Array.from({ length: sides }, () => [0.042 * rng() ** 1.6, 0.03 * rng() ** 1.4])
  const rings = at.map((x, i) => Array.from({ length: sides }, (_, k) =>
    section(i === 0 ? x + ends[k][0] : i === at.length - 1 ? x - ends[k][1] : x + 0.006 * Math.sin(k * 2.4 + i), k)))
  const middle = (i: number) => rings[i].reduce((sum, p) => sum.add(p), new V()).divideScalar(sides)
  const out = (i: number, k: number) => rings[i][k].clone().sub(middle(i)).setX(0).normalize()
  for (let i = 1; i < rings.length; i++)
    for (let k = 0; k < sides; k++) {
      const n = (k + 1) % sides, left = (k % 6) / 6, u: [number, number] = [0.01 + 0.98 * left, 0.01 + 0.98 * (left + 1 / 6)]
      // Bark has dropped off in lengths along two sides.
      const peeled = (k === 2 && i > 3 && i < 7) || (k === 3 && i === 5) || (k === 8 && i > 7) || (k === 7 && i > 8)
      const tone = (peeled ? bare : bark).clone().multiplyScalar(0.9 + 0.2 * rng())
      log.quad([rings[i - 1][n], rings[i - 1][k], rings[i][k], rings[i][n]], [out(i - 1, n), out(i - 1, k), out(i, k), out(i, n)],
        peeled ? tile.paper : tile.bark, tone, 1, peeled ? [0.33, 0.02, 0.38, 0.3] : i % 2 ? [u[0], 0.01, u[1], 0.99] : [u[0], 0.99, u[1], 0.01])
    }
  const facet = (a: T.Vector3, b: T.Vector3, c: T.Vector3, tint: T.Color, dark = 1) => {
    const first = log.flex.length, normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    for (const [j, p] of [a, b, c].entries()) {
      log.positions.push(...p.toArray())
      log.normals.push(...normal.toArray())
      log.colors.push(...tint.clone().multiplyScalar(j ? 1 : dark).toArray())
      log.flex.push(-2)
    }
    // The pale strip of the paper scan, clear of its scars.
    log.uv.push(1.33 / 4, 1 - 1.08 / 4, 1.38 / 4, 1 - 1.08 / 4, 1.35 / 4, 1 - 1.28 / 4)
    log.indices.push(first, first + 1, first + 2)
  }
  // Close each end on a hollow heart, then stand splinters round the torn one.
  for (const end of [0, rings.length - 1]) {
    const sign = end ? 1 : -1, core = middle(end).setX(sign * (0.5 - (end ? 0.022 : 0.04)))
    for (let k = 0; k < sides; k++) {
      const n = (k + 1) % sides, p = rings[end][k], q = rings[end][n]
      const tint = heart.clone().multiplyScalar(0.75 + 0.45 * rng())
      if (end) facet(core, q, p, tint, 0.5)
      else facet(core, p, q, tint, 0.5)
    }
  }
  const spike = (root: T.Vector3, tip: T.Vector3, wide: number, tint: T.Color) => {
    const axis = tip.clone().sub(root).normalize(), side = new V().crossVectors(axis, new V(0.3, 1, 0.2)).normalize(), up = new V().crossVectors(axis, side)
    const foot = [0, 1, 2].map((j) => root.clone()
      .addScaledVector(side, wide * Math.cos(2 * Math.PI * j / 3)).addScaledVector(up, wide * Math.sin(2 * Math.PI * j / 3)))
    for (let j = 0; j < 3; j++) facet(foot[j], foot[(j + 1) % 3], tip, tint)
  }
  for (let k = 0; k < 13; k++) {
    const a = k * 2.4, d = 0.021 * Math.sqrt((k + 0.7) / 13), root = middle(0).add(new V(0.012, d * Math.sin(a), d * Math.cos(a)))
    spike(root, root.clone().add(new V(-0.018 - 0.034 * rng() ** 1.5, 0.004 * (rng() - 0.5), 0.004 * (rng() - 0.5))), 0.0035 + 0.0035 * rng(), heart.clone().multiplyScalar(0.7 + 0.6 * rng()))
  }
  // Broken branches: most are short stubs with a blunt torn end, a few still reach out.
  const stubs: [number, number, number, number][] = [
    [-0.31, 0.4, 0.016, 0.0062], [-0.2, 1.9, 0.034, 0.005], [-0.17, 3.7, 0.012, 0.0058], [-0.06, 5.2, 0.026, 0.005], [0.02, 0.9, 0.01, 0.0052],
    [0.09, 2.8, 0.046, 0.0042], [0.17, 4.4, 0.014, 0.0048], [0.22, 1.5, 0.022, 0.004], [0.29, 5.9, 0.038, 0.0036], [0.34, 3.2, 0.01, 0.004], [0.41, 0.2, 0.02, 0.0032],
  ]
  for (const [x, a, reach, wide] of stubs) {
    const way = new V(0.35 + 0.5 * rng(), Math.sin(a), Math.cos(a)).normalize(), root = new V(x, 0.7 * thick(x) * Math.sin(a), 0.7 * thick(x) * Math.cos(a) + 0.004 * Math.sin(4.2 * x + 0.4))
    const tip = root.clone().addScaledVector(way, 0.35 * thick(x) + reach), side = new V().crossVectors(way, new V(1, 0.2, 0.1)).normalize(), up = new V().crossVectors(way, side)
    const ray = (j: number) => side.clone().multiplyScalar(Math.cos(1.2566 * j)).addScaledVector(up, Math.sin(1.2566 * j))
    const ring = (p: T.Vector3, r: number, ragged: number) => Array.from({ length: 5 }, (_, j) => p.clone().addScaledVector(ray(j), r).addScaledVector(way, ragged * ((j * 2) % 5 - 2)))
    const foot = ring(root, 0.85 * wide, 0), torn = ring(tip, 0.4 * wide, 0.36 * wide)
    for (let j = 0; j < 5; j++) {
      const n = (j + 1) % 5
      log.quad([foot[j], foot[n], torn[n], torn[j]], [ray(j), ray(n), ray(n), ray(j)], tile.bark, bark.clone().multiplyScalar(0.85), 1,
        [0.05 + 0.15 * j, 0.2, 0.2 + 0.15 * j, 0.2 + 7 * reach])
      facet(tip.clone().addScaledVector(way, -0.9 * wide), torn[j], torn[n], heart, 0.6)
    }
  }
  // Fallen wood stays rigid.
  log.flex.fill(-2)
  return log.geometry()
}

export function groundModels() {
  const cover = [
    tile.grass,
    tile.sedge,
    tile.dwarf,
    tile.berry,
    tile.fireweed,
    tile.moss,
    tile.lichen,
    tile.reindeer,
  ].map((id) => {
    if (id >= tile.moss) return cushion(id)
    const plant = new Branches()
    const blades = id === tile.sedge || id === tile.grass
    const bushy = id === tile.dwarf || id === tile.berry
    for (let i = 0; i < 3; i++) {
      // Three crossed sprays meet at the root, then splay out above the soil.
      const angle = i * (blades ? (2 * Math.PI) / 3 : bushy ? Math.PI / 3 : 2.4)
      const dx = Math.cos(angle),
        dz = Math.sin(angle)
      const out = new V(dx, 0, dz)
      const edge = new V(-dz, 0, dx).multiplyScalar(blades ? 0.54 : 0.47)
      const plume = id === tile.fireweed
      const base = out.clone().multiplyScalar(bushy ? 0.015 : 0.02 + i * 0.035)
      const top = out.clone().multiplyScalar(plume ? 0.16 : bushy ? 0.07 + i * 0.03 : 0.11 + i * 0.09)
      top.y = 1 - (plume ? 0.09 : 0.15) * (i % 3)
      const crown = edge.clone().multiplyScalar(blades ? 1.08 : 1.03)
      edge.multiplyScalar(blades ? 0.77 : 0.94)
      plant.quad(
        [
          base.clone().sub(edge),
          base.clone().add(edge),
          top.clone().add(crown).setY(top.y * (i % 2 ? 0.78 : 1)),
          top.clone().sub(crown).setY(top.y * (i % 2 ? 1 : 0.81)),
        ],
        [new V(dx, 1, dz).normalize()],
        id,
        new T.Color().setScalar(0.92),
      )
    }
    return plant.geometry()
  })
  // Five vertices per arch: an upright green base, a fold catching
  // skylight and a single straw tip. Outer blades bow over the skirt.
  const grass = new Branches()
  // A dense heart of fine grass between the individually modelled blades.
  for (const a of [0, 1.67]) {
    const side = new V(Math.cos(a), 0, Math.sin(a))
    const up = new V(0, 0.71, 0)
    grass.quad(
      [side.clone().multiplyScalar(-0.19), side.clone().multiplyScalar(0.19),
       up.clone().addScaledVector(side, 0.32), up.clone().addScaledVector(side, -0.32)],
      [new V(-side.z, 1, side.x).normalize()], tile.grass, new T.Color(0.78, 0.7, 0.52),
    )
  }
  const rng = random(1561)
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4 + rng() * 0.34
    const radial = new V(Math.cos(a), 0, Math.sin(a))
    const edge = new V(-radial.z, 0, radial.x).multiplyScalar(0.007 + rng() * 0.007)
    const r = (i + rng()) / 12
    const root = radial.clone().multiplyScalar(0.04 + r * 0.12)
    const fold = root.clone().addScaledVector(radial, 0.035 + r * 0.07)
    fold.y = 0.52 + rng() * 0.23 - r * 0.19
    const tip = fold.clone().addScaledVector(radial, 0.05 + r * 0.18)
    tip.y += 0.34 - r * r * 0.52
    const tint = new T.Color(i % 3 ? 0xafb452 : 0xd4a752)
    const start = grass.flex.length
    for (const [j, point] of [root, root, fold, fold, tip].entries()) {
      const p = point.clone().addScaledVector(edge, [-1, 1, -0.65, 0.65, 0][j])
      grass.positions.push(...p.toArray())
      grass.normals.push(...new V(-radial.x, j < 2 ? 0.25 : 1.6, -radial.z).normalize().toArray())
      grass.colors.push(...tint.clone().multiplyScalar(j < 2 ? 0.56 : j < 4 ? 1 : 1.45).toArray())
      // Reuse the pale paper grain, marking these strips as live foliage.
      grass.uv.push((1.1 + 0.01 * (j % 2)) / 4, 1 - (1.29 - 0.04 * (j >> 1)) / 4)
      grass.flex.push(0.5)
    }
    grass.indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3, start + 2, start + 3, start + 4)
  }
  cover.push(grass.geometry())

  return { cover, log: fallenLog() }
}
