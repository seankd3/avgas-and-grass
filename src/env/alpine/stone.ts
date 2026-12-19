import type * as T from 'three'
import { random, smooth } from '../../land'
import { clearFootprint, dryVertex } from './footprint'

export type Sink = {
  color: T.Color
  vertex(x: number, y: number, z: number, value: number, u?: number, v?: number): number
  indices: number[]
  fits?(vertices: number, triangles: number): boolean
}
export type Stone = 'slab' | 'shingle' | 'wedge' | 'chip' | 'cobble' | 'boulder' | 'rib'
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
  const erratic = kind === 'boulder' && size >= 1.1
  const bevel = rib || erratic
  const shingle = kind === 'shingle'
  const flat = kind === 'slab' || kind === 'wedge' || shingle
  // Local erosion must not spend the plot's next draw. In particular, a
  // chipped corner cannot move the next piece of stranded wood on a bar.
  const shape = random(Math.imul(Math.round(x * 100), 27653) ^ Math.imul(Math.round(z * 100), 46171))
  const width = (rib ? 0.34 : flat ? 0.44 : round ? 0.52 : 0.55) + rng() * (round ? 0.44 : 0.25)
  const height = size * (shingle ? 0.16 + 0.14 * rng() : round ? 0.15 + 0.16 * rng() :
    flat ? 0.19 + 0.19 * rng() : (rib ? 0.41 : 0.31) + 0.28 * rng())
  // The current knocks the corners off thin shingle before it rounds
  // the faces. Keep the six draws and the footprint of the parent slab.
  const sides = round ? (size > 0.7 ? 8 : 6) : shingle || erratic ? 6 : 4
  const corners = round || shingle || erratic || kind === 'chip'
    ? Array.from({ length: sides }, (_, i) => {
        if (erratic) {
          // One draw per sector, in place of the six split-slab corners.
          const t = (i - 0.5 + (rng() - 0.5) * 0.16) * 2 * Math.PI / sides
          return [Math.cos(t), Math.sin(t)]
        }
        const t = (i + (round ? (shape() - 0.5) * 0.3 : rng() * 0.36)) * 2 * Math.PI / sides
        const radius = 1 - shape() * (round ? 0.12 : 0.27)
        return [Math.cos(t) * radius, Math.sin(t) * radius]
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
  const tilt = (rng() < 0.5 ? -1 : 1) * (kind === 'wedge' ? 0.46 : flat ? 0.30 : round ? 0.07 : 0.23)
  const dip = (rng() - 0.5) * (round ? 0.21 : 0.33)
  const bury = 0.12 + height * (rib ? 0.55 : 0.32)
  const inset = round ? 0.64 + 0.16 * shape() : shingle ? 0.62 + 0.20 * rng() :
    bevel ? 0.68 + 0.16 * rng() : 0.83 + 0.12 * rng()
  // Shift the crest toward one end of the stone. A shallow cleavage
  // plane continues through the crest on shingle, with a steeper broken
  // edge on wedges and a pitched roof on the larger glacial erratics.
  const peakU = rib ? 0 : (shape() - 0.5) * 0.39
  const peakV = rib ? 0 : (shape() - 0.5) * 0.28
  const ridge = flat ? 0.65 : 0.95 + 0.13 * shape()
  const flank = flat ? (kind === 'wedge' ? 0.14 : 0.035) : 0.12 + 0.23 * shape()
  const apex = project(peakU, peakV, 0)
  if (!dryVertex(apex[0], apex[2])) return 0
  // Measure the displaced crest at its actual seat on an inclined bank.
  const center = ground(apex[0], apex[2])
  let floor = center
  apex[1] = center + height * (ridge + peakU * tilt + peakV * dip)
  for (const [u, v] of corners) {
    const wear = erratic ? 0.87 + 0.13 * shape() : rib || flat || round ? 1 : 0.78 + 0.22 * shape()
    const a = u * wear, b = v * wear
    const foot = project(a, b, 0)
    if (!dryVertex(foot[0], foot[2])) return 0
    foot[1] = ground(foot[0], foot[2])
    floor = Math.min(floor, foot[1])
    base.push(foot)
    if (erratic) {
      // Ice rolls the block onto successive edges. Stagger the widest
      // shoulder between the feet, then roll the crown further round.
      // This breaks the long parallel bevels without adding a ring.
      const turn = 0.37 + 0.2 * shape()
      const c = Math.cos(turn), s = Math.sin(turn)
      const belly = 0.88 + 0.16 * shape()
      const ex = (u * c - v * s) * belly, ez = (u * s + v * c) * belly
      const rise = 0.27 + 0.25 * rng() + 0.42 * (ex * tilt + ez * dip)
      const edge = project(ex, ez, center + height * rise)
      if (!dryVertex(edge[0], edge[2])) return 0
      edge[1] = Math.max(edge[1], ground(edge[0], edge[2]) + height * 0.04)
      shoulder.push(edge)

      // A weathered dome flattens toward the displaced crest. Vary its
      // radius by sector so one flank can be chipped much deeper.
      const roll = turn + 0.35 + 0.29 * shape()
      const rc = Math.cos(roll), rs = Math.sin(roll)
      const reach = inset * (0.62 + 0.27 * shape())
      const lx = (u * rc - v * rs) * reach + 0.34 * peakU
      const lz = (u * rs + v * rc) * reach + 0.34 * peakV
      const lift = ridge - 0.66 * reach * reach + 0.72 * (lx * tilt + lz * dip)
      const lid = project(lx, lz, center + height * lift)
      if (!dryVertex(lid[0], lid[2])) return 0
      lid[1] = Math.max(lid[1], ground(lid[0], lid[2]) + height * 0.08)
      rim.push(lid)
      continue
    }
    const taper = inset * (rib ? 1 : 1 - shape() * (flat ? 0.06 : 0.18))
    const fall = flank * Math.abs(b - peakV)
    const lift = height * (ridge - fall + taper * (a * tilt + b * dip))
    const lid = project(a * taper, b * taper, center + lift)
    if (!dryVertex(lid[0], lid[2])) return 0
    if (!rib) {
      const surface = ground(lid[0], lid[2])
      // Water-worn stones follow the bed. A broader shoulder leaves
      // less of the ellipsoid above it, rounding the silhouette.
      if (round) lid[1] = surface + height * (Math.sqrt(1 - taper * taper) + a * tilt + b * dip)
      else if (shingle) lid[1] = surface + lift
      else lid[1] = Math.max(lid[1], surface + height * 0.08)
    }
    rim.push(lid)
    if (rib) {
      const edge = project(a * 0.96, b * 0.96, lid[1] - height * (0.18 + 0.32 * rng()))
      if (!dryVertex(edge[0], edge[2])) return 0
      shoulder.push(edge)
    }
  }

  // Sink the uphill corners as well, so an edge spanning a gully cannot
  // interpolate up through the surface between its two buried endpoints.
  for (const p of base) p[1] = Math.min(p[1], floor + height * 0.4) - bury

  const [r, g, b] = stone
  // Negative U routes these vertices to the rock shader. Signed V is the
  // span in metres, negative for rounded cobbles. Leave direct lighting
  // to the live sun, storing only weathering and occlusion in the colour.
  const span = round ? -size : size
  const emit = (p: Point, value: number) => out.vertex(p[0], p[1], p[2], value, -1, span)
  if (round) {
    out.color.setRGB(r, g, b)
    const top = emit(apex, 1)
    const light = rim.map(() => 0.75 + 0.13 * shape())
    const ring = rim.map((p, k) => emit(p, light[k]))
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n
      out.indices.push(top, ring[j], ring[k])
      const i = emit(base[j], light[j] * 0.16)
      emit(base[k], light[k] * 0.16)
      emit(rim[k], light[k])
      emit(rim[j], light[j])
      out.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    return n
  }

  // Broad staining only. The close material resolves individual colonies.
  const lichen = smooth(850, 320, center) * rng() * (shingle ? 0 : 0.24)
  const snow = smooth(855, 952, center) * (0.55 + rng() * 0.4)
  const joint = (p: Point) => rib && (p === rim[6] || p === shoulder[6]) ? 0.48 : 1
  function face(p: Point, q: Point, s: Point, t?: Point, skirt = false) {
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2]
    const vx = s[0] - p[0], vy = s[1] - p[1], vz = s[2] - p[2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const m = Math.hypot(nx, ny, nz) || 1
    const top = skirt ? 0 : smooth(0.52, 0.94, ny / m)
    const light = 0.79 + 0.21 * top
    const moss = top * lichen, frost = top * snow
    const fresh = skirt ? 0.22 : 0
    out.color.setRGB(
      r + (0.095 - r) * (moss + fresh) + (0.71 - r) * frost,
      g + (0.13 - g) * moss + (0.09 - g) * fresh + (0.78 - g) * frost,
      b + (0.053 - b) * moss + (0.1 - b) * fresh + (0.86 - b) * frost,
    )
    const i = emit(p, light * (skirt ? 0.14 : joint(p)))
    emit(q, light * (skirt ? 0.14 : joint(q)))
    emit(s, light * joint(s))
    out.indices.push(i, i + 1, i + 2)
    if (t) {
      emit(t, light * joint(t))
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
