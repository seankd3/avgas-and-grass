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
}
// A scar belongs to the stem below its fork, not to a free-standing
// rectangle. Its position along the segment and height are fractions.
export type Scar = { scar: true; limb: Limb; segment: number; t: number; height: number; angle: number }
export type Mark = Scar | { scar: false; at: Point; out: Point; size: number }
export type Form = { limbs: Limb[]; boughs: Bough[]; marks: Mark[] }

const tau = Math.PI * 2
const rings = [-0.03, 0.045, 0.16, 0.29, 0.45]
const widths = [1.65, 1.21, 1.03, 0.93, 0.77]

function axis(lean: number, top: number, radius: number, tip: number, sides: number, dark: number, wobble = [0, 0, 0, 0, 0, 0]): Limb {
  const ys = [...rings, top]
  return {
    points: ys.map((y, i) => [lean * y * y + wobble[i], y, 0] as Point),
    radii: [...widths, tip].map((w) => w * radius),
    sides,
    dark,
  }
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
  return { start, angle, t, length, rise, spread: 0, shade: 0, slump: 0, bare: false, cone: false, ...extra }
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

// Balsam poplar and snags keep their original form, stream for stream.
function original(kind: Kind, id: number, radius: number): Form {
  const rng = random(4163 + id * 712)
  const dead = kind === 'snag'
  const lean = (rng() - 0.5) * (dead ? 0.5 : 0.14)
  const height = dead ? 1 : 0.84
  const limbs = [axis(lean, height, radius, dead ? 0.37 : 0.14, 7, 0)]
  const boughs: Bough[] = []
  const count = dead ? 20 : 35
  const base = 0.16 + rng() * 0.18
  let angle = 0
  for (let i = 0; i < count; i++) {
    angle += 2.4 + (rng() - 0.5) * 0.91
    const t = (i + rng() * 0.7) / count
    const y = base + t * (height - base)
    const length = (0.29 + rng() * 0.23) * (0.21 + 0.79 * Math.sin(0.87 + t * 1.87))
    const rise = (1 - y) * (0.1 + rng() * 0.75)
    const start: Point = [lean * y * y, y, 0]
    if (dead) boughs.push(bough(start, angle, t, length, (rng() - 0.53) * 0.15, { bare: true }))
    else boughs.push(leafy(bough(start, angle, t, length, rise), rng))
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

// The highest whorl turns toward the sky. Keep the same stations in
// the close model and the projected crown, including the last green
// shoot that grows past the tapered wood of the previous season.
function finishSpruce(limbs: Limb[], boughs: Bough[]): Form {
  for (let i = 0; i < 3; i++) {
    const b = boughs[boughs.length - 1 - i]
    b.rise = Math.max(b.rise, (1 - b.start[1]) * (.98 - .21 * i))
    b.slump *= .16 + .28 * i
  }
  return { limbs, boughs, marks: [] }
}

// White spruce in the open, in a stand, on an exposed bench and
// overtopped by neighbours. Keep all four inside the same collision
// envelope. Redistribute the same ninety shoots instead of adding cards.
const whiteCrowns = [
  { base: .025, whorls: 14, taper: .87, sweep: .31, lift: .19, infill: 15 },
  { base: .105, whorls: 17, taper: 1.13, sweep: .19, lift: .38, infill: 11 },
  { base: .065, whorls: 13, taper: .93, sweep: .23, lift: .12, infill: 19 },
  { base: .215, whorls: 15, taper: 1.19, sweep: .13, lift: .29, infill: 14 },
]

function white(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const lean = spruceBow(rng)
  const height = 0.992
  const limbs = [axis(lean, height, radius, .035, 7, 0)]
  const profile = whiteCrowns[id]
  const { whorls, infill: between } = profile
  const base = profile.base + form() * 0.03
  const tiers = Array.from({ length: whorls }, (_, k) =>
    Math.max(0, (k + 0.48 * (form() - 0.5)) / whorls) ** .93)
  const total = 90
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
    const t = Math.min(0.985, Math.max(0, raw))
    const y = base + t * (height - base)
    const start: Point = [lean * y * y, y, 0]
    // The mid-crown fills out where neighbouring whorls overlap. The
    // last few shoots remain short and do not blunt the leader.
    const shoulder = 1 + .21 * Math.sin(Math.PI * t) ** 2
    const crown = .09 + .91 * shoulder * (1 - t) ** profile.taper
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
  return finishSpruce(limbs, boughs)
}

// Black spruce: a narrow, crooked spire of short irregular boughs over a
// layered skirt, finished with a dense club of cones and shoots.
function black(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const lean = spruceBow(rng)
  const height = 0.992
  const wobble = [0, 0, (form() - 0.5) * 0.02, (form() - 0.5) * 0.03, (form() - 0.5) * 0.03, (form() - 0.5) * 0.02]
  const limbs = [axis(lean, height, radius, .035, 7, 0, wobble)]
  const base = 0.015 + form() * 0.02
  const stations: { t: number; part: number }[] = []
  for (let j = 0; j < 10; j++) stations.push({ t: form() * 0.09, part: 0 })
  for (let j = 0; j < 34; j++) stations.push({ t: 0.1 + form() * 0.7, part: 1 })
  for (let j = 0; j < 22; j++) stations.push({ t: 0.8 + form() * 0.175, part: 2 })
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
      let length = 0.5 * (0.3 + 0.3 * form()) * (1 - 0.35 * (t - 0.1) / 0.7)
      length *= shelter(angle, t, id)
      if (form() < 0.25) length *= 0.5
      if (t < 0.45 && form() < 0.22 && snags-- > 0)
        return bough(start, angle, t, length, (form() - 0.6) * 0.06, { bare: true })
      return conifer(bough(start, angle, t, length, length * (-0.22 + 0.12 * form())), rng, 0.4)
    }
    const bell = Math.max(0.4, Math.sin((Math.PI * (t - 0.77)) / 0.225))
    const length = 0.5 * (0.58 + 0.3 * form()) * bell * shelter(angle, t, id)
    const cone = t > 0.86 && cones-- > 0
    return conifer(bough(start, angle, t, length, length * (-0.1 + 0.25 * form()), { cone }), rng, 0.25, 1.4)
  })
  return finishSpruce(limbs, boughs)
}

// Paper birch: light arching leaders, either from one forked bole or as a
// clump from the root. Dark scars mark each fork and lower limb.
function birch(id: number, radius: number, ratio: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id),
    bark = random(12345 + 19 * id)
  const limbs: Limb[] = [],
    leaders: Limb[] = [],
    marks: Mark[] = []
  const scar = (limb: Limb, fraction: number, angle: number, size: number) => {
    const f = (limb.points.length - 1) * fraction
    const segment = Math.ceil(f)
    const rise = limb.points[segment][1] - limb.points[segment - 1][1]
    const height = Math.min(0.44, size * ratio / rise)
    marks.push({ scar: true, limb, segment, t: Math.max(height, f - segment + 1), height, angle })
  }
  const a0 = form() * tau
  if (id % 2 === 0) {
    const lean = (rng() - 0.5) * 0.1
    const fork = 0.27 + form() * 0.1
    const bole: Limb = {
      points: [-0.03, 0.12, fork].map((y) => [lean * y * y, y, 0] as Point),
      radii: [1.65, 1.25, 1.06].map((w) => w * radius),
      sides: 10,
      dark: 1,
    }
    limbs.push(bole)
    const top = bole.points[2]
    for (let k = 0; k < 2; k++) {
      const a = a0 + k * Math.PI * (0.85 + 0.3 * form())
      // Leave room beside the dominant leader for a shorter fork.
      // Both the projected leaves and the close branches follow this arc.
      const leader = arch(top, a, 0.15 + 0.07 * form(), 0.86 - 0.11 * k + 0.06 * form(), 1.5, [0.95, 0.74, 0.5, 0.14].map((w) => w * radius), 7, 0)
      leaders.push(leader)
      scar(bole, 1, a, radius * 1.5)
    }
  } else {
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k * tau) / 3 + (form() - 0.5) * 0.7
      const from: Point = [Math.cos(a) * 0.025, -0.03, Math.sin(a) * 0.025]
      leaders.push(arch(from, a, 0.11 + 0.08 * form(), 0.83 - 0.09 * k + 0.1 * form(), 1.35, [1.3, 1.0, 0.74, 0.44, 0.12].map((w) => w * radius * 0.8), 6, 1))
    }
  }
  limbs.push(...leaders)
  // Peeling strips on the lower stems.
  for (let i = 0; i < 12; i++) {
    const limb = limbs[i % limbs.length]
    const { at, r } = along(limb, 0.05 + bark() * (limb === limbs[0] && id % 2 === 0 ? 0.9 : 0.45))
    const a = bark() * tau
    const out: Point = [Math.cos(a), 0, Math.sin(a)]
    marks.push({ at: [at[0] + out[0] * r, at[1], at[2] + out[2] * r], out, size: r, scar: false })
  }
  const crown = 0.3
  const boughs: Bough[] = []
  // A clump spends more of the budget on stems, so it carries one less limb.
  const count = id % 2 ? 33 : 34
  for (let i = 0; i < count; i++) {
    const leader = leaders[i % leaders.length]
    const s = 0.28 + form() * 0.7
    const { at, r } = along(leader, s)
    const p = leader.points
    const heading = Math.atan2(p[p.length - 1][2] - p[0][2], p[p.length - 1][0] - p[0][0])
    // Most limbs grow away from the clump. A few cross back inside it.
    const angle = form() < 0.15 ? heading + Math.PI * (0.6 + 0.8 * form()) : heading + (form() - 0.5) * 2.4
    const t = Math.min(1, Math.max(0, (at[1] - crown) / (0.92 - crown)))
    const length = inside(at, angle, (0.21 + 0.17 * form()) * (1 - 0.3 * s) * (0.9 + 0.2 * rng()), 0.5)
    const rise = (1 - at[1]) * (0.1 + 0.4 * form())
    // Fit the two prominent wounds into the actual bark. Small branch
    // knots are already baked into the texture higher in the canopy.
    if (s < 0.5 && marks.filter((m) => m.scar).length < 2) scar(leader, s, angle, r * 1.3)
    boughs.push(leafy(bough(at, angle, t, length, rise), rng))
  }
  boughs.sort((a, b) => a.start[1] - b.start[1])
  return { limbs, boughs, marks }
}

// Aspen: a straight grey bole under a compact, rounded crown held high.
function aspen(id: number, radius: number): Form {
  const rng = random(4163 + id * 712),
    form = random(7307 + 53 * id)
  const lean = (rng() - 0.5) * 0.03
  const height = 0.93
  const limbs: Limb[] = [
    {
      points: [-0.03, 0.06, 0.24, 0.46, 0.68, height].map((y) => [lean * y * y, y, 0] as Point),
      radii: [1.5, 1.18, 1.02, 0.88, 0.62, 0.12].map((w) => w * radius),
      sides: 10,
      dark: 1,
    },
  ]
  const low = 0.5 + form() * 0.05,
    top = 0.985
  const middle = (low + top) / 2 - 0.02,
    half = (top - low) / 2
  const boughs: Bough[] = []
  let angle = 0
  for (let i = 0; i < 35; i++) {
    angle += 2.4 + (form() - 0.5) * 0.9
    // Ends land on an ellipse: a round crown, never a flat umbrella.
    const phi = -0.85 + (2.2 * (i + form())) / 35
    const end = middle + Math.sin(phi) * half
    const reach = Math.cos(phi) * 0.45 * (0.82 + 0.18 * form())
    const y = Math.min(height - 0.03, Math.max(low - 0.03, end - (0.04 + 0.14 * form()) * (1 - 0.5 * Math.max(0, Math.sin(phi)))))
    const start: Point = [lean * y * y, y, 0]
    const t = Math.min(1, Math.max(0, (y - low + 0.03) / (height - low)))
    boughs.push(leafy(bough(start, angle, t, Math.max(0.05, reach), end - y), rng))
  }
  boughs.sort((a, b) => a.start[1] - b.start[1])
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
  for (let i = 0; i < 12; i++) {
    const limb = limbs[(i * 3) % 5]
    const s = (fan ? 0.55 : 0.45) + form() * (fan ? 0.45 : 0.5)
    const { at } = along(limb, s)
    const p = limb.points
    const angle = Math.atan2(p[2][2] - p[0][2], p[2][0] - p[0][0]) + (form() - 0.5) * (fan ? 1 : 1.6)
    const length = inside(at, angle, fan ? 0.13 + 0.1 * form() : 0.22 + 0.14 * form())
    const rise = (1 - at[1]) * (fan ? 0.08 + 0.25 * form() : 0.15 + 0.45 * form())
    boughs.push(leafy(bough(at, angle, s, length, rise), rng))
  }
  boughs.sort((a, b) => a.start[1] - b.start[1])
  const lowest = boughs[0].start[1],
    highest = boughs[boughs.length - 1].start[1]
  for (const b of boughs) b.t = (b.start[1] - lowest) / Math.max(0.01, highest - lowest)
  return { limbs, boughs, marks: [] }
}

// `radius` is the base stem radius and `ratio` the species' crown width
// over height, both as used by the prototype mesh.
export function treeForm(kind: Kind, id: number, radius: number, ratio: number): Form {
  switch (kind) {
    case 'white':
      return white(id, radius)
    case 'black':
      return black(id, radius)
    case 'birch':
      return birch(id, radius, ratio)
    case 'aspen':
      return aspen(id, radius)
    case 'alder':
    case 'willow':
      return shrub(kind, id, radius)
    default:
      return original(kind, id, radius)
  }
}
