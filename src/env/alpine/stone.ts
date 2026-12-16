import type * as T from 'three'
import { smooth } from '../../land'
import { clearFootprint, dryVertex } from './footprint'

export type Sink = {
  color: T.Color
  vertex(x: number, y: number, z: number, value: number): number
  indices: number[]
  fits?(vertices: number, triangles: number): boolean
}
export type Stone = 'slab' | 'wedge' | 'chip' | 'cobble' | 'boulder' | 'rib'
type Point = [number, number, number]

// Baked south-south-west afternoon light, softened for overcast.
export function shade(nx: number, ny: number, nz: number) {
  const d = -0.3 * nx + 0.47 * ny + 0.83 * nz
  return 0.55 + 0.38 * Math.max(-0.4, d) + 0.22 * Math.max(0, ny)
}

// A split slab has two long parallel faces with independently sheared
// ends. The re-entrant joint on a large rib interrupts both face and cap.
function fracture(rng: () => number, rib: boolean) {
  const corners = [[-1, -0.3 - 0.6 * rng()], [-0.7 + rng() * 0.6, -1], [0.65 + 0.35 * rng(), -1],
    [1, 0.1 + 0.6 * rng()], [0.42 + 0.48 * rng(), 1], [-0.8 - 0.2 * rng(), 1]]
  if (rib) {
    const seam = (rng() - 0.5) * 0.22
    corners.splice(5, 0, [seam + 0.18, 1], [seam, 0.55], [seam - 0.11, 1])
  }
  return corners
}

export function block(
  out: Sink,
  rng: () => number,
  x: number,
  z: number,
  ground: (x: number, z: number) => number,
  kind: Stone,
  size: number,
  angle: number,
  stone: readonly [number, number, number],
) {
  const rib = kind === 'rib', round = kind === 'cobble'
  const bevel = rib || (kind === 'boulder' && size >= 1.1)
  const flat = kind === 'slab' || kind === 'wedge'
  const width = (rib ? 0.34 : flat ? 0.44 : round ? 0.67 : 0.55) + rng() * 0.25
  const height = size * ((rib ? 0.41 : round ? 0.17 : flat ? 0.23 : 0.36) + rng() * (round ? 0.1 : 0.21))
  const sides = round ? (size > 0.7 ? 8 : 6) : 4
  const corners = round || kind === 'chip'
    ? Array.from({ length: sides }, (_, i) => {
        const t = (i + (round ? 0 : rng() * 0.36)) * 2 * Math.PI / sides
        return [Math.cos(t), Math.sin(t)]
      })
    : fracture(rng, rib)
  const n = corners.length
  if (out.fits && !out.fits(round ? 1 + 5 * n : (bevel ? 11 : 7) * n, (bevel ? 5 : 3) * n)) return 0
  const ca = Math.cos(angle), sa = Math.sin(angle)
  const project = (a: number, b: number, y: number): Point => [
    Math.fround(x + (a * ca - b * sa * width) * size / 2),
    y,
    Math.fround(z + (a * sa + b * ca * width) * size / 2),
  ]
  const base: Point[] = [], shoulder: Point[] = [], rim: Point[] = []
  const radius = size / 2 * (round || kind === 'chip' ? 1 : Math.hypot(1, width))
  if (!clearFootprint(x, z, radius) || !dryVertex(x, z)) return 0
  const center = ground(x, z)
  let floor = center
  const tilt = (rng() < 0.5 ? -1 : 1) * (flat ? 0.45 : round ? 0.04 : 0.22)
  const dip = (rng() - 0.5) * 0.33
  const bury = 0.12 + height * (rib ? 0.55 : 0.32)
  const inset = round ? 0.76 : bevel ? 0.68 + 0.16 * rng() : 0.83 + 0.12 * rng()
  // A common inclined cleavage plane cuts across the slope. Uphill faces
  // die back into the hill while the downhill buttress stands proud.
  const cap = center + height * (flat ? 0.62 : round ? 0.65 : 0.85)
  const apex = project(0, 0, cap + height * (round ? 0.35 : flat ? 0.02 : 0.14))
  for (const [a, b] of corners) {
    const foot = project(a, b, 0)
    if (!dryVertex(foot[0], foot[2])) return 0
    foot[1] = ground(foot[0], foot[2])
    floor = Math.min(floor, foot[1])
    base.push(foot)
    const lid = project(a * inset, b * inset, cap + height * (a * tilt + b * dip))
    if (!dryVertex(lid[0], lid[2])) return 0
    if (!rib) lid[1] = Math.max(lid[1], ground(lid[0], lid[2]) + height * 0.08)
    rim.push(lid)
    if (bevel) {
      const edge = project(a * 0.96, b * 0.96, lid[1] - height * (0.18 + 0.32 * rng()))
      if (!dryVertex(edge[0], edge[2])) return 0
      if (!rib) edge[1] = Math.max(edge[1], ground(edge[0], edge[2]) + height * 0.04)
      shoulder.push(edge)
    }
  }

  // Sink the uphill corners as well, so an edge spanning a gully cannot
  // interpolate up through the surface between its two buried endpoints.
  for (const p of base) p[1] = Math.min(p[1], floor + height * 0.4) - bury

  const [r, g, b] = stone
  // Water-worn ellipsoids share the crown ring and interpolate light around
  // the perimeter. The split stone below instead duplicates sharp edges.
  if (round) {
    out.color.setRGB(r, g, b)
    const top = out.vertex(...apex, shade(0, 1, 0))
    const light = corners.map(([u, v]) => shade(0.8 * (u * ca - v * sa), 0.6, 0.8 * (u * sa + v * ca)))
    const ring = rim.map((p, k) => out.vertex(...p, light[k]))
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      out.indices.push(top, ring[j], ring[k])
      const i = out.vertex(...base[j], light[j] * 0.16)
      out.vertex(...base[k], light[k] * 0.16)
      out.vertex(...rim[k], light[k])
      out.vertex(...rim[j], light[j])
      out.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    return n
  }

  const lichen = smooth(850, 320, center) * rng() * 0.52
  const snow = smooth(855, 952, center) * (0.55 + rng() * 0.4)
  const joint = (p: Point) => rib && (p === rim[6] || p === shoulder[6]) ? 0.48 : 1
  function face(p: Point, q: Point, s: Point, t?: Point, skirt = false) {
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2]
    const vx = s[0] - p[0], vy = s[1] - p[1], vz = s[2] - p[2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const m = Math.hypot(nx, ny, nz) || 1
    const light = shade(nx / m, ny / m, nz / m)
    const top = skirt ? 0 : smooth(0.52, 0.94, ny / m)
    const moss = top * lichen, frost = top * snow
    const fresh = skirt ? 0.22 : 0
    out.color.setRGB(
      r + (0.095 - r) * (moss + fresh) + (0.71 - r) * frost,
      g + (0.13 - g) * moss + (0.09 - g) * fresh + (0.78 - g) * frost,
      b + (0.053 - b) * moss + (0.1 - b) * fresh + (0.86 - b) * frost,
    )
    const i = out.vertex(...p, light * (skirt ? 0.14 : joint(p)))
    out.vertex(...q, light * (skirt ? 0.14 : joint(q)))
    out.vertex(...s, light * joint(s))
    out.indices.push(i, i + 1, i + 2)
    if (t) {
      out.vertex(...t, light * joint(t))
      out.indices.push(i, i + 2, i + 3)
    }
  }
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    face(apex, rim[j], rim[k])
    if (bevel) face(shoulder[j], shoulder[k], rim[k], rim[j])
  }
  const upper = bevel ? shoulder : rim
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    face(base[j], base[k], upper[k], upper[j], true)
  }
  return n
}
