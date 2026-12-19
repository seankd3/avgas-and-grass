import * as T from 'three'
import { mesh } from '../shapes'
import { loft, type Point } from './skin'

// Spanwise sections in aircraft coordinates. A rib and the fabric between it
// and its neighbour use the same parameter as the stitching in the paint.
type Feather = 'fin' | 'rudder' | 'stabilizer' | 'elevator'
// Span and chord stations from PA-18 drawings 12769, 12770, 40592 and
// 40622. Locate the outlines at the sim's existing rear spar and fin post.
// The balance horns start with a transverse rib, ahead of the hinge line.
const inch = 0.0254
const foot = -0.108
const crown = 53.5 - Math.sqrt(100 - 1.375 ** 2)
const spans = {
  stabilizer: [0.045, 0.128, 0.389, 0.732, 1.075, 1.326],
  elevator: [0.101, 0.392, 0.735, 1.078, 52.9375 * inch, 62.9375 * inch],
  fin: [0.128, 0.37, 0.534, 0.737, 0.934],
  rudder: [0, 7.5, 18.5, 30, 41.75, crown + 10].map((h) => foot + h * inch),
}
const elevatorBow = [
  [0, 0],
  [4.1875, 7.6875],
  [6.375, 11.6875],
  [10.0625, 15.6875],
  [15.4375, 17.8125],
  [22.1875, 18.5625],
  [28.9375, 18.0625],
  [35.6875, 16.75],
  [42.4375, 15],
  [47.8125, 13.25],
  [52.9375, 11.1875],
  [57.9375, 8.1],
  [60.875, 4.6],
  [62, 2.1],
  [62.9375, -1.5],
]
const horn = [
  [52.9375, 14.375],
  [57.9375, 11.125],
  [60.875, 8],
  [62, 6],
  [62.9375, 1.5],
]
const rudderBow = [
  [0, 0],
  [1, 8.8],
  [3, 14],
  [7.5, 18.25],
  [14, 20.25],
  [18.5, 19.75],
  [30, 17],
  [41.75, 12.125],
  [48, 7.603],
]
function along(points: number[][], r: number) {
  // Cubic Hermite interpolation keeps the outer bows smooth through
  // measured stations and levels off at the widest part of each arc.
  const slope = (i: number) => (points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0])
  function tangent(i: number) {
    if (i === 0) return slope(0)
    if (i === points.length - 1) return slope(i - 1)
    const l = slope(i - 1),
      r = slope(i)
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r)
  }
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points[i - 1],
      [c, d] = points[i]
    if (r <= c) {
      const t = (r - a) / (c - a)
      return (
        T.MathUtils.lerp(b, d, t * t * (3 - 2 * t)) +
        (c - a) * t * (1 - t) * ((1 - t) * tangent(i - 1) - t * tangent(i))
      )
    }
  }
  return points[points.length - 1][1]
}
const saturate = (t: number) => T.MathUtils.clamp(t, 0, 1)
export function tailSection(part: Feather, r: number) {
  const post = 4.22 - 0.01 * (r - 0.135)
  switch (part) {
    case 'stabilizer': {
      const t = saturate((r - 0.254) / 1.072)
      return {
        nose: 3.355 + 0.325 * (0.235 * t + 0.765 * t * t),
        end: 4.015,
        depth: 0.043 - 0.011 * r,
      }
    }
    case 'elevator': {
      const x = r / inch
      const nose = 4.039 - (r >= spans.elevator[4] ? inch * along(horn, x) : 0)
      return {
        nose,
        end: 4.039 + inch * along(elevatorBow, x),
        depth: (0.031 - 0.005 * r) * Math.sqrt(saturate((62.9375 - x) / 3.1)),
      }
    }
    case 'fin': {
      // Dorsal fillet meets the upper longerons just aft of the carry handle.
      const base = saturate((r - 0.14) / 0.24)
      const nose = 3.59 - 0.49 * base + 0.73 * Math.sqrt(saturate((r - 0.38) / 0.555))
      return { nose, end: post - 0.012, depth: 0.049 - 0.018 * r }
    }
    case 'rudder': {
      const h = (r - foot) / inch
      const arc = Math.sqrt(Math.max(0, 100 - (h - crown) ** 2))
      const forward = h < 48 ? 16 - (5.646 * (h - 41.75)) / 6.25 : 1.375 + arc
      const nose = post + 0.012 - (r >= spans.rudder[4] ? inch * forward : 0)
      // Leave room for the original tail lamp housing on the trailing bow.
      const back = h < 48 ? along(rudderBow, h) : arc - 1.375
      const end = post + 0.012 + inch * back - 0.026 * Math.exp(-(((r - 0.47) / 0.124) ** 2))
      return { nose, end, depth: 0.032 * Math.sqrt(saturate(Math.min(h, crown + 10 - h) / 3.9)) }
    }
  }
}

// Samples include the tangent points of both rolled tubes and the thin wire
// sewn into the trailing hem. The ribs also define the ends of each bay.
const section = [0, 0.008, 0.023, 0.058, 0.125, 0.245, 0.42, 0.62, 0.8, 0.92, 0.97, 0.989, 0.998, 1]
const fixed = [0, 0.35, 0.55, 0.76, 0.89, 0.98, 1, 0.95, 0.83, 0.69, 0.55, 0.39, 0.18, 0]
const moving = [0, 0.495, 0.749, 0.942, 1, 0.939, 0.79, 0.57, 0.353, 0.202, 0.152, 0.178, 0.106, 0]

export function feather(parent: T.Group, paint: T.Material, part: Feather, side = 1) {
  const vertical = part === 'fin' || part === 'rudder'
  const profile = part === 'rudder' || part === 'elevator' ? moving : fixed
  const ribs = spans[part]
  const stations: [number, number][] = []
  for (let i = 1; i < ribs.length; i++) {
    const outer = i === ribs.length - 1
    if (outer && profile === moving) {
      // At the horn the leading edge steps forward over the end of the
      // fixed surface. A narrow rolled edge closes the step on both sides.
      stations.push([ribs[i - 1] - 0.01, i - 1 - 0.033], [ribs[i - 1] - 0.003, i - 1 - 0.01])
    }
    for (const f of outer
      ? [0, 0.032, 0.09, 0.19, 0.29, 0.4, 0.51, 0.61, 0.71, 0.79, 0.86, 0.909, 0.95, 0.976, 0.991]
      : [0, 0.089, 0.305, 0.5, 0.695, 0.911]) {
      stations.push([T.MathUtils.lerp(ribs[i - 1], ribs[i], f), i - 1 + f])
    }
  }
  stations.push([ribs[ribs.length - 1], ribs.length - 1])
  const n = section.length - 1
  function sample(i: number, j: number, face: number): [...Point, number, number] {
    const [r, u] = stations[i]
    const { nose, end, depth } = tailSection(part, r)
    const t = section[j]
    // Fabric is pulled tight at the perimeter and slightly hollow in a bay.
    const tension = Math.sin(Math.PI * u) ** 2 * Math.sin(Math.PI * t) ** 0.55
    const height = depth * profile[j] * (1 - 0.186 * tension)
    const z = T.MathUtils.lerp(nose, end, t)
    const point: Point = vertical ? [face * height, r, z] : [side * r, 0.135 + face * height, z]
    return [...point, u, t]
  }
  const skin = loft(parent, paint, stations.length, 2 * n + 1, (i, j) => {
    const k = !vertical && side > 0 ? j : 2 * n - j
    return sample(i, Math.abs(k - n), k <= n ? 1 : -1)
  })
  // Root and tip ribs are exposed when the elevator and stabilizer move apart.
  // Orient outward for FrontSide rib fabric on both left/right planes and the vertical fin.
  const reverseCap = vertical || side < 0
  if (part === 'stabilizer' || part === 'fin')
    loft(parent, paint, n + 1, 2, (i, j) => sample(stations.length - 1, i, j ? -1 : 1), reverseCap)
  if (part !== 'rudder') loft(parent, paint, n + 1, 2, (i, j) => sample(0, i, j ? 1 : -1), reverseCap)
  return skin.geometry
}

// Project the original mountain badge onto both cambered sides. Reuse the
// exact skin vertices so the ink follows the fabric as it curves over a rib.
export function insignia(parent: T.Group, geometry: T.BufferGeometry, paint: T.Material) {
  const g = geometry.toNonIndexed()
  const { position, uv } = g.attributes
  let sign = 1
  for (let i = 0; i < position.count; i++) {
    if (i % 3 === 0)
      sign = position.getX(i) + position.getX(i + 1) + position.getX(i + 2) > 0 ? 1 : -1
    uv.setXY(
      i,
      0.5 - (sign * (position.getZ(i) - 4.396)) / 0.292,
      0.5 + (position.getY(i) - 0.743) / 0.292,
    )
  }
  // Only retain triangles touching the badge. The transparent portion of
  // an alpha-tested texture still incurs its full fragment cost.
  const indices: number[] = []
  for (let i = 0; i < position.count; i += 3) {
    const u = [uv.getX(i), uv.getX(i + 1), uv.getX(i + 2)]
    const v = [uv.getY(i), uv.getY(i + 1), uv.getY(i + 2)]
    if (Math.max(...u) >= 0 && Math.min(...u) <= 1 && Math.max(...v) >= 0 && Math.min(...v) <= 1)
      indices.push(i, i + 1, i + 2)
  }
  g.setIndex(indices)
  paint.polygonOffset = true
  paint.polygonOffsetFactor = -1
  paint.polygonOffsetUnits = -1
  paint.side = T.DoubleSide
  mesh(parent, g, paint)
}
