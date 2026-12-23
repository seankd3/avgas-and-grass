import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { altitude, noise, random } from '../../land'
import { clearFootprint, dryVertex } from './footprint'
import type { Sink } from './stone'

export const shapes = 5

// Cut a ball with random planes. Where two cuts meet the edge stays sharp
// but slightly rounded, as frost leaves it, and the faces stay nearly flat.
export function fracturedRock(seed: number, detail: number) {
  const rng = random(seed)
  const cuts = Array.from({ length: 11 }, (_, k) => {
    const y = 1 - (2 * (k + 0.5)) / 11, a = k * 2.39996 + rng() * 0.9
    const r = Math.sqrt(1 - y * y)
    const n = new T.Vector3(r * Math.cos(a), y + (rng() - 0.5) * 0.4, r * Math.sin(a)).normalize()
    return { n, d: 0.56 + 0.36 * rng() }
  })
  const squash = new T.Vector3(1, 0.62 + 0.24 * rng(), 0.72 + 0.26 * rng())
  const phase = rng() * 50
  const reach = (n: T.Vector3) => {
    // A smooth minimum over the planes, plus weathering across the faces.
    let sum = 0
    for (const cut of cuts) sum += Math.exp((-26 * cut.d) / Math.max(0.12, n.dot(cut.n)))
    const wear = noise(n.x * 3.1 + phase, n.y * 3.1 + n.z * 2.3) - 0.5 +
      0.5 * (noise(n.z * 7.3 - phase, n.x * 6.7 + n.y * 5.9) - 0.5)
    return -Math.log(sum) / 26 + 0.085 * wear
  }
  const geometry = new T.IcosahedronGeometry(1, detail)
  geometry.deleteAttribute('uv')
  const p = geometry.getAttribute('position'), normal = geometry.getAttribute('normal')
  const n = new T.Vector3(), t = new T.Vector3(), b = new T.Vector3(), up = new T.Vector3()
  const at = (dir: T.Vector3) => dir.clone().normalize().multiplyScalar(reach(dir.clone().normalize())).multiply(squash)
  for (let i = 0; i < p.count; i++) {
    n.fromBufferAttribute(p, i).normalize()
    t.crossVectors(n, up.set(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0)).normalize()
    b.crossVectors(n, t)
    const e = 0.035
    const du = at(n.clone().addScaledVector(t, e)).sub(at(n.clone().addScaledVector(t, -e)))
    const dv = at(n.clone().addScaledVector(b, e)).sub(at(n.clone().addScaledVector(b, -e)))
    const face = du.cross(dv).normalize()
    if (face.dot(n) < 0) face.negate()
    normal.setXYZ(i, face.x, face.y, face.z)
    const q = at(n)
    p.setXYZ(i, q.x, q.y, q.z)
  }
  geometry.computeBoundingSphere()
  return geometry
}

// The same shapes baked into a plot's shared batch, for boulders and broken
// pieces that belong to one plot and need no instance of their own.
const templates = new Map<string, T.BufferGeometry>()
function template(shape: number, detail: number) {
  const key = `${shape}:${detail}`
  let g = templates.get(key)
  if (!g) templates.set(key, (g = mergeVertices(fracturedRock(4021 + shape * 977, detail), 1e-3)))
  return g
}

// Height of a rock's centre. The lowest ground around its rim decides, so
// the downhill side never shows daylight.
export function seatOf(x: number, z: number, radius: number) {
  const y = altitude(x, z)
  let low = y
  for (let k = 0; k < 8; k++)
    low = Math.min(low, altitude(x + 0.8 * radius * Math.cos(k * 0.7854), z + 0.8 * radius * Math.sin(k * 0.7854)))
  return Math.max(low, y - 1.1 * radius) + 0.08 * radius
}

export function brokenStone(out: Sink, rng: () => number, x: number, z: number, radius: number) {
  const g = template(Math.floor(rng() * shapes), radius < 0.5 ? 1 : 2)
  const yaw = rng() * 6.2832, squat = 0.8 + 0.35 * rng(), warm = rng(), value = 0.8 + 0.5 * rng()
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), index = g.getIndex()!
  if (out.fits && !out.fits(p.count, index.count / 3)) return 0
  if (!clearFootprint(x, z, radius) || !dryVertex(x, z)) return 0
  // Rock rolls off ground that falls away by more than its own height.
  if (seatOf(x, z, radius) < altitude(x, z) - 0.95 * radius) return 0
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const seat = seatOf(x, z, radius)
  out.color.setRGB(0.19 + 0.05 * warm, 0.183 + 0.02 * warm, 0.176 - 0.012 * warm)
  let first = -1
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * radius, v = p.getZ(i) * radius, y = p.getY(i) * radius * squat
    // The foot sits in shade and soil.
    const foot = Math.min(1, Math.max(0.3, 0.42 + (1.3 * (y + 0.14 * radius)) / radius))
    const vertex = out.vertex(x + u * c - v * s, seat + y, z + u * s + v * c, value * foot, -1, 2 * radius,
      n.getX(i) * c - n.getZ(i) * s, n.getY(i), n.getX(i) * s + n.getZ(i) * c)
    if (first < 0) first = vertex
  }
  for (let i = 0; i < index.count; i++) out.indices.push(first + index.getX(i))
  return p.count
}
