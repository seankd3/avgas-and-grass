// One ledger per part: every hole, notch and saw cut in it, in the part's own frame. What is left of
// the stock (mass, balance, shape) and what it can carry (the section remaining at each cut, how the
// stress crowds round it, how much material stands behind a bolt) are both read from this list.
//
// Metal at a hole. The section is what the holes leave, found along the zigzag line through staggered
// holes that leaves least (Cochrane's s²/4g rule, AISC 360-10 §B4.3b). The stress at the hole's edge is Kt
// times that section's nominal stress:
//   tension      Heywood's net-section fit, Kt = 2 + (1 − d/w)³ (Pilkey, Peterson's Stress
//                Concentration Factors). For a hole off centre or in a row, w is twice the distance to
//                the nearer edge or the pitch to the next hole (approximation, on the safe side).
//   plate bent out of plane    Peterson 2nd ed. chart 4.83 and its fit, valid to d/w = 0.3 and held
//                there beyond it.
// Ductile metal under a steady load yields round the hole and sheds the peak, so Kt is left out of the
// yield check. Under a load that comes and goes it is not: the edge cracks (Shigley 10th ed. ch. 6).
//
// Wood. Net section without Kt (NDS 2018 §3.1.2), longitudinal shear 1.5·V/A, and splitting along the
// grain at a notch's corner by Eurocode 5 (EN 1995-1-1) eq. 6.62.

import { type Mat3, type Vec3 } from './math'

export type Hole = {
  readonly kind: 'hole'
  /** The bolt-hole port it makes. */
  readonly port: string
  /** Centre, m. A hole in a plate or tube runs along Y; one through lumber along Z. */
  readonly xM: number
  readonly zM: number
  readonly diameterM: number
  /**
   * One of the stock's own holes. The catalogue mass is the stock's gross mass, so it takes none off. In a
   * tube or timber it is only a marked place until a bolt goes through it; a plate comes with its corners drilled.
   */
  readonly pilot: boolean
}
/** A sawn end: the plane x = ±length/2 + slope·y. */
export type Mitre = { readonly kind: 'mitre'; readonly end: 'a' | 'b'; readonly slope: number }
/** A housing cut across the full width of a timber from its top or bottom face. */
export type Notch = { readonly kind: 'notch'; readonly face: 'top' | 'bottom'; readonly fromM: number; readonly toM: number; readonly depthM: number }
export type Cut = Hole | Mitre | Notch

/** Uncut stock along X: `yM` deep, `zM` wide, `wallM` for tube. */
export type Stock = {
  readonly form: 'plate' | 'square-tube' | 'round-tube' | 'timber'
  readonly lengthM: number
  readonly yM: number
  readonly zM: number
  readonly wallM?: number
}

/** The section left at one cut, and how the stress crowds there. */
export type WeakSection = {
  readonly at: string
  /** Only a marked place, costing nothing, unless something is fitted through this port. */
  readonly ifUsed?: boolean
  readonly xM: number
  /** A notch leaves this section all the way from here to here. */
  readonly span?: readonly [number, number]
  readonly areaM2: number
  readonly iyM4: number
  readonly izM4: number
  /** Farthest material from the remaining section's own centroid. */
  readonly yMaxM: number
  readonly zMaxM: number
  /** How far that centroid has moved: an axial load now bends the part too. */
  readonly shiftYM: number
  readonly shiftZM: number
  readonly hole?: {
    /** Distance from the centroid to the hole's far edge, for bending about Z and about Y. */
    readonly yM: number
    readonly zM: number
    /** Kt under tension and in-plane bending, and under bending about Z. */
    readonly kt: number
    readonly ktBend: number
  }
  /** A notch corner: which side of it the thin part is on, and which face is cut. */
  readonly corner?: { readonly thinSide: 1 | -1; readonly face: 'top' | 'bottom'; readonly left: number; readonly depthM: number }
}

// ───────────────────────────── saved form ─────────────────────────────

/**
 * What the workshop has cut in a length of stock, as its `cuts` param: end angles in degrees, notches
 * as [centre x, length, depth, face] and, once a saw has fixed where they are, the holes as
 * [number, x]. Millimetres from the centre of the stock.
 */
export type Worked = {
  mitre: [number, number]
  notches: [number, number, number, 'top' | 'bottom'][]
  holes?: [number, number][]
}
export const MAX_NOTCHES = 16
export const MAX_MITRE_DEG = 60

const numbers = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(Number.isFinite)

export function readCuts(data: unknown): Worked {
  if (data === undefined || data === '') return { mitre: [0, 0], notches: [] }
  const v = JSON.parse(String(data)) as Partial<Worked> | null
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw Error('Expected a list of cuts')
  for (const k of Object.keys(v)) if (k !== 'mitre' && k !== 'notches' && k !== 'holes') throw Error(`Unknown cut "${k}"`)
  if (!numbers(v.mitre, 2) || v.mitre.some((a) => Math.abs(a) > MAX_MITRE_DEG)) throw Error(`Saw angles go to ${MAX_MITRE_DEG}° either way`)
  if (!Array.isArray(v.notches) || v.notches.length > MAX_NOTCHES) throw Error(`Up to ${MAX_NOTCHES} notches per piece`)
  const notches = v.notches.map((r): Worked['notches'][number] => {
    if (!Array.isArray(r) || r.length !== 4 || !numbers(r.slice(0, 3), 3) || !(r[1] > 0) || !(r[2] > 0) || (r[3] !== 'top' && r[3] !== 'bottom'))
      throw Error('Expected a notch position, length, depth and face')
    return [r[0], r[1], r[2], r[3]]
  })
  if (v.holes === undefined) return { mitre: [v.mitre[0], v.mitre[1]], notches }
  if (!Array.isArray(v.holes) || v.holes.length > 50 || !v.holes.every((r) => numbers(r, 2) && Number.isInteger(r[0]) && r[0] > 0))
    throw Error('Expected hole numbers and positions')
  if (new Set(v.holes.map((r) => r[0])).size !== v.holes.length) throw Error('Two holes share a number')
  return { mitre: [v.mitre[0], v.mitre[1]], notches, holes: v.holes.map((r) => [r[0], r[1]]) }
}

/** The `cuts` param for this work, or nothing to save when the stock is as it came. */
export const writeCuts = (w: Worked): string | undefined =>
  !w.mitre[0] && !w.mitre[1] && !w.notches.length && !w.holes ? undefined : JSON.stringify(w)

// ───────────────────────────── the ledger ─────────────────────────────

const slopeOf = (cuts: readonly Cut[], end: 'a' | 'b') => {
  for (const c of cuts) if (c.kind === 'mitre' && c.end === end) return c.slope
  return 0
}
const holesOf = (cuts: readonly Cut[]) => cuts.filter((c): c is Hole => c.kind === 'hole')
const notchesOf = (cuts: readonly Cut[]) => cuts.filter((c): c is Notch => c.kind === 'notch')

/** The ledger of a length of tube or timber, checked against the stock: a cut that cannot be made throws. */
export function ledger(stock: Stock, holes: readonly Hole[], worked: Worked): readonly Cut[] {
  const h = stock.lengthM / 2, top = stock.yM / 2
  const [a, b] = worked.mitre.map((deg) => Math.tan((deg * Math.PI) / 180))
  if (stock.lengthM - top * Math.abs(b - a) <= 1e-6) throw Error('The end cuts cross inside the stock')
  // A tube's holes cross both walls, so the saw must clear them over the whole depth.
  const reach = (o: Hole) => (stock.form === 'timber' ? o.diameterM / 2 : top)
  // Tiny old stock can be shorter than its stock hole's margin; only a saw's work is held to it.
  if (a || b || worked.holes) for (const o of holes) {
    const r = o.diameterM / 2
    if (o.xM - r <= -h + Math.abs(a) * reach(o) || o.xM + r >= h - Math.abs(b) * reach(o)) throw Error(`The end cut runs through ${o.port}`)
  }
  const notches = worked.notches.map(([x, l, d, face]): Notch => {
    const fromM = (x - l / 2) / 1000, toM = (x + l / 2) / 1000
    const c: Notch = { kind: 'notch', face, fromM: Math.max(fromM, -h), toM: Math.min(toM, h), depthM: d / 1000 }
    if (c.toM - c.fromM <= 1e-6) throw Error('The notch misses the stock')
    if (stock.yM - c.depthM < 0.005) throw Error('The notch leaves less than 5 mm of wood')
    if (a && c.fromM <= -h + Math.abs(a) * top) throw Error('The notch runs into the angled end')
    if (b && c.toM >= h - Math.abs(b) * top) throw Error('The notch runs into the angled end')
    for (const o of holes)
      if (o.xM + o.diameterM / 2 >= c.fromM && o.xM - o.diameterM / 2 <= c.toM && c.depthM >= top - o.diameterM / 2) throw Error(`The notch breaks into ${o.port}`)
    return c
  })
  notches.forEach((n, i) => {
    if (notches.some((m, k) => k < i && m.fromM < n.toM && n.fromM < m.toM)) throw Error('The notch overlaps another')
  })
  const out: Cut[] = [...holes]
  if (a) out.push({ kind: 'mitre', end: 'a', slope: a })
  if (b) out.push({ kind: 'mitre', end: 'b', slope: b })
  return [...out, ...notches]
}

// ───────────────────────────── what is left ─────────────────────────────

/**
 * Mass, centre and inertia of sawn and notched stock of uniform density, exactly: the integral of the
 * section between two planes x = ∓L/2 + slope·y, less each notch as a box. `removedKg` is what the
 * notches took; an angled cut through the centreline takes as much off one face as it leaves on the
 * other.
 */
export function remaining(density: number, stock: Stock, gross: { areaM2: number; iyM4: number; izM4: number }, cuts: readonly Cut[]) {
  const L = stock.lengthM, { areaM2: A, iyM4: zz, izM4: yy } = gross
  const a = slopeOf(cuts, 'a'), b = slopeOf(cuts, 'b')
  let v = A * L
  let sx = ((b * b - a * a) * yy) / 2, sy = (b - a) * yy
  let xx = (A * L ** 3) / 12 + (L / 2) * yy * (a * a + b * b)
  let y2 = L * yy, z2 = L * zz, xy = (L / 2) * yy * (a + b)
  const whole = v
  for (const n of notchesOf(cuts)) {
    const l = n.toM - n.fromM, x = (n.fromM + n.toM) / 2
    const y = (n.face === 'top' ? 1 : -1) * (stock.yM - n.depthM) / 2
    const cut = l * n.depthM * stock.zM
    v -= cut
    sx -= cut * x
    sy -= cut * y
    xx -= cut * (x * x + (l * l) / 12)
    y2 -= cut * (y * y + (n.depthM * n.depthM) / 12)
    z2 -= (cut * stock.zM * stock.zM) / 12
    xy -= cut * x * y
  }
  const cx = sx / v, cy = sy / v
  xx -= v * cx * cx
  y2 -= v * cy * cy
  xy -= v * cx * cy
  const inertia: Mat3 = [y2 + z2, -xy, 0, -xy, xx + z2, 0, 0, 0, xx + y2].map((i) => i * density) as Mat3
  return { massKg: density * v, removedKg: density * (whole - v), com: [cx, cy, 0] as Vec3, inertia }
}

// ───────────────────────────── strength at the cuts ─────────────────────────────

/** Heywood: peak over net-section stress beside a hole of diameter d in a strip w wide, in tension. */
export const ktTension = (d: number, w: number) => 2 + (1 - Math.min(1, d / w)) ** 3
/** Peterson: the same for a plate t thick bent out of its plane. */
export function ktPlateBending(d: number, t: number, w: number) {
  const r = d / t, u = Math.min(0.3, d / w)
  return (1.79 + 0.25 / (0.39 + r) + 0.81 / (1 + r * r) - 0.26 / (1 + r ** 3)) * (1 - 1.04 * u + 1.22 * u * u)
}

/**
 * The holes on the weakest line across a plate through hole `i`, with the width each takes from it.
 * Holes are taken in order across the width; a step of s along the load and g across it gives back s²/4g.
 */
export function weakestLine(holes: readonly Hole[], i: number): { hole: Hole; widthM: number }[] {
  const sorted = [...holes].sort((p, q) => p.zM - q.zM)
  const k = sorted.indexOf(holes[i])
  const walk = (dir: 1 | -1) => {
    // best[j]: the most width lost on a line from hole k out to hole j, and the hole before j on it.
    const best = new Map<number, { lost: number; from: number; own: number }>([[k, { lost: 0, from: -1, own: 0 }]])
    let end = k
    for (let j = k + dir; j >= 0 && j < sorted.length; j += dir) {
      let pick = { lost: 0, from: -1, own: 0 }
      for (const [m, b] of best) {
        const g = Math.abs(sorted[j].zM - sorted[m].zM), s = sorted[j].xM - sorted[m].xM
        if (g < 1e-9) continue
        const own = sorted[j].diameterM - (s * s) / (4 * g)
        if (own > 0 && b.lost + own > pick.lost) pick = { lost: b.lost + own, from: m, own }
      }
      if (pick.from < 0) continue
      best.set(j, pick)
      if (pick.lost > best.get(end)!.lost) end = j
    }
    const line: { hole: Hole; widthM: number }[] = []
    for (let j = end; j !== k; j = best.get(j)!.from) line.push({ hole: sorted[j], widthM: best.get(j)!.own })
    return line
  }
  return [{ hole: holes[i], widthM: holes[i].diameterM }, ...walk(1), ...walk(-1)]
}

/** The section left at every cut that carries load past it. */
export function weakSections(stock: Stock, gross: { areaM2: number; iyM4: number; izM4: number }, cuts: readonly Cut[]): WeakSection[] {
  const { yM: h, zM: w, form } = stock
  // A stock hole as big as the part it is in was never really drilled.
  const fits = (o: Hole) => (form === 'timber' ? o.diameterM < h : form === 'plate' ? Math.abs(o.zM) + o.diameterM / 2 < w / 2 : o.diameterM < w - 2 * stock.wallM!)
  const holes = holesOf(cuts).filter(fits)
  const out: WeakSection[] = holes.map((o, i): WeakSection => {
    const d = o.diameterM, base = { at: o.port, ifUsed: o.pilot && form !== 'plate', xM: o.xM, shiftYM: 0, shiftZM: 0, yMaxM: h / 2, zMaxM: w / 2 }
    if (form === 'timber')
      return { ...base, areaM2: (h - d) * w, iyM4: ((h - d) * w ** 3) / 12, izM4: (w * (h ** 3 - d ** 3)) / 12 }
    if (form !== 'plate') {
      const t = stock.wallM!, ym = (h - t) / 2
      const kt = ktTension(d, w)
      return {
        ...base,
        areaM2: gross.areaM2 - 2 * d * t,
        iyM4: gross.iyM4 - (2 * t * d ** 3) / 12,
        izM4: gross.izM4 - 2 * (d * t * ym * ym + (d * t ** 3) / 12),
        hole: { yM: h / 2, zM: d / 2, kt, ktBend: kt },
      }
    }
    const line = weakestLine(holes, i)
    let width = w, moment = 0, i2 = w ** 3 / 12
    for (const { hole, widthM } of line) {
      width -= widthM
      moment -= widthM * hole.zM
      i2 -= widthM ** 3 / 12 + widthM * hole.zM ** 2
    }
    const shift = moment / width
    const strip = Math.min(w - 2 * Math.abs(o.zM), ...line.slice(1).map((l) => Math.abs(l.hole.zM - o.zM)))
    return {
      ...base,
      areaM2: width * h,
      iyM4: h * (i2 - width * shift * shift),
      izM4: (width * h ** 3) / 12,
      zMaxM: w / 2 + Math.abs(shift),
      shiftZM: Math.abs(shift),
      hole: { yM: h / 2, zM: Math.abs(o.zM - shift) + d / 2, kt: ktTension(d, strip), ktBend: ktPlateBending(d, h, strip) },
    }
  })
  // Overlapping stock holes on a tiny plate leave no section to speak of; they say nothing about it.
  if (form === 'plate') out.splice(0, out.length, ...out.filter((s) => s.areaM2 > 0 && s.iyM4 > 0))
  notchesOf(cuts).forEach((n, i) => {
    const left = h - n.depthM
    const section = {
      at: `notch ${i + 1}`, areaM2: left * w, iyM4: (left * w ** 3) / 12, izM4: (w * left ** 3) / 12, yMaxM: left / 2, zMaxM: w / 2,
      shiftYM: n.depthM / 2, shiftZM: 0,
    }
    out.push({ ...section, xM: (n.fromM + n.toM) / 2, span: [n.fromM, n.toM] })
    for (const [xM, thinSide] of [[n.fromM, 1], [n.toM, -1]] as const)
      if (Math.abs(xM) < stock.lengthM / 2 - 1e-6) out.push({ ...section, xM, corner: { thinSide, face: n.face, left: left / h, depthM: h } })
  })
  return out
}

/** Eurocode 5's fracture constant for solid timber, k_n (eq. 6.63), N and mm. */
const KN = 5
/**
 * How near a notch's corner is to splitting along the grain: 1 splits it. Eq. 6.62 with a square
 * notch, multiplied out: 1.5·V/(b·h_ef) ≤ k_v·f_v with V·x written as the moment at the corner, so it
 * serves a notch anywhere along the beam. `openV` and `openM` are the shear (N) and moment (N·m) that
 * pull the corner open; closing ones are negative and split nothing.
 */
export function notchSplit(openV: number, openM: number, areaM2: number, corner: { left: number; depthM: number }, shearMPa: number) {
  const a = corner.left
  const pull = openV * Math.sqrt(a - a * a) + (0.8 * openM * Math.sqrt(1 / a - a * a)) / corner.depthM
  return Math.max(0, (1.5 * pull * Math.sqrt(corner.depthM * 1000)) / (KN * areaM2 * shearMPa * 1e6))
}

// ───────────────────────────── bolts near an edge ─────────────────────────────

/**
 * Material behind a hole, from its edge to the next edge or hole the way a bolt pushes (`dir`, in the
 * part's frame), m. Without a direction, the least there is any way. Infinity where nothing can tear out.
 */
export function materialBehind(stock: Stock, cuts: readonly Cut[], port: string, dir?: Vec3): number {
  const holes = holesOf(cuts)
  const o = holes.find((c) => c.port === port)
  if (!o) return Infinity
  const r = o.diameterM / 2
  const ways: [number, number][] = dir
    ? [[dir[0], stock.form === 'plate' ? dir[2] : 0]]
    : stock.form === 'plate' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0]]
  let least = Infinity
  for (const [x, z] of ways) {
    const n = Math.hypot(x, z)
    // Across a tube the wall turns the corner; there is no edge to reach.
    if (n < 1e-6) continue
    const ux = x / n, uz = z / n
    const lean = stock.form === 'plate' ? 0 : Math.abs(slopeOf(cuts, ux > 0 ? 'b' : 'a')) * (stock.form === 'timber' ? r : stock.yM / 2)
    if (ux) least = Math.min(least, (stock.lengthM / 2 - lean - Math.sign(ux) * o.xM) / Math.abs(ux) - r)
    if (uz) least = Math.min(least, (stock.zM / 2 - Math.sign(uz) * o.zM) / Math.abs(uz) - r)
    for (const q of holes) {
      if (q === o) continue
      const dx = q.xM - o.xM, dz = q.zM - o.zM
      const along = dx * ux + dz * uz, off = Math.abs(dx * uz - dz * ux)
      if (along > 0 && off < r + q.diameterM / 2) least = Math.min(least, along - r - q.diameterM / 2)
    }
  }
  return Math.max(0, least)
}

/**
 * Force that tears a bolt out through the metal behind it, N: two shear planes from the hole's edge to
 * the part's (Shigley 10th ed. §8–12, edge shearing).
 */
export const tearOut = (behindM: number, thicknessM: number, shearMPa: number) => 2 * behindM * thicknessM * shearMPa * 1e6
/** Row tear-out along the grain, N: shear falling from full to nothing over the end distance (NDS 2018 eq. E.3-2). */
export const splitOutEnd = (endM: number, thicknessM: number, shearMPa: number) => endM * thicknessM * shearMPa * 1e6
/** Bolt load across the grain that splits a softwood member, N (Eurocode 5 eq. 8.4, characteristic). `edgeM` is the loaded edge distance. */
export const splitAcross = (edgeM: number, depthM: number, thicknessM: number) =>
  14 * thicknessM * 1000 * Math.sqrt((edgeM * 1000) / (1 - edgeM / depthM))
