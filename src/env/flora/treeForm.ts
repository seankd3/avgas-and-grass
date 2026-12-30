import { random } from '../../land'

// The woody skeleton and branch stations of each tree prototype, in the
// prototype's unit space: y is height / tree height, x and z are crown
// diameters. The near mesh and every impostor projection are built from
// the same stations, so a silhouette survives the change of detail.
export type Kind = 'white' | 'black' | 'birch' | 'aspen' | 'poplar' | 'alder' | 'willow' | 'snag'
export type Point = [number, number, number]
// Tapered segments along a stem. The first `dark` segments take base bark.
export type Limb = { points: Point[]; radii: number[]; sides: number; dark: number }
export type Bough = {
  start: Point
  // Compass bearing of the bough, and its place in the crown from base to top.
  angle: number
  t: number
  length: number
  rise: number
  spread: number
  shade: number
  slump: number
  bare: boolean
  cone: boolean
  // Radius of the stem where the bough leaves it.
  girth: number
}
// A drawn branch, in crown widths along every axis. `at` is where on its
// parent it starts, as a share of the parent's points.
export type Wood = { points: Point[]; radius: number; at: number; angle: number }
// A peeling strip of bark on a stem surface.
export type Mark = { at: Point; out: Point; size: number }
export type Form = { limbs: Limb[]; boughs: Bough[]; marks: Mark[] }

const tau = Math.PI * 2
// The foot flares over its own short rings, so it meets the ground in a curve.
const rings = [-0.03, 0.012, 0.05, 0.16, 0.29, 0.45]
const widths = [1.8, 1.36, 1.17, 1.03, 0.92, 0.77]

function axis(lean: number, top: number, radius: number, tip: number, sides: number, dark: number, wobble = [0, 0, 0, 0, 0, 0, 0]): Limb {
  const ys = [...rings, top]
  return {
    points: ys.map((y, i) => [lean * y * y + wobble[i], y, 0] as Point),
    radii: [...widths, tip].map((w) => w * radius),
    sides,
    dark,
  }
}

// Growth, after the forks and shoots of Weber-Penn style trees: a child starts
// on the finished path of its parent and is never thicker than it. Units must
// be alike along every axis.
/** A point part of the way along a path, by its points rather than its length. */
export function sample(points: Point[], t: number): Point {
  const f = Math.min(1, Math.max(0, t)) * (points.length - 1)
  const i = Math.min(points.length - 2, Math.floor(f)), k = f - i
  return points[i].map((a, axis) => a + (points[i + 1][axis] - a) * k) as Point
}

/** The path of a limb that arches up and sways sideways on its way out. */
export function grow(from: Point, run: Point, segments: number, arch: number, sway: number, rng: () => number, even = true): Point[] {
  const signed = () => 2 * rng() - 1
  const length = Math.hypot(...run), flat = Math.hypot(run[0], run[2])
  const phase = signed() * Math.PI
  // A vertical limb has no sideways to sway to.
  const side: Point = flat > 1e-9 ? [-run[2] / flat, 0, run[0] / flat] : [0, 0, 0]
  const points = Array.from({ length: segments + 1 }, (_, i): Point => {
    const t = i / segments
    const drift = length * sway * .65 * (Math.sin(5 * t + phase) - Math.sin(phase))
    const jitter = i ? length * sway * .32 : 0
    const lift = [0, length * arch * Math.sin(Math.PI * t), 0]
    return from.map((a, axis) =>
      a + run[axis] * t + side[axis] * drift + lift[axis] + (axis === 1 ? .6 : 1) * jitter * signed()) as Point
  })
  if (!even) return points
  return points.map((p, i) => i && i < segments
    ? p.map((a, axis) => .48 * a + .26 * (points[i - 1][axis] + points[i + 1][axis])) as Point : p)
}

/** Radius part of the way along a branch, from the flare at its collar to a tip that never quite closes. */
export const taper = (radius: number, t: number) => radius * (1 + .28 * Math.exp(-15 * t)) * (.027 + .973 * (1 - t) ** .86)
/** Hold a child inside nine tenths of its parent, allowing for the flare at its collar. */
export const slimmer = (radius: number, parent: number) => Math.min(radius, .9 * parent / 1.28)

// Draw in whatever swayed out of the crown, but for the foot it grows from.
function within(points: Point[], edge = .49) {
  return points.map((p, i): Point => {
    const k = i ? Math.min(1, edge / Math.max(1e-9, Math.hypot(p[0], p[2]))) : 1
    return [p[0] * k, p[1], p[2] * k]
  })
}

const hardwoods = {
  birch: { forks: 3, lift: -.5 },
  aspen: { forks: 3, lift: .25 },
  poplar: { forks: 3, lift: .4 },
  alder: { forks: 1, lift: .2 },
  willow: { forks: 1, lift: -.1 },
}
/** The limb of one hardwood bough and the side branches that carry its leaves. */
export function limbs(b: Bough, kind: keyof typeof hardwoods, ratio: number, radius: number, wood: () => number) {
  const signed = () => 2 * wood() - 1
  const { forks, lift } = hardwoods[kind], shrub = forks < 3
  const from: Point = [b.start[0], b.start[1] / ratio, b.start[2]]
  const run: Point = [Math.cos(b.angle) * b.length, b.rise / ratio, Math.sin(b.angle) * b.length]
  // It climbs away from its fork, then levels out as it ages.
  const limb: Wood = {
    points: within(shrub ? grow(from, run, 1, 0, .03, wood) : grow(from, run, 2, .1 + .16 * wood(), .09, wood)),
    radius: slimmer(radius * (.17 + .09 * (1 - b.t)) * (shrub ? 1.85 : 1), b.girth),
    at: 0,
    angle: b.angle,
  }
  const span = Math.hypot(...run), first = wood() < .5 ? 0 : 1
  const twigs = Array.from({ length: forks }, (_, f): Wood => {
    // Older forks lower on the limb are longer and stand further out from it.
    const v = (f + .6 + .31 * signed()) / forks
    const at = .17 + .83 * v
    const angle = b.angle + ((f + first) % 2 ? 1 : -1) * (.32 + 1.19 * (1 - v) + .35 * signed())
    const root = sample(limb.points, at)
    const reach = span * (.3 + .22 * (1 - v)) * (.98 + .28 * signed())
    const out = inside(root, angle, .87 * reach, .4)
    const rise = Math.min(.985 / ratio - root[1], Math.max(.02 / ratio - root[1], reach * (.47 + .55 * lift + .52 * signed())))
    return {
      points: within(grow(root, [Math.cos(angle) * out, rise, Math.sin(angle) * out], 1, 0, .05, wood)),
      radius: slimmer(limb.radius * (.46 - .26 * v), taper(limb.radius, at)),
      at,
      angle,
    }
  })
  return { limb, twigs }
}

// Position and local radius a fraction of the way along a limb.
function along({ points, radii }: Limb, s: number) {
  const f = Math.min(points.length - 1.0001, Math.max(0, s * (points.length - 1)))
  const i = Math.floor(f),
    k = f - i
  const a = points[i],
    b = points[i + 1]
  return {
    at: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] as Point,
    r: radii[i] + (radii[i + 1] - radii[i]) * k,
  }
}

// The same at a height, on the stem as it is drawn.
function atHeight(limb: Limb, y: number) {
  const ys = limb.points.map(p => p[1])
  const i = Math.min(ys.length - 2, Math.max(0, ys.findIndex(top => top > y) - 1))
  return along(limb, (i + (y - ys[i]) / (ys[i + 1] - ys[i])) / (ys.length - 1))
}

// A stem that leaves `from` toward bearing `a`, curving further out as it
// climbs: the arching habit of birch leaders and shrub stools.
function arch(from: Point, a: number, reach: number, top: number, bow: number, radii: number[], sides: number, dark: number): Limb {
  const n = radii.length
  const points: Point[] = []
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1)
    const out = reach * s ** bow
    points.push([from[0] + Math.cos(a) * out, from[1] + (top - from[1]) * s, from[2] + Math.sin(a) * out])
  }
  return { points, radii, sides, dark }
}

function bough(start: Point, angle: number, t: number, length: number, rise: number, extra: Partial<Bough> = {}): Bough {
  return { start, angle, t, length, rise, spread: 0, shade: 0, slump: 0, bare: false, cone: false, girth: Infinity, ...extra }
}

// Hardwood forks thin with height above the bough.
function leafy(b: Bough, rng: () => number) {
  b.spread = Math.min(0.17, (1 - (b.start[1] + b.rise)) * 1.3)
  b.shade = 0.48 + b.t * 0.52 + rng() * 0.25
  b.slump = 0.25 + rng() * 0.7
  return b
}

// Keep a bough inside the crown envelope of its prototype.
function inside(start: Point, angle: number, length: number, edge = 0.48) {
  const x = start[0] + Math.cos(angle) * length,
    z = start[2] + Math.sin(angle) * length
  const over = Math.hypot(x, z) - edge
  return over > 0 ? Math.max(0.04, length - over) : length
}

// Snags: a bare, leaning bole with broken stubs.
function snag(id: number, radius: number): Form {
  const rng = random(4163 + id * 712)
  const lean = (rng() - 0.5) * 0.5
  const limbs = [axis(lean, 1, radius, 0.37, 9, 0)]
  const boughs: Bough[] = []
  const count = 20
  const base = 0.16 + rng() * 0.18
  let angle = 0
  for (let i = 0; i < count; i++) {
    angle += 2.4 + (rng() - 0.5) * 0.91
    const t = (i + rng() * 0.7) / count
    const y = base + t * (1 - base)
    const length = (0.29 + rng() * 0.23) * (0.21 + 0.79 * Math.sin(0.87 + t * 1.87))
    rng()
    boughs.push(bough([lean * y * y, y, 0], angle, t, length, (rng() - 0.53) * 0.15, { bare: true }))
  }
  return { limbs, boughs, marks: [] }
}

function conifer(b: Bough, rng: () => number, slump: number, thick = 1) {
  b.spread = (0.067 + rng() * 0.075) * b.length * thick
  b.shade = 0.48 + b.t * 0.52 + rng() * 0.25
  b.slump = slump + rng() * 0.7
  // Skirts may sweep the moss, never pass through it. Pendant shoots
  // hang about one spread below the bough's end.
  const clearance = 1.47 + .32 * Math.sin(3 * b.angle + 11 * b.t)
  b.rise = Math.max(b.rise, clearance * b.spread - b.start[1] + 0.004)
  return b
}

// A ragged windward face without a matching reduction on the lee side.
// Twist the sheltered bearing with height so gaps do not form a flat cut.
function shelter(angle: number, t: number, id: number) {
  const wind = Math.cos(angle + id * 2.4 + 1.7 * t)
  return 1 - (0.22 + 0.06 * (id % 4)) * Math.max(0, wind) ** 2
}

// stemMatrix already carries the lean in world space. Constrain the
// remaining local bow so two blended projections share a single leader.
function spruceBow(rng: () => number) {
  return (rng() - 0.5) * 0.012
}

// White spruce in the open, in a stand, on an exposed bench and
// overtopped by neighbours. Keep all four inside the same collision
// envelope. Redistribute the same ninety shoots instead of adding cards.
const whiteCrowns = [
  { base: .025, whorls: 19, taper: .87, sweep: .31, lift: .19, infill: 34 },
  { base: .075, whorls: 22, taper: 1.13, sweep: .19, lift: .38, infill: 28 },
  { base: .045, whorls: 18, taper: .93, sweep: .23, lift: .12, infill: 40 },
  { base: .155, whorls: 20, taper: 1.19, sweep: .13, lift: .29, infill: 32 },
]

function white(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const lean = spruceBow(rng)
  const height = 0.992
  const limbs = [axis(lean, height, radius, 0.05, 9, 0)]
  const profile = whiteCrowns[id]
  const { whorls, infill: between } = profile
  const base = profile.base + form() * 0.03
  const tiers = Array.from({ length: whorls }, (_, k) =>
    Math.max(0, (k + 0.48 * (form() - 0.5)) / whorls) ** .93)
  const total = 152
  const weight = tiers.map((t) => 1.35 - .56 * t)
  const sum = weight.reduce((a, b) => a + b, 0)
  const counts = weight.map((w) => Math.max(2, Math.floor(((total - between) * w) / sum)))
  let spare = total - between - counts.reduce((a, b) => a + b, 0)
  for (let k = 0; spare > 0; k = (k + 1) % whorls, spare--) counts[k]++
  const stations: { t: number; angle: number; reach: number }[] = []
  tiers.forEach((t, k) => {
    const phase = form() * tau,
      reach = k < 2 ? .98 + form() * .12 : .76 + form() * .38
    for (let j = 0; j < counts[k]; j++)
      stations.push({ t: t + (form() - 0.5) * (0.012 + 0.017 * t), angle: phase + (j * tau) / counts[k] + (form() - 0.5) * 0.7, reach })
  })
  for (let j = 0; j < between; j++) {
    // Short internodal shoots break up the regular gaps between the
    // upper whorls. A pair of new shoots wraps round the leader.
    const t = j < 2 ? .949 + .025 * j : .63 + .339 * ((j - 2 + form()) / (between - 2))
    stations.push({ t, angle: form() * tau, reach: .50 + .52 * form() })
  }
  stations.sort((a, b) => a.t - b.t)
  let cones = 5, snags = 4
  const boughs = stations.map(({ t: raw, angle, reach }) => {
    const t = Math.min(0.962, Math.max(0, raw))
    const y = base + t * (height - base)
    const start: Point = [lean * y * y, y, 0]
    // The mid-crown fills out where neighbouring whorls overlap. The
    // last few shoots remain short and do not blunt the leader.
    const shoulder = 1 + .21 * Math.sin(Math.PI * t) ** 2
    const crown = .03 + .97 * shoulder * (1 - t) ** profile.taper
    const length = Math.min(.49, .49 * crown * reach * (.84 + .23 * rng())) * shelter(angle, t, id)
    // Stand-grown trees keep a few dead limbs below the live skirt.
    if (base > 0.1 && t < 0.085 && form() < 0.42 && snags-- > 0)
      return bough(start, angle, t, length * 0.8, (form() - 0.53) * 0.15, { bare: true })
    // Heavy older branches bend under their own weight, while younger
    // tips reach up. Spread the upper fans around the central leader.
    const pitch = -profile.sweep * .71 * (1 - t) ** 1.45 + profile.lift * t ** 2 + (rng() - .49) * .32
    const rise = Math.min(.995 - y, length * pitch)
    const cone = t > .56 && form() < .13 && cones-- > 0
    return conifer(bough(start, angle, t, length, rise, { cone }),
      rng, .24 + .44 * (1 - t), 1.03 + .82 * t * t)
  })
  return { limbs, boughs, marks: [] }
}

// Black spruce: a narrow, crooked spire of short irregular boughs over a
// layered skirt. A slight club of cones and shoots sits below a thin leader.
function black(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const lean = spruceBow(rng)
  const height = 0.992
  const wobble = [0, 0, 0, (form() - 0.5) * 0.02, (form() - 0.5) * 0.03, (form() - 0.5) * 0.03, (form() - 0.5) * 0.02]
  const limbs = [axis(lean, height, radius, 0.05, 9, 0, wobble)]
  const base = 0.015 + form() * 0.02
  const stations: { t: number; part: number }[] = []
  for (let j = 0; j < 16; j++) stations.push({ t: form() * 0.1, part: 0 })
  for (let j = 0; j < 74; j++) stations.push({ t: 0.08 + form() * 0.74, part: 1 })
  for (let j = 0; j < 22; j++) stations.push({ t: 0.78 + form() * 0.12, part: 2 })
  // Even steps up the last tenth, so the leader is never bare.
  for (let j = 0; j < 12; j++) stations.push({ t: 0.9 + (0.085 * (j + form())) / 12, part: 3 })
  stations.sort((a, b) => a.t - b.t)
  // Hold the triangle budget: four cone clusters, at most five dead limbs.
  let cones = 4,
    snags = 5
  let angle = form() * tau
  const boughs = stations.map(({ t, part }) => {
    angle += 2.4 + (form() - 0.5) * 1.4
    const y = base + t * (height - base)
    // Follow the crooked stem between rings.
    const ys = rings.concat(height)
    const s = ys.findIndex((r) => r > y)
    const k = s <= 0 ? 0 : (y - ys[s - 1]) / (ys[s] - ys[s - 1])
    const x = lean * y * y + (s <= 0 ? 0 : wobble[s - 1] + (wobble[s] - wobble[s - 1]) * k)
    const start: Point = [x, y, 0]
    if (part === 0) {
      // Lowest limbs lie on the moss and root again.
      const length = inside(start, angle, 0.5 * (0.7 + 0.3 * form()))
      return conifer(bough(start, angle, t, length, -(y - 0.012) * (0.75 + 0.25 * form())), rng, 0.6)
    }
    if (part === 1) {
      let length = 0.5 * (0.66 + 0.34 * form()) * (1 - 0.74 * (t - 0.08) / 0.74)
      length *= shelter(angle, t, id)
      if (form() < 0.14) length *= 0.55
      if (t < 0.45 && form() < 0.22 && snags-- > 0)
        return bough(start, angle, t, length, (form() - 0.6) * 0.06, { bare: true })
      return conifer(bough(start, angle, t, length, length * (-0.34 + 0.16 * form())), rng, 0.4)
    }
    if (part === 3) {
      // Short young shoots that reach up and close to a point.
      const length = (0.02 + 0.075 * (0.985 - t) / 0.085) * (0.8 + 0.4 * form())
      return conifer(bough(start, angle, t, length, Math.min(0.995 - y, length * (0.1 + 0.2 * form()))), rng, 0.2)
    }
    const bell = 0.62 + 0.38 * Math.sin((Math.PI * (t - 0.77)) / 0.14)
    const length = 0.5 * (0.2 + 0.12 * form()) * bell * shelter(angle, t, id)
    const cone = t > 0.82 && cones-- > 0
    return conifer(bough(start, angle, t, length, length * (-0.1 + 0.25 * form()), { cone }), rng, 0.25, 1.2)
  })
  return { limbs, boughs, marks: [] }
}

// Breadth of a hardwood crown from its lowest leaves at 0 to its top at 1. It
// swells quickly, is broadest at `belly` and closes to a rounded point.
const swell = (s: number, belly: number, point: number) =>
  s < belly ? Math.sqrt(1 - 0.72 * (1 - s / belly) ** 2) : 1 - ((s - belly) / (1 - belly)) ** point

type Crown = { low: number; top: number; belly: number; point: number; count: number; climb: number; ratio: number }
// Limbs that end on the surface of the crown and in the body of it. Each one
// leaves the nearest stem as far below its end as its climb asks for.
function crowned(stems: Limb[], { low, top, belly, point, count, climb, ratio }: Crown, form: () => number, rng: () => number) {
  const boughs: Bough[] = []
  const highest = Math.max(...stems.map(({ points }) => points[points.length - 1][1]))
  let angle = form() * tau
  for (let i = 0; i < count; i++) {
    angle += 2.4 + (form() - 0.5) * 0.9
    const s = (i + 0.2 + 0.7 * form()) / count
    const end = low + (top - low) * s
    // Uneven limbs leave notches in the outline and light in the crown.
    const reach = Math.max(0.035, 0.475 * swell(s, belly, point) * (0.68 + 0.32 * Math.sqrt(form())))
    // Old limbs near the base level out. Young ones by the top stand up.
    const y = Math.min(highest - 0.02, Math.max(low * 0.86, end - reach * ratio * climb * (0.55 + 0.75 * s) * (0.75 + 0.5 * form()) - 0.012))
    const x = Math.cos(angle) * reach, z = Math.sin(angle) * reach
    const { at, r } = stems
      .filter(({ points }) => points[0][1] < y && points[points.length - 1][1] > y)
      .map(stem => atHeight(stem, y))
      .reduce((a, b) => Math.hypot(a.at[0] - x, a.at[2] - z) < Math.hypot(b.at[0] - x, b.at[2] - z) ? a : b)
    const dx = x - at[0], dz = z - at[2]
    boughs.push(leafy(bough(at, Math.atan2(dz, dx), s, Math.max(0.03, Math.hypot(dx, dz)), end - at[1], { girth: r }), rng))
  }
  return boughs.sort((a, b) => a.start[1] - b.start[1])
}

// Alaska paper birch: a slim white tree with an upright oval crown, either on
// one bole that divides high or as a clump of two or three from the root.
function birch(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id),
    bark = random(12345 + 19 * id)
  const limbs: Limb[] = [], marks: Mark[] = []
  const a0 = form() * tau, single = id % 2 === 0
  if (single) {
    const lean = (rng() - 0.5) * 0.1
    // One slow curve and a slight return, as a stem that leaned for light.
    const ys = [-0.03, 0.01, 0.05, 0.11, 0.17, 0.23, 0.29, 0.35, 0.41, 0.47, 0.54, 0.62, 0.71, 0.8, 0.88, 0.95]
    const sweep = (y: number) => (0.03 * Math.sin(2.6 * y + 0.3) - 0.03 * Math.sin(0.3)) * Math.max(0, y) ** 0.5 + 0.007 * Math.sin(9 * y + a0)
    limbs.push({
      points: ys.map((y) => [lean * y * y + Math.cos(a0) * sweep(y), y, Math.sin(a0) * sweep(y)] as Point),
      radii: [1.8, 1.38, 1.18, 1.1, 1.05, 1, 0.95, 0.9, 0.85, 0.79, 0.7, 0.6, 0.48, 0.36, 0.22, 0.08].map((w) => w * radius),
      sides: 8,
      dark: 1,
    })
    // The second leader leaves the bole inside the crown.
    const { at } = atHeight(limbs[0], 0.4)
    limbs.push(arch(at, a0, 0.17, 0.88, 1.2, [0.62, 0.48, 0.32, 0.08].map((w) => w * radius), 7, 0))
  } else {
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k * tau) / 3 + (form() - 0.5) * 0.7
      const from: Point = [Math.cos(a) * 0.035, -0.03, Math.sin(a) * 0.035]
      const top = [0.95, 0.88, 0.8][k]
      limbs.push(arch(from, a, 0.1 + 0.07 * k + 0.03 * form(), top, 1.25, [1.3, 1.0, 0.78, 0.5, 0.09].map((w) => w * radius * (0.9 - 0.08 * k)), 7, 1))
    }
  }
  // Peeling strips on the lower stems.
  for (let i = 0; i < 12; i++) {
    const limb = limbs[single ? 0 : i % limbs.length]
    const { at, r } = along(limb, 0.18 + bark() * 0.32)
    const a = bark() * tau
    const out: Point = [Math.cos(a), 0, Math.sin(a)]
    marks.push({ at: [at[0] + out[0] * r, at[1], at[2] + out[2] * r], out, size: r })
  }
  const boughs = crowned(limbs, {
    low: single ? 0.32 : 0.27, top: 0.985, belly: 0.4, point: 1.75, count: single ? 44 : 42, climb: 1.15, ratio: 0.009 / radius,
  }, form, rng)
  return { limbs, boughs, marks }
}

// Aspen: a straight grey bole under a compact, rounded crown held high.
// Balsam poplar: a heavier bole and a deeper, looser crown that comes to a spire.
function tall(kind: 'aspen' | 'poplar', id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const quaking = kind === 'aspen'
  const lean = (rng() - 0.5) * (quaking ? 0.03 : 0.08)
  const limbs: Limb[] = [
    {
      points: [-0.03, 0.01, 0.055, 0.24, 0.46, 0.68, 0.955].map((y, i) => [lean * y * y, y, i > 3 ? 0.006 * Math.sin(5 * i) : 0] as Point),
      radii: [1.75, 1.36, 1.17, 1.02, 0.86, 0.56, 0.08].map((w) => w * radius),
      sides: 10,
      dark: 1,
    },
  ]
  const boughs = crowned(limbs, quaking
    ? { low: 0.52, top: 0.985, belly: 0.42, point: 1.9, count: 38, climb: 0.7, ratio: 0.009 / radius }
    : { low: 0.26, top: 0.99, belly: 0.3, point: 1.35, count: 42, climb: 1, ratio: 0.009 / radius }, form, rng)
  return { limbs, boughs, marks: [] }
}

// Alder grows as a dense stool of stems leaning one way. Willow fans its
// stems low and wide across the gravel, curling up only at the tips.
function shrub(kind: Kind, id: number, radius: number): Form {
  const form = random(7307 + 53 * id),
    rng = random(4163 + id * 712)
  const fan = kind === 'willow'
  const heading = form() * tau
  const limbs: Limb[] = []
  for (let k = 0; k < 5; k++) {
    const f = k / 4 - 0.5
    const a = heading + f * (fan ? 3.6 : 1.9) + (form() - 0.5) * 0.4
    const from: Point = [Math.cos(a) * 0.025, -0.03, Math.sin(a) * 0.025]
    const centre = 1 - 2 * Math.abs(f)
    const top = fan ? 0.3 + 0.34 * centre + 0.06 * form() : (0.66 + 0.3 * form()) * (1 - 0.18 * (1 - centre))
    const reach = fan ? 0.24 + 0.1 * form() + 0.08 * (1 - centre) : 0.1 + 0.13 * form() + 0.05 * centre
    limbs.push(arch(from, a, reach, top, fan ? 0.7 : 1.3, [0.95, 0.68, 0.26].map((w) => w * radius), 3, 0))
  }
  const boughs: Bough[] = []
  for (let i = 0; i < 16; i++) {
    const limb = limbs[(i * 3) % 5]
    const s = (fan ? 0.35 : 0.24) + form() * (fan ? 0.65 : 0.74)
    const { at, r } = along(limb, s)
    const p = limb.points
    const angle = Math.atan2(p[2][2] - p[0][2], p[2][0] - p[0][0]) + (form() - 0.5) * (fan ? 1 : 1.6)
    const length = inside(at, angle, fan ? 0.13 + 0.1 * form() : 0.22 + 0.14 * form())
    const rise = (1 - at[1]) * (fan ? 0.08 + 0.25 * form() : 0.15 + 0.45 * form())
    boughs.push(leafy(bough(at, angle, s, length, rise, { girth: r }), rng))
  }
  boughs.sort((a, b) => a.start[1] - b.start[1])
  const lowest = boughs[0].start[1],
    highest = boughs[boughs.length - 1].start[1]
  for (const b of boughs) b.t = (b.start[1] - lowest) / Math.max(0.01, highest - lowest)
  return { limbs, boughs, marks: [] }
}

// `radius` is the base stem radius as used by the prototype mesh.
export function treeForm(kind: Kind, id: number, radius: number): Form {
  switch (kind) {
    case 'white':
      return white(id, radius)
    case 'black':
      return black(id, radius)
    case 'birch':
      return birch(id, radius)
    case 'aspen':
    case 'poplar':
      return tall(kind, id, radius)
    case 'alder':
    case 'willow':
      return shrub(kind, id, radius)
    default:
      return snag(id, radius)
  }
}
