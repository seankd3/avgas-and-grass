import { datum, surfaces } from '../sim/parts/n72ak'
import { DEG, IN } from '../sim/parts/units'
import type { Point } from './skin'
import { smooth } from '../land'

// Mesh, lights, wing-root plumbing and walkaround targets use aircraft
// coordinates (+Z aft). The straight leading edge is station zero.
const wing = surfaces.find((s) => s.kind === 'wing')!
export const leadingZ = -datum.forward
export const chord = wing.chord * IN
export const span = wing.span * IN
export const round = wing.round * IN
export const tipStart = span - round
export const dihedral = Math.tan(wing.dihedral * DEG)
export const hingeZ = leadingZ + chord * (1 - wing.controls[0].share)
export const tipZ = leadingZ + 0.42 * chord
export const sightZ = leadingZ + 0.552

// USA-35B ordinates, upper and lower, from the local reference section.
// Densely sampled at the rolled nose. Interpolate in sqrt(x) there so the
// tangent follows the leading edge all the way to the bottom skin.
const usa35b = [
  [0, 0, 0],
  [0.0125, 0.0239, -0.0173],
  [0.025, 0.0335, -0.0213],
  [0.05, 0.0476, -0.0248],
  [0.075, 0.0589, -0.0262],
  [0.1, 0.0669, -0.0269],
  [0.15, 0.078, -0.0276],
  [0.2, 0.0852, -0.027],
  [0.3, 0.09, -0.0261],
  [0.4, 0.0866, -0.025],
  [0.5, 0.0757, -0.0237],
  [0.6, 0.0605, -0.0231],
  [0.7, 0.0432, -0.0234],
  [0.8, 0.0226, -0.0241],
  [0.9, -0.0004, -0.0256],
  [0.95, -0.0126, -0.0264],
  [1, -0.0251, -0.0276],
]
function ordinate(t: number, side: number) {
  const i = usa35b.findIndex((row) => row[0] >= t)
  if (i === 0) return 0
  const a = usa35b[i - 1],
    b = usa35b[i],
    j = side > 0 ? 1 : 2
  const u = (t - a[0]) / (b[0] - a[0])
  return a[j] + (b[j] - a[j]) * (i === 1 ? Math.sqrt(u) : u)
}
export function section(x: number, t: number, side: number, fabric = true) {
  t = Math.max(0, Math.min(t, 1))
  const tip = Math.max(0, (x - tipStart) / round)
  const taper = Math.sqrt(Math.max(0.0001, 1 - tip * tip))
  // Blend into the fixed windshield header at the cabin, leaving the
  // door jamb and the skylight in the fuselage frame.
  const root = (-0.56 - leadingZ) * Math.max(0, 1 - (x - 0.397) / 0.385) ** 2
  const z = leadingZ + root + (chord - root) * (0.42 + (t - 0.42) * taper)
  const rib = Math.sin((Math.PI * (x - 0.397)) / 0.31) ** 2
  const sag = fabric
    ? // Sheet metal wraps the nose back to the front spar. Only the cloth behind it sags.
      (0.006 * Math.sqrt(rib) - 0.0012 * (1 - rib) ** 5) * Math.sin(Math.PI * t) ** 0.65 * smooth(0.05, 0.26, t)
    : 0
  const y =
    datum.up + wing.root[1] * IN +
    dihedral * (x - 0.397) +
    taper * (chord * ordinate(t, side) - side * sag) -
    (1 - taper) * 0.038 * t
  return { y, z }
}

// Cross sections of the actual panels. Keep coatings on the facets
// between the sampled points, even at the tight turn around the nose.
export const hingeRadius = .043, noseZ = hingeZ - hingeRadius, sparZ = noseZ - .012
export type Panel = 'wing' | 'end' | 'control'
export const sparStart = .56, sparEnd = 4.7
export const panelSteps = (part: Panel) => part === 'control' ? 14 : 22
export function panelChord(x: number, i: number, part: Panel) {
  const leading = section(x, 0, 1).z
  const length = section(x, 1, 1).z - leading
  const count = panelSteps(part)
  const f = 0.5 - 0.5 * Math.cos((i * Math.PI) / count)
  const start = part === 'control' ? (noseZ - leading) / length : 0
  const end = part === 'wing' ? (sparZ - leading) / length : 1
  return start + (end - start) * f
}

export function leadingSkin(x: number, across: number) {
  const face = across <= 0 ? 1 : -1
  const part = x < sparStart || x > sparEnd ? 'end' : 'wing'
  const t = 3 * Math.abs(across), i = Math.floor(t)
  const a = section(x, panelChord(x, i, part), face)
  const b = section(x, panelChord(x, i + 1, part), face)
  return { y: a.y + (b.y - a.y) * (t - i), z: a.z + (b.z - a.z) * (t - i) }
}

const neck = { x: 1.13, t: 0.29 }
export const cap = { ...neck, ...section(neck.x, neck.t, 1, false) }

export function liftStruts(s: number) {
  const anchor: Point = [s * 0.379, -0.34, -0.395]
  return [0.165, 0.68].map((t) => {
    const { y, z } = section(3.61, t, -1)
    const end: Point = [s * 3.61, y, z]
    return { t, anchor, end }
  })
}
