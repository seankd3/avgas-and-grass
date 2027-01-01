import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { clamp, noise, random, smooth, surveyAltitude } from '../../land'
import { granite, layered, metamorphic, rockKind, rockKindsNear, type Rock } from './bedrock'
import { standsOut } from './cliff'
import { cleavage, looks } from './strata'
import { clearFootprint, dryVertex } from './footprint'
import type { Sink } from './stone'
export { cleavage, looks } from './strata'

/** Shapes cut for each kind of rock. */
export const shapes = 5

/**
 * How many of its shapes a kind may show here. Where kinds meet they share
 * the five, so the ground in sight never needs more than one set.
 */
export const shapesHere = (x: number, z: number) => Math.floor(shapes / rockKindsNear(x, z))

type Cut = { n: T.Vector3; d: number }
/** Planes that bound a piece, how sharp their edges are, how worn its faces, and the ledges of its beds. */
type Break = { cuts: Cut[]; edge: number; wear: number; squash: T.Vector3; bed?: number }

function breakRock(kind: Rock, shape: number, rng: () => number): Break {
  const cuts: Cut[] = []
  const cut = (x: number, y: number, z: number, d: number) => cuts.push({ n: new T.Vector3(x, y, z).normalize(), d })
  const off = (by: number) => (rng() - 0.5) * 2 * by
  const start = rng() * 6.2832
  if (kind === layered) {
    // Beds part easily and joints cross them, so slabs lie one bed thick
    // between broken ends. Lean the sides, but let the beds win.
    const sides = 5 + (shape % 3)
    for (let k = 0; k < sides; k++) {
      const a = start + ((k + off(0.24)) / sides) * 6.2832
      cut(Math.cos(a), off(0.2), Math.sin(a), 0.6 + 0.32 * rng())
    }
    for (const y of [1, -1]) cut(off(0.06), y, off(0.06), 0.26 + 0.14 * rng())
    for (let k = 0; k < 3; k++) cut(off(0.8), 2.6 * (0.3 + 0.3 * rng()), off(0.8), 0.36 + 0.14 * rng())
    return { cuts, edge: 17, wear: 0.035, bed: 0.2 + 0.08 * rng(), squash: new T.Vector3(1, 0.85, 0.74 + 0.26 * rng()) }
  }
  if (kind === granite) {
    // Three sets of joints square to one another. Weather gets in at the
    // corners first, and rounds what frost has loosened.
    // They are never spaced alike, so a block is seldom a cube, and frost has
    // knocked great corners off it. It lies on its flattest side.
    const wide = [1, 0.74 + 0.3 * rng(), 0.55 + 0.45 * rng()]
    for (let k = 0; k < 6; k++) {
      const axis = k % 3, lean = k === 4 ? 0.1 : 0.26, n = [off(lean), off(lean), off(lean)]
      n[axis] = k < 3 ? 1 : -1
      cut(n[0], n[1], n[2], (0.46 + 0.18 * rng()) * wide[axis])
    }
    for (let k = 0; k < 6; k++) {
      const a = start + k * 2.39996, y = -0.1 + rng()
      cut(Math.cos(a), y, Math.sin(a), 0.52 + 0.2 * rng())
    }
    return { cuts, edge: 15, wear: 0.06, squash: new T.Vector3(1, 1, 1) }
  }
  if (kind === metamorphic) {
    // Split along the cleavage and snapped across it: a wedge on a flat foot.
    const { x, y, z } = cleavage
    cut(x + off(0.08), y, z + off(0.08), 0.3 + 0.1 * rng())
    cut(off(0.1), -1, off(0.1), 0.36 + 0.08 * rng())
    cut(off(0.2), 0.3 + 0.3 * rng(), -1, 0.46 + 0.14 * rng())
    cut(off(0.15), -0.1, 1, 0.8 + 0.12 * rng())
    for (const side of [1, -1]) cut(side, off(0.4), off(0.5), 0.72 + 0.24 * rng())
    for (let k = 0; k < 2; k++) cut(off(1), 0.2 + 0.4 * rng(), off(1), 0.62 + 0.24 * rng())
    return { cuts, edge: 17, wear: 0.04, squash: new T.Vector3(1.12, 1, 0.8 + 0.2 * rng()) }
  }
  if (shape < 3) {
    // A length of cooled column, fallen on one of its five or six sides.
    const sides = 5 + (shape % 2)
    for (let k = 0; k < sides; k++) {
      const a = (k / sides + (k ? off(0.018) : 0)) * 6.2832
      cut(off(0.03), -Math.cos(a), Math.sin(a), 0.44 + 0.07 * rng())
    }
    for (const side of [1, -1]) cut(side, off(0.2), off(0.2), 0.78 + 0.2 * rng())
    return { cuts, edge: 20, wear: 0.03, squash: new T.Vector3(1.1, 1, 1) }
  }
  // Blocks from the rubbly top of a flow.
  for (let k = 0; k < 9; k++) {
    const y = 1 - (2 * (k + 0.5)) / 9, a = start + k * 2.39996 + off(0.3), r = Math.sqrt(1 - y * y)
    cut(r * Math.cos(a), y, r * Math.sin(a), 0.5 + 0.24 * rng())
  }
  cut(0, -1, 0, 0.5)
  return { cuts, edge: 22, wear: 0.15, squash: new T.Vector3(1, 0.9, 0.86 + 0.14 * rng()) }
}

// Cut a ball with those planes. Where two cuts meet the edge stays sharp
// but slightly rounded, as frost leaves it, and the faces stay nearly flat.
const stones = new Map<string, T.BufferGeometry>()
export function fracturedRock(kind: Rock, shape: number, detail: number) {
  const key = `${kind}:${shape}:${detail}`
  let stone = stones.get(key)
  if (!stone) stones.set(key, (stone = cutStone(kind, shape, detail)))
  return stone
}
function cutStone(kind: Rock, shape: number, detail: number) {
  const rng = random(4021 + shape * 977 + kind * 60013)
  const { cuts, edge, wear, squash, bed } = breakRock(kind, shape, rng)
  const phase = rng() * 50
  const reach = (n: T.Vector3) => {
    // A smooth minimum over the planes, plus weathering across the faces.
    let sum = Math.exp(-1.05 * edge)
    for (const cut of cuts) sum += Math.exp((-edge * cut.d) / Math.max(0.12, n.dot(cut.n)))
    const worn = noise(n.x * 3.1 + phase, n.y * 3.1 + n.z * 2.3) - 0.5 +
      0.5 * (noise(n.z * 7.3 - phase, n.x * 6.7 + n.y * 5.9) - 0.5)
    const r = -Math.log(sum) / edge + wear * worn
    // Each bed ends where it broke, a little in or out of the next.
    return bed ? r * (1 - 0.16 * (1 - n.y * n.y) * noise((r * n.y) / bed + phase, 3.5)) : r
  }
  const geometry = new T.IcosahedronGeometry(1, detail)
  geometry.deleteAttribute('uv')
  const p = geometry.getAttribute('position'), normal = geometry.getAttribute('normal')
  const n = new T.Vector3(), t = new T.Vector3(), b = new T.Vector3(), up = new T.Vector3(), dir = new T.Vector3()
  const at = (out: T.Vector3, along?: T.Vector3, by = 0) => {
    dir.copy(n)
    if (along) dir.addScaledVector(along, by)
    dir.normalize()
    return out.copy(dir).multiplyScalar(reach(dir)).multiply(squash)
  }
  // Slide corners that nearly touch an edge onto it, or it would come out
  // as a row of teeth.
  const spacing = 1.107 / (detail + 1), across = new T.Vector3()
  const toEdge = () => {
    let first = cuts[0], second = cuts[0], near = Infinity, next = Infinity
    for (const cut of cuts) {
      const r = cut.d / Math.max(0.12, n.dot(cut.n))
      if (r < near) {
        second = first
        next = near
        first = cut
        near = r
      } else if (r < next) {
        second = cut
        next = r
      }
    }
    if (next === Infinity) return
    across.copy(first.n).divideScalar(first.d).addScaledVector(second.n, -1 / second.d).normalize()
    const off = n.dot(across)
    if (Math.abs(off) < 0.43 * spacing) n.addScaledVector(across, -off).normalize()
  }
  const q = new T.Vector3(), a = new T.Vector3(), c = new T.Vector3(), d = new T.Vector3()
  // Six triangles meet at each corner. Work it out once.
  const done = new Map<string, number>()
  for (let i = 0; i < p.count; i++) {
    n.fromBufferAttribute(p, i).normalize()
    const key = `${Math.round(n.x * 1e4)},${Math.round(n.y * 1e4)},${Math.round(n.z * 1e4)}`
    const same = done.get(key)
    if (same !== undefined) {
      p.setXYZ(i, p.getX(same), p.getY(same), p.getZ(same))
      normal.setXYZ(i, normal.getX(same), normal.getY(same), normal.getZ(same))
      continue
    }
    done.set(key, i)
    toEdge()
    t.crossVectors(n, up.set(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0)).normalize()
    b.crossVectors(n, t)
    const e = 0.035
    const du = at(a, t, e).sub(at(q, t, -e)), dv = at(c, b, e).sub(at(d, b, -e))
    const face = du.cross(dv).normalize()
    if (face.dot(n) < 0) face.negate()
    normal.setXYZ(i, face.x, face.y, face.z)
    at(q)
    p.setXYZ(i, q.x, q.y, q.z)
  }
  geometry.computeBoundingSphere()
  return geometry
}

/** Shapes of block that still hold in a wall. One set serves every kind, stretched to its joints. */
export const heldShapes = 4
/**
 * A corner of a wall that has begun to come apart: a few blocks still stacked as they grew,
 * each parted from the next along a joint and slid a little, with the corners knocked off.
 * Unlike fallen rock nothing has rounded it, so the faces are flat and the edges sharp.
 */
export function heldBlock(shape: number) {
  const rng = random(7109 + shape * 1187), points: number[] = []
  const v = new T.Vector3(), chips: Cut[] = []
  // Each course of blocks is set back from the one under it, or juts past it.
  let foot = -0.62
  for (let k = 0; k < 3; k++) {
    const size = new T.Vector3(0.75 + 0.5 * rng(), k === 1 ? 0.55 : 0.3 + 0.2 * rng(), 0.7 + 0.5 * rng())
    const middle = new T.Vector3((rng() - 0.5) * 0.5, foot + size.y / 2, (rng() - 0.5) * 0.5)
    foot += size.y - 0.01
    const yaw = (rng() - 0.5) * 0.12
    chips.length = 0
    for (let c = 0; c < 4; c++) {
      const n = new T.Vector3(rng() < 0.5 ? -1 : 1, (rng() - 0.3) * 1.2, rng() < 0.5 ? -1 : 1)
      n.x *= 0.4 + rng()
      n.normalize()
      const corner = (Math.abs(n.x) * size.x + Math.abs(n.y) * size.y + Math.abs(n.z) * size.z) / 2
      chips.push({ n, d: corner * (0.66 + 0.24 * rng()) })
    }
    const box = new T.BoxGeometry(size.x, size.y, size.z, 3, 2, 3).toNonIndexed(), p = box.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i)
      for (const { n, d } of chips) v.addScaledVector(n, -Math.max(0, v.dot(n) - d))
      v.applyAxisAngle(up, yaw).add(middle)
      points.push(v.x, v.y, v.z)
    }
    box.dispose()
  }
  const geometry = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

// The same shapes baked into a plot's shared batch, for boulders and broken
// pieces that belong to one plot and need no instance of their own.
const templates = new Map<string, T.BufferGeometry>()
function template(kind: Rock, shape: number, detail: number) {
  const key = `${kind}:${shape}:${detail}`
  let g = templates.get(key)
  if (!g) templates.set(key, (g = mergeVertices(fracturedRock(kind, shape, detail), 1e-3)))
  return g
}

// What a shape stands on: the outer edge of its underside, all the way round.
type Underside = { feet: Float32Array; top: number; height: number }
const undersides = new Map<number, Underside>()
const sectors = 16
function underside(kind: Rock, shape: number, detail: number) {
  const key = (kind * shapes + shape) * 8 + detail
  let under = undersides.get(key)
  if (under) return under
  const p = fracturedRock(kind, shape, detail).getAttribute('position'), best = new Array(sectors).fill(Infinity)
  const lowest: number[][] = []
  let top = -Infinity, bottom = Infinity
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    top = Math.max(top, y)
    bottom = Math.min(bottom, y)
    const k = Math.min(sectors - 1, Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * sectors))
    const low = y - 0.15 * Math.hypot(x, z)
    if (low >= best[k]) continue
    best[k] = low
    lowest[k] = [x, y, z]
  }
  undersides.set(key, (under = { feet: Float32Array.from(lowest.flat()), top, height: top - bottom }))
  return under
}

/** Rock wider than a metre gets the ground under it measured with care. */
export const large = 0.5

const up = new T.Vector3(0, 1, 0), normal = new T.Vector3(), foot = new T.Vector3(), scale = new T.Vector3()
const turn = new T.Quaternion(), tilt = new T.Quaternion(), euler = new T.Euler()

// The face of a cliff is drawn standing out from the land (cliffFace), over
// the ground at its foot. Whatever lies there would end up inside it.
const cliffs = 1.1, standing = 7
function underCliff(x: number, z: number, y: number, ux: number, uz: number, size: number) {
  const rise = (s: number) => surveyAltitude(x + ux * s, z + uz * s)
  if (rise(standing) - y < 0.6 * standing) return false
  for (const s of [2, 4, standing]) {
    const h = rise(s), slope = (rise(s + 4) - rise(s - 4)) / 8 + 0.1
    if (slope > cliffs && smooth(cliffs, 1.75, slope) * standsOut(x + ux * s, h, z + uz * s) + size > s - 0.5) return true
  }
  return false
}

let gx = 0, gz = 0
/** Rise over run across a place, leaving its direction in gx and gz. */
function lean(x: number, z: number, reach: number) {
  gx = (surveyAltitude(x + reach, z) - surveyAltitude(x - reach, z)) / (2 * reach)
  gz = (surveyAltitude(x, z + reach) - surveyAltitude(x, z - reach)) / (2 * reach)
  return Math.hypot(gx, gz)
}

export type Lie = { matrix: T.Matrix4; turn: T.Quaternion; ground: number }
/**
 * How a piece comes to rest, or nothing where it cannot. It lies on its flat
 * side along the slope and settles until no daylight is left under its edge.
 */
export function rest(
  kind: Rock, shape: number, detail: number, x: number, z: number, size: number,
  squat: number, yaw: number, pitch: number, roll: number,
): Lie | undefined {
  const ground = surveyAltitude(x, z)
  const slope = lean(x, z, 4)
  // Loose rock does not stay on a cliff, nor on the lip of one.
  if (slope > cliffs) return
  if (slope > 0.05 && underCliff(x, z, ground, gx / slope, gz / slope, size)) return
  if (size > large) for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
    if (lean(x + u * (size + 1), z + v * (size + 1), 4) > cliffs) return
  lean(x, z, 0.75 * size)
  // Small pieces lodge at odd angles. Big ones find their balance.
  const loose = looks[kind].tumble * (size > large ? 0.35 : 1)
  turn.setFromEuler(euler.set(pitch * loose, yaw, roll * loose, 'YXZ'))
  turn.premultiply(tilt.setFromUnitVectors(up, normal.set(-gx, 1, -gz).normalize()))
  scale.set(size, size * squat, size)
  const { feet, top, height } = underside(kind, shape, detail)
  let low = Infinity
  for (let k = 0; k < feet.length; k += 3) {
    foot.fromArray(feet, k).multiply(scale).applyQuaternion(turn)
    low = Math.min(low, surveyAltitude(x + foot.x, z + foot.z) - foot.y)
  }
  // A large one has worked itself in, and on a slope the ground has crept down against it.
  const y = low - Math.min(0.03, 0.1 * size) - size * smooth(0.4, 1, size) * (0.07 + 0.16 * smooth(0.2, 0.8, slope))
  // Too broken a place for it to settle: it would stand on its tips, or most
  // of it would vanish.
  if (y - ground > 0.88 * size) return
  if (y + top * size * squat - ground < 0.37 * height * size * squat) return
  return { matrix: new T.Matrix4().compose(new T.Vector3(x, y, z), turn, scale), turn: turn.clone(), ground }
}

const point = new T.Vector3()
export function brokenStone(out: Sink, rng: () => number, x: number, z: number, radius: number) {
  const kind = rockKind(x, z), shape = Math.floor(rng() * shapes), detail = radius < 0.5 ? 1 : 2
  const g = template(kind, shape, detail)
  const yaw = rng() * 6.2832, squat = 0.8 + 0.35 * rng(), warm = rng(), value = 0.8 + 0.5 * rng()
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), index = g.getIndex()!
  if (out.fits && !out.fits(p.count, index.count / 3)) return 0
  if (!clearFootprint(x, z, radius) || !dryVertex(x, z)) return 0
  const lie = rest(kind, shape, detail, x, z, radius, squat, yaw, warm - 0.5, value - 1.05)
  if (!lie) return 0
  const [r, green, b] = looks[kind].tone
  out.color.setRGB(r * (0.19 + 0.05 * warm), green * (0.183 + 0.02 * warm), b * (0.176 - 0.012 * warm))
  let first = -1
  for (let i = 0; i < p.count; i++) {
    point.fromBufferAttribute(p, i).applyMatrix4(lie.matrix)
    normal.fromBufferAttribute(n, i).applyQuaternion(lie.turn)
    // The foot sits in shade and soil.
    const shade = clamp(0.36 + (1.3 * (point.y - lie.ground)) / radius, 0.3)
    const vertex = out.vertex(point.x, point.y, point.z, value * shade, -1, 2 * radius, normal.x, normal.y, normal.z)
    if (first < 0) first = vertex
  }
  for (let i = 0; i < index.count; i++) out.indices.push(first + index.getX(i))
  return p.count
}
