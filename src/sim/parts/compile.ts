// Compile the parts list into what the flight model reads: lifting strips, drag areas, the
// propeller's blade elements, the engine, the tanks and stations, and the mass, centre of gravity
// and inertia for a loading. Pure: the same parts and loading always give the same numbers.

import * as N72AK from './n72ak'
import type { Station, TyreName } from './n72ak'
import { AVGAS, DEG, GAL, HP, IN, LB, OIL, RPM } from './units'
import { clarkY, tailSection, usa35b, type Section } from '../polar'
import { floating } from '../floats'
import type { Contact } from '../soft'

export type V3 = [number, number, number]
export type Doc = typeof N72AK

const sections: Record<string, Section> = { usa35b, tail: tailSection, clarky: clarkY }

export type Strip = {
  group: number // which lifting group's induced angle it shares
  at: V3 // quarter chord in the body frame, metres from the reference point: forward, up, right
  span: V3 // unit, along the span toward the right (up for the fin)
  chord: V3 // unit, forward along the chord at its rigged incidence
  normal: V3 // span × chord: the way its lift points
  area: number
  chordLength: number
  section: Section
  control?: { kind: N72AK.Control['kind']; share: number }
  side: number // +1 right, −1 left, 0 on the centreline (the fin)
  kind: N72AK.Surface['kind']
}

// Area-weighted quarter chord of this group, for its clearance over the surface.
export type Group = { at: V3; name: string; kind: N72AK.Surface['kind']; area: number; span: number; aspect: number; induced: number }

export type MassItem = { name: string; kg: number; at: V3; spread?: [0 | 1 | 2, number] }

// What the airplane stands on: a pair of tyres, skis, or the floats.
export type Footing = TyreName | 'Skis' | 'Floats'

export type Craft = {
  doc: Doc
  wheels: Footing
  strips: Strip[]
  groups: Group[]
  wing: { area: number; span: number; chord: number; height: number; aspect: number }
  windStations: { root: V3; tip: V3; tail: V3 } // right tip, mirror for the left
  tailArm: number // m from the wing's quarter chord to the horizontal tail's, for the downwash's delay
  // The downwash at the tail per unit of wing lift coefficient (rad), from DATCOM's gradient.
  downwash: number
  fuselage: { frontal: number; side: number; depth: number; volume: number; munk: number; drag: number; across: number; at: V3 }
  drags: { name: string; area: number; at: V3 }[]
  propeller: {
    hub: V3
    radius: number
    diameter: number
    count: number
    turning: 1 | -1
    inertia: number
    section: Section
    annuli: { r: number; dr: number; chord: number; pitch: number; section: Section }[]
  }
  engine: {
    ratedPower: number // W
    ratedSpeed: number // rad/s
    indicated: number
    friction: number
    frictionSlope: number
    pumping: number
    idleSpeed: number
    idleFlow: number // the throttle stop's flow, as charge at rated speed
    airFlow: number
    fullRich: number
    bestPower: number
    leanLimit: number
    carbHeatRise: number
  }
  emptyItems: MassItem[]
  tanks: { name: string; litres: number; at: V3 }[]
  stations: Record<keyof Doc['stations'], V3>
  pitot: { error: number; from: number; to: number }
  gear: ReturnType<typeof undercarriage>
}

const memo = new Map<string, Craft>()

export const toBody = ([arm, wl, bl]: Station, doc: Doc = N72AK): V3 => [
  doc.datum.forward - arm * IN,
  doc.datum.up + wl * IN,
  bl * IN,
]

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// The ground is the common lower tangent to the main and tail tyres.
// Rotate the axle centres into that frame to get the contact arms and height.
function undercarriage(doc: Doc, wheels: TyreName | 'Skis') {
  const { track, tailwheelRadius } = doc.gear
  const main = toBody(doc.gear.main, doc)
  const tail = toBody(doc.gear.tail, doc)
  const { skis } = doc, skied = wheels === 'Skis'
  // How high the axle stands over the ground, on a tyre or on a ski's pedestal.
  const radius = (skied ? skis.height : doc.tyres[wheels].diameter / 2) * IN
  const width = (skied ? skis.width : doc.tyres[wheels].width) * IN
  // What each main and the tail press on the ground with.
  const contacts: Contact[] = skied
    ? [skis, skis, skis.tail].map((s) => ({ width: s.width * IN, length: s.flat * IN }))
    : [{ radius, width }, { radius, width }, { radius: tailwheelRadius, width: 0.05 }]
  const base = main[0] - tail[0], rise = tail[1] - main[1]
  const threePoint = Math.atan2(rise, base) + Math.asin((radius - tailwheelRadius) / Math.hypot(base, rise))
  const c = Math.cos(threePoint), s = Math.sin(threePoint)
  return {
    main, tail, track, tailwheelRadius, radius, width, contacts, threePoint,
    mainAhead: main[0] * c - main[1] * s,
    tailBehind: -tail[0] * c + tail[1] * s,
    clearance: radius - main[0] * s - main[1] * c,
  }
}

// Set the blade to the specified pitch at three quarters of its radius.
export function bladePitch(p: Doc['propeller'], x: number, pd: number) {
  const pitch = Math.atan(p.pitch / (Math.PI * 0.75 * p.diameter))
  return Math.atan(pd / (Math.PI * x)) + pitch - Math.atan(0.631 / (Math.PI * 0.75))
}

export function compile(wheels: Footing = 'Tundra', doc: Doc = N72AK): Craft {
  const key = wheels
  const hit = doc === N72AK ? memo.get(key) : undefined
  if (hit) return hit
  const strips: Strip[] = []
  const groups: Group[] = []
  let wingInfo = { area: 0, span: 0, chord: 0, height: 0, aspect: 0 }
  let tip: V3 = [0, 0, 0]
  let wingQuarter = 0,
    tailQuarter = 0,
    tailHeight = 0,
    wingEfficiency = 1
  for (const s of doc.surfaces) {
    const span = s.span * IN,
      chord = s.chord * IN,
      round = s.round * IN
    const full = s.mirror ? 2 * span : span
    const chordAt = (y: number) =>
      y <= span - round ? chord : chord * Math.sqrt(Math.max(0, 1 - ((y - (span - round)) / round) ** 2))
    // Strip edges at every control's ends and where the tip starts to round.
    const edges = [0, span - round, span, ...s.controls.flatMap((c) => [c.from * IN, c.to * IN])]
      .filter((e) => e >= 0 && e <= span)
      .sort((a, b) => a - b)
      .filter((e, i, all) => i === 0 || e - all[i - 1] > 2 * IN)
    if (span - edges[edges.length - 1] > 1e-6) edges.push(span)
    else edges[edges.length - 1] = span
    const most = span / s.strips
    const cuts: number[] = [0]
    for (let i = 1; i < edges.length; i++) {
      const n = Math.max(1, Math.ceil((edges[i] - edges[i - 1]) / most - 1e-6))
      for (let k = 1; k <= n; k++) cuts.push(edges[i - 1] + ((edges[i] - edges[i - 1]) * k) / n)
    }
    // Area by integrating the planform over each strip.
    const areaBetween = (a: number, b: number) => {
      let sum = 0
      for (let k = 0; k < 16; k++) sum += chordAt(a + ((b - a) * (k + 0.5)) / 16)
      return (sum * (b - a)) / 16
    }
    let area = 0
    for (let i = 1; i < cuts.length; i++) area += areaBetween(cuts[i - 1], cuts[i])
    area *= s.mirror ? 2 : 1
    // A fin standing on the fuselage with the stabiliser at its root works as if half again as
    // tall: DATCOM 5.3.1.1 (fig. 24a) puts its effective aspect ratio at about 1.55 times its own
    // for a tail like the Cub's.
    const aspect = ((full * full) / area) * (s.kind === 'vtail' ? 1.55 : 1)
    const induced = 1 / (Math.PI * aspect * s.efficiency)
    const sides = s.mirror ? [1, -1] : [0]
    const root = toBody(s.root, doc)
    const groupOf: Record<number, number> = {}
    if (s.kind === 'wing')
      for (const side of sides) {
        groupOf[side] = groups.length
        groups.push({ at: [0, 0, 0], name: s.name + (side > 0 ? ' right' : ' left'), kind: s.kind, area, span: full, aspect, induced })
      }
    else {
      for (const side of sides) groupOf[side] = groups.length
      groups.push({ at: [0, 0, 0], name: s.name, kind: s.kind, area, span: full, aspect, induced })
    }
    const vertical = s.dihedral >= 89
    for (const side of sides) {
      const dihedral = s.dihedral * DEG
      // Outward along the span, and the rightward span vector the strip's lift is taken about.
      const out: V3 = vertical ? [0, 1, 0] : [0, Math.sin(dihedral), side * Math.cos(dihedral)]
      const spanVec: V3 = vertical ? [0, 1, 0] : [0, side * out[1], side * out[2]]
      for (let i = 1; i < cuts.length; i++) {
        const a = cuts[i - 1],
          b = cuts[i],
          y = (a + b) / 2
        const c = chordAt(y)
        if (c < 1e-3) continue
        const twist = (s.incidence - (s.washout * y) / span) * DEG
        // The chord leans nose up by its incidence about the span.
        const flat: V3 = [1, 0, 0]
        const n0 = cross(spanVec, flat)
        const chordVec: V3 = [
          flat[0] * Math.cos(twist) + n0[0] * Math.sin(twist),
          flat[1] * Math.cos(twist) + n0[1] * Math.sin(twist),
          flat[2] * Math.cos(twist) + n0[2] * Math.sin(twist),
        ]
        // The rounded tip pulls the leading edge aft about 42 % of the chord (the drawn tips).
        const lead = root[0] - 0.42 * (chord - c)
        const at: V3 = [lead - 0.25 * c, root[1] + out[1] * y, root[2] + out[2] * y]
        const ctrl = s.controls.find((k) => y >= k.from * IN && y <= k.to * IN)
        const stripArea = areaBetween(a, b)
        const centre = groups[groupOf[side]].at
        const share = stripArea / (s.kind === 'wing' ? area / 2 : area)
        for (let j = 0; j < 3; j++) centre[j] += share * at[j]
        strips.push({
          group: groupOf[side],
          at,
          span: spanVec,
          chord: chordVec,
          normal: cross(spanVec, chordVec),
          area: stripArea,
          chordLength: c,
          section: sections[s.section],
          control: ctrl && { kind: ctrl.kind, share: ctrl.share },
          side,
          kind: s.kind,
        })
      }
    }
    const quarter = root[0] - 0.25 * chord
    if (s.kind === 'wing') {
      wingInfo = { area, span: full, chord, height: root[1], aspect }
      wingQuarter = quarter
      const angle = s.dihedral * DEG
      tip = [root[0] - 0.42 * chord, root[1] + span * Math.sin(angle), span * Math.cos(angle)]
      wingEfficiency = s.efficiency
    }
    if (s.kind === 'htail') (tailQuarter = quarter), (tailHeight = root[1])
  }

  // DATCOM 4.4.1 (as Roskam, Airplane Design VI, eq. 8.45) for the downwash gradient at the tail:
  // dε/dα = 4.44 [K_A K_λ K_H]^1.19 for an unswept wing, K_A = 1/A − 1/(1 + A^1.7), K_λ = 1 untapered,
  // K_H = (1 − h_H/b)/(2 l_H/b)^⅓ with h_H the tail's height over the wing. Divided by the wing's
  // lift slope it gives the downwash per unit of lift coefficient.
  const A = wingInfo.aspect,
    b = wingInfo.span
  const KA = 1 / A - 1 / (1 + A ** 1.7)
  const KH = (1 - (tailHeight - wingInfo.height) / b) / ((2 * (wingQuarter - tailQuarter)) / b) ** (1 / 3)
  const gradient = 4.44 * (KA * KH) ** 1.19
  const a0 = usa35b.slope
  const wingSlope = a0 / (1 + a0 / (Math.PI * A * wingEfficiency))

  const afloat = wheels === 'Floats'
  const skied = wheels === 'Skis'
  const tyre = doc.tyres[afloat || skied ? 'Standard' : wheels]
  const gear = undercarriage(doc, afloat ? 'Standard' : wheels)
  const drags = doc.drags.filter((d) => !afloat || !d.wheels).map((d) => ({ name: d.name, area: d.area, at: toBody(d.at, doc) }))
  if (afloat) drags.push({ name: doc.floats.name, area: doc.floats.area, at: toBody(doc.floats.at, doc) })
  else if (skied) drags.push({ name: doc.skis.name, area: doc.skis.area, at: gear.main })
  else drags.push({
    name: tyre.name + ' (2)',
    area: 2 * 0.25 * tyre.diameter * IN * tyre.width * IN,
    at: gear.main,
  })

  const p = doc.propeller
  const D = p.diameter * IN
  const stations = p.blades.map(([x, b, t, pd]) => ({
    r: (x * D) / 2, chord: b * D * p.chordFit, pitch: bladePitch(p, x, pd), t,
  }))
  // The blade thickens toward the hub: its sections' skin drag grows by Hoerner's form factor
  // 1 + 2t + 60t⁴ (Fluid-Dynamic Drag ch. 6) over the Clark Y's own 11.7 %.
  const blade = sections[p.section]
  const form = (t: number) => 1 + 2 * t + 60 * t ** 4
  const annuli = stations.slice(1).map((s, i) => {
    const a = stations[i]
    const t = (a.t + s.t) / 2
    return {
      r: (a.r + s.r) / 2,
      dr: s.r - a.r,
      chord: (a.chord + s.chord) / 2,
      pitch: (a.pitch + s.pitch) / 2,
      section: { ...blade, name: blade.name + ' ' + Math.round(100 * t) + ' %', minDrag: (blade.minDrag * form(t)) / form(blade.thickness), thickness: t },
    }
  })

  const e = doc.engine
  const items: MassItem[] = []
  for (const m of doc.empty) {
    if ((afloat && m.wheels) || (skied && m.hubs)) continue
    const sides = m.pair ? [1, -1] : [1]
    for (const side of sides)
      items.push({ name: m.name, kg: m.lb * LB, at: toBody([m.at[0], m.at[1], side * m.at[2]], doc), spread: m.spread && [m.spread[0], m.spread[1] * IN] })
  }
  if (afloat) {
    const f = doc.floats
    for (const side of [1, -1])
      items.push({ name: f.name, kg: (f.lb * LB) / 2, at: [...toBody(f.at, doc).slice(0, 2), side * f.track] as V3, spread: [0, f.length * IN] })
  } else if (skied) {
    const { name, lb, length, tail } = doc.skis
    items.push({ name, kg: lb * LB, at: gear.main, spread: [2, 2 * doc.gear.track] })
    items.push({ name: 'Tail ski', kg: tail.lb * LB, at: gear.tail, spread: [0, tail.length * IN] })
  } else items.push({ name: tyre.name, kg: 2 * tyre.lb * LB, at: gear.main, spread: [2, 2 * doc.gear.track] })

  const craft: Craft = {
    doc,
    wheels,
    strips,
    groups,
    wing: wingInfo,
    windStations: { root: [wingQuarter, wingInfo.height, 0], tip, tail: [tailQuarter, tailHeight, 0] },
    tailArm: wingQuarter - tailQuarter,
    downwash: gradient / wingSlope,
    fuselage: { ...doc.fuselage, at: toBody(doc.fuselage.centre, doc) },
    drags,
    propeller: {
      hub: toBody(p.hub, doc),
      radius: D / 2,
      diameter: D,
      count: p.count,
      turning: p.turning,
      inertia: p.inertia,
      section: sections[p.section],
      annuli,
    },
    engine: {
      ratedPower: e.rated.hp * HP,
      ratedSpeed: e.rated.rpm * RPM,
      indicated: e.indicated,
      friction: e.friction,
      frictionSlope: e.frictionSlope,
      pumping: e.pumping,
      idleSpeed: e.idle.rpm * RPM,
      idleFlow: (e.idle.charge * e.idle.rpm) / e.rated.rpm,
      airFlow: e.airFlow,
      fullRich: e.fullRich,
      bestPower: e.bestPower,
      leanLimit: e.leanLimit,
      carbHeatRise: e.carbHeatRise,
    },
    emptyItems: items,
    tanks: doc.tanks.map((t) => ({ name: t.name, litres: t.gal * GAL, at: toBody(t.at, doc) })),
    stations: {
      pilot: toBody(doc.stations.pilot, doc),
      passenger: toBody(doc.stations.passenger, doc),
      baggage: toBody(doc.stations.baggage, doc),
      oil: toBody(doc.stations.oil, doc),
    },
    pitot: { error: doc.pitot.error, from: doc.pitot.from, to: doc.pitot.to },
    gear,
  }
  // Afloat, `clearance` is the reference point's height over still water and `threePoint` the
  // attitude it lies at, one pilot aboard and the tanks full.
  if (afloat) {
    const { mass, cg } = massProperties(craft, defaultLoad())
    Object.assign(gear, floating(mass, cg))
  }
  if (doc === N72AK) memo.set(key, craft)
  return craft
}

// What the airplane carries beyond its empty weight. Masses in kg, fuel in litres per tank (left,
// right), oil in US quarts. Cargo sits where it is put: a station in inches or body metres.
export type Load = {
  pilot: number
  passenger: number
  baggage: number
  fuel: [number, number]
  oil: number
  cargo: { name?: string; kg: number; at: Station }[]
}

// N72AK as the game flies it by default: one pilot of ANSUR II's mean 77 kg (as Build Lab), full
// tanks and oil, nothing else aboard.
export const defaultLoad = (): Load => ({
  pilot: 77,
  passenger: 0,
  baggage: 0,
  fuel: [18 * GAL, 18 * GAL],
  oil: 8,
  cargo: [],
})

export type MassState = {
  mass: number // kg
  cg: V3 // body frame
  arm: number // centre of gravity, inches aft of the datum (the TCDS's measure)
  inertia: { roll: number; pitch: number; yaw: number } // kg m² about the centre of gravity
  weight: number // lb
}

// The mass, centre of gravity and inertia of the airplane with a loading.
export function massProperties(craft: Craft, load: Load): MassState {
  const items: MassItem[] = [...craft.emptyItems]
  const s = craft.stations
  if (load.pilot) items.push({ name: 'pilot', kg: load.pilot, at: s.pilot })
  if (load.passenger) items.push({ name: 'passenger', kg: load.passenger, at: s.passenger })
  if (load.baggage) items.push({ name: 'baggage', kg: load.baggage, at: s.baggage })
  if (load.oil) items.push({ name: 'oil', kg: (load.oil / 4) * GAL * OIL, at: s.oil })
  craft.tanks.forEach((t, i) => {
    const litres = Math.max(0, load.fuel[i] ?? 0)
    if (litres) items.push({ name: t.name, kg: litres * AVGAS, at: t.at })
  })
  for (const c of load.cargo) items.push({ name: c.name ?? 'cargo', kg: c.kg, at: toBody(c.at, craft.doc) })
  let mass = 0
  const m: V3 = [0, 0, 0]
  for (const it of items) {
    mass += it.kg
    for (let k = 0; k < 3; k++) m[k] += it.kg * it.at[k]
  }
  const cg: V3 = [m[0] / mass, m[1] / mass, m[2] / mass]
  let roll = 0,
    yaw = 0,
    pitch = 0
  for (const it of items) {
    const x = it.at[0] - cg[0],
      y = it.at[1] - cg[1],
      z = it.at[2] - cg[2]
    roll += it.kg * (y * y + z * z)
    yaw += it.kg * (x * x + z * z)
    pitch += it.kg * (x * x + y * y)
    if (it.spread) {
      const [axis, length] = it.spread
      const own = (it.kg * length * length) / 12
      if (axis === 0) (yaw += own), (pitch += own)
      if (axis === 1) (roll += own), (pitch += own)
      if (axis === 2) (roll += own), (yaw += own)
    }
  }
  return {
    mass,
    cg,
    arm: (craft.doc.datum.forward - cg[0]) / IN,
    inertia: { roll, pitch, yaw },
    weight: mass / LB,
  }
}

// The TCDS's centre-of-gravity limits at a weight (lb): [forward, aft] inches aft of the datum.
export function envelope(weight: number, doc: Doc = N72AK): [number, number] {
  const e = doc.limits.envelope
  const [w0, f0, a0] = e[0],
    [w1, f1, a1] = e[e.length - 1]
  const t = Math.max(0, Math.min(1, (weight - w0) / (w1 - w0)))
  return [f0 + (f1 - f0) * t, a0 + (a1 - a0) * t]
}
