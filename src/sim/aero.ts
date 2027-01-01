// The air on N72AK, by strips: the wing, the horizontal tail and the fin are each cut into strips
// (./parts/compile.ts), and each strip reads its section's polar with its own local air: the
// body's motion, its rotation × r (roll damping, adverse yaw, the inside wing in a turn), sideslip
// across its dihedral, the propeller's slipstream and swirl where it reaches, the wing's downwash
// at the tail, late, and its own surface's induced angle, which the ground's image weakens (ground
// effect). Nothing is added for any behaviour: stall, wing drop, spin, slip and P-factor come out
// of the strips, the propeller and the fuselage.

import { wingIce, type SurfaceIce } from './icing'
import { coefficients, flapCache, type Coefficients, type FlapShift } from './polar'
import { propellerLoad, PropellerState, type PropellerLoad } from './propeller'
import type { Air } from './air'
import type { Craft, V3 } from './parts/compile'

const DEG = Math.PI / 180
const STRAIGHTENED = 0.5
const TAIL = Math.sqrt(0.9)
const MIXED = 0.5

export type Surfaces = {
  aileron: number // −1..1, right wing down positive
  elevator: number // −1..1, nose up positive
  rudder: number // −1..1, nose right positive
  flap: number // 0..1 lever travel
  trim: number // −1 nose down to 1 nose up
}

// Local wind minus the wind at the airplane reference point, in body axes (m/s).
export type WindOffsets = { root: V3; left: V3; right: V3; tail: V3; hub: V3 }

export type AeroInput = {
  windOffsets?: WindOffsets
  velocity: V3 // the centre of gravity's velocity through the air, body frame (forward, up, right)
  rates: V3 // body angular velocity: (roll right, yaw left, pitch up), rad/s
  cg: V3
  air: Air
  ice: number // airframe ice 0..1
  surfaceIce?: SurfaceIce
  vgs?: boolean // leading-edge vortex generators fitted on the wing
  heights?: number[] // clearance at each lifting group's quarter chord, m. Omitted in free air.
  surfaces: Surfaces
  omega: number // propeller speed, rad/s
  dt: number // time since the last evaluation (0: settle the lags at once)
}

export type AeroOutput = {
  force: V3 // body frame, N
  moment: V3 // body frame about the centre of gravity, N m
  propeller: PropellerLoad
  lift: number // wing lift coefficient
  buffetLeft: number // area-weighted onset of separation on each half wing, 0..1
  buffetRight: number
  stalled: number // share of the wing's area past its stall, 0..1
  margin: number // the most-stalled wing strip's angle past its stall, rad (negative: attached)
  wingAlpha: number // the wing's mean effective angle of attack, rad
}

// Control travels (TCDS 1A2): elevator 25° up and 15° down, aileron 18° each way, rudder 25° each way
// (PA-18 "150"), flaps to 50°, the stabiliser 2½° up and 4° down.
export const travel = { elevatorUp: 25 * DEG, elevatorDown: 15 * DEG, aileron: 18 * DEG, rudder: 25 * DEG, stabUp: 2.5 * DEG, stabDown: 4 * DEG }

// The flap lever's travel to degrees as the drawn flap moves (src/airframe/controls.ts): 15° a notch
// third, 50° at full.
export const flapDegrees = (lever: number) => 15 * 3 * lever + 5 * Math.max(0, 3 * lever - 2)

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

// Phillips & Hunsaker (2013), eqs. 13, 16–17, rectangular planform. The ratio
// of induced drag at fixed lift also scales the induced angle in the small-angle
// strip model. This changes the local incidence without raising the section's
// peak lift. Treat each half as flying at its own height, using the full span.
export function wingGroundFactor(height: number, span: number, aspect: number, lift: number) {
  // Outside the range of normal flight, hold the low end of the fit rather
  // than letting the high-lift correction diverge as the wing hits the ground.
  const h = Math.max(0.1, height / span)
  if (h >= 3) return 1
  const delta = 1 - 0.157 * (1 - 0.373) * (aspect ** 0.417 - 1.27)
  const beta = 1 + 0.0361 * Math.abs(lift) ** 1.21 / (aspect ** 1.19 * h ** 1.51)
  const ratio = (1 - delta * Math.exp(-4.74 * h ** 0.814) - h * h * Math.exp(-3.88 * h ** 0.758)) * beta
  // Fade the small residual out over the third span.
  return 1 - Math.max(0, 1 - ratio) * Math.min(1, 3 - h)
}

function imageFactor(h: number) {
  return 1 - Math.min(1, Math.max(0, 3 - h)) / (1 + (16 * Math.max(0, h)) ** 2)
}

export class Aero {
  craft: Craft
  propState: PropellerState
  groupLift: number[] // each group's lift coefficient, for its induced angle
  downwash = 0 // at the tail, rad
  private c: Coefficients = { lift: 0, drag: 0, moment: 0, margin: 0 }
  private out: AeroOutput = {
    force: [0, 0, 0],
    moment: [0, 0, 0],
    propeller: { thrust: 0, torque: 0, force: [0, 0, 0], moment: [0, 0, 0], induced: 0, swirl: 0, power: 0 },
    lift: 0,
    buffetLeft: 0,
    buffetRight: 0,
    stalled: 0,
    margin: -1,
    wingAlpha: 0,
  }
  private sums: { lift: number; q: number; ground: number }[]
  private flaps: FlapShift[]
  constructor(craft: Craft) {
    this.flaps = craft.strips.map(() => flapCache())
    this.craft = craft
    this.propState = new PropellerState(craft.propeller.annuli.length)
    this.groupLift = craft.groups.map(() => 0)
    this.sums = craft.groups.map(() => ({ lift: 0, q: 0, ground: 1 }))
  }
  // Swap in another compiled craft (a part fitted or the tyres changed) keeping the air's state.
  refit(craft: Craft) {
    if (craft.groups.length !== this.craft.groups.length) this.groupLift = craft.groups.map(() => 0)
    if (craft.propeller.annuli.length !== this.craft.propeller.annuli.length)
      this.propState = new PropellerState(craft.propeller.annuli.length)
    this.craft = craft
    this.sums = craft.groups.map(() => ({ lift: 0, q: 0, ground: 1 }))
    this.flaps = craft.strips.map(() => flapCache())
  }
  // The air's state as plain data, to go on from exactly here after a reload.
  snapshot() {
    return { lift: [...this.groupLift], downwash: this.downwash, axial: [...this.propState.axial], swirl: [...this.propState.swirl] }
  }
  // Air kept for an airframe cut into other strips does not fit this one, which settles its own.
  restore(s: ReturnType<Aero['snapshot']>) {
    const fits = (from: number[], to: number[]) => from?.length === to.length && from.every(Number.isFinite)
    const { axial, swirl } = this.propState
    if (!fits(s.lift, this.groupLift) || !fits(s.axial, axial) || !fits(s.swirl, swirl) || !Number.isFinite(s.downwash)) return
    this.groupLift = [...s.lift]
    this.downwash = s.downwash
    this.propState.axial = [...s.axial]
    this.propState.swirl = [...s.swirl]
  }

  // The disc's axial and tangential induced velocities at radius r, between its annuli.
  private wake = { axial: 0, swirl: 0 }
  private hubVelScratch: V3 = [0, 0, 0]
  private velScratch: V3 = [0, 0, 0]
  private fvScratch: V3 = [0, 0, 0]
  private chordScratch: V3 = [0, 0, 0]
  private normalScratch: V3 = [0, 0, 0]
  private wakeAt(r: number) {
    const a = this.craft.propeller.annuli,
      s = this.propState
    const w = this.wake
    if (r <= a[0].r) {
      w.axial = s.axial[0]
      w.swirl = (s.swirl[0] * r) / a[0].r
      return w
    }
    for (let j = 1; j < a.length; j++)
      if (r <= a[j].r) {
        const t = (r - a[j - 1].r) / (a[j].r - a[j - 1].r)
        w.axial = s.axial[j - 1] + (s.axial[j] - s.axial[j - 1]) * t
        w.swirl = s.swirl[j - 1] + (s.swirl[j] - s.swirl[j - 1]) * t
        return w
      }
    w.axial = s.axial[a.length - 1]
    w.swirl = s.swirl[a.length - 1]
    return w
  }

  evaluate(input: AeroInput, propIterations = 1): AeroOutput {
    const k = this.craft
    const out = this.out
    const { velocity: v, rates: w, cg, air, surfaces: s } = input
    const wind = input.windOffsets
    const rho = air.density
    const cg0 = cg[0],
      cg1 = cg[1],
      cg2 = cg[2]
    const v0 = v[0],
      v1 = v[1],
      v2 = v[2]
    const w0 = w[0],
      w1 = w[1],
      w2 = w[2]
    let f0 = 0,
      f1 = 0,
      f2 = 0,
      m0 = 0,
      m1 = 0,
      m2 = 0

    // The propeller, in the air its hub meets.
    const p = k.propeller
    const hubVel = this.hubVelScratch
    {
      const r0 = p.hub[0] - cg0,
        r1 = p.hub[1] - cg1,
        r2 = p.hub[2] - cg2
      hubVel[0] = v0 + w1 * r2 - w2 * r1
      hubVel[1] = v1 + w2 * r0 - w0 * r2
      hubVel[2] = v2 + w0 * r1 - w1 * r0
    }
    if (wind) for (let j = 0; j < 3; j++) hubVel[j] -= wind.hub[j]
    const prop = propellerLoad(k, this.propState, input.omega, hubVel, rho, propIterations, out.propeller)
    {
      const r0 = p.hub[0] - cg0,
        r1 = p.hub[1] - cg1,
        r2 = p.hub[2] - cg2
      const pf0 = prop.force[0],
        pf1 = prop.force[1],
        pf2 = prop.force[2]
      f0 += pf0
      f1 += pf1
      f2 += pf2
      m0 += r1 * pf2 - r2 * pf1
      m1 += r2 * pf0 - r0 * pf2
      m2 += r0 * pf1 - r1 * pf0
    }
    // The torque the engine turns it against reacts on the airframe the other way round.
    m0 += prop.moment[0] - p.turning * prop.torque
    m1 += prop.moment[1]
    m2 += prop.moment[2]
    const Ua = Math.max(0, hubVel[0])
    const vi = Math.max(0, prop.induced)

    // The wing's downwash reaches the tail a tail arm's flight later.
    const speed = Math.hypot(v0, v1, v2)
    let wingCL = 0, washed = 0, n = 0
    for (let i = 0; i < k.groups.length; i++) {
      const g = k.groups[i], sum = this.sums[i]
      sum.lift = sum.q = 0
      sum.ground = 1
      if (g.kind === 'wing') {
        if (input.heights) sum.ground = wingGroundFactor(input.heights[i], g.span, g.aspect, this.groupLift[i])
        wingCL += this.groupLift[i]
        // The drag ratio describes flow at the wing, not the tail.
        const h = input.heights ? input.heights[i] / g.span : 3
        washed += this.groupLift[i] * imageFactor(h)
        n++
      } else if (input.heights && g.kind === 'htail') {
        // Retain the simple image approximation on the short stabiliser.
        const h = Math.max(0, input.heights[i]) / g.span
        sum.ground = imageFactor(h)
      }
    }
    wingCL /= Math.max(1, n)
    const target = k.downwash * washed / Math.max(1, n)
    const lag = input.dt > 0 ? 1 - Math.exp(-(input.dt * Math.max(speed, 5)) / Math.max(1, k.tailArm)) : 1
    this.downwash += (target - this.downwash) * lag

    const stab = s.trim > 0 ? -travel.stabDown * s.trim : -travel.stabUp * s.trim
    const caStab = Math.cos(stab),
      saStab = Math.sin(stab)
    const elevator = s.elevator > 0 ? -travel.elevatorUp * s.elevator : -travel.elevatorDown * s.elevator
    const flap = flapDegrees(Math.max(0, Math.min(1, s.flap))) * DEG
    let buffetLeft = 0, buffetRight = 0
    let stallArea = 0,
      wingArea = 0,
      worst = -1,
      alphaSum = 0
    const vel = this.velScratch
    const c = this.c
    const fz = k.fuselage
    const fv = this.fvScratch
    {
      const r0 = fz.at[0] - cg0,
        r1 = fz.at[1] - cg1,
        r2 = fz.at[2] - cg2
      fv[0] = v0 + w1 * r2 - w2 * r1
      fv[1] = v1 + w2 * r0 - w0 * r2
      fv[2] = v2 + w0 * r1 - w1 * r0
    }
    const chordScratch = this.chordScratch,
      normalScratch = this.normalScratch
    for (let si = 0; si < k.strips.length; si++) {
      const strip = k.strips[si]
      const at = strip.at
      const sr0 = at[0] - cg0,
        sr1 = at[1] - cg1,
        sr2 = at[2] - cg2
      vel[0] = v0 + w1 * sr2 - w2 * sr1
      vel[1] = v1 + w2 * sr0 - w0 * sr2
      vel[2] = v2 + w0 * sr1 - w1 * sr0
      // Sampled before the prop wash and tail losses. Interpolate each half separately
      // so a gust on one tip does not leak across the centreline.
      if (wind) {
        if (strip.kind === 'wing') {
          const tip = strip.side < 0 ? wind.left : wind.right
          const t = Math.abs(at[2]) / k.windStations.tip[2]
          for (let j = 0; j < 3; j++) vel[j] -= wind.root[j] + t * (tip[j] - wind.root[j])
        } else {
          for (let j = 0; j < 3; j++) vel[j] -= wind.tail[j]
        }
      }
      if (strip.kind !== 'wing') {
        // The tail sits in the fuselage's boundary layer and the wing's wake, which take about a
        // tenth of its dynamic pressure (DATCOM's usual η = 0.9).
        vel[0] *= TAIL
        vel[1] *= TAIL
        vel[2] *= TAIL
      }
      // The slipstream behind the disc: its axial speed grows to twice the disc's induced velocity
      // as it contracts, and it swirls with the blades.
      const behind = p.hub[0] - at[0]
      if (behind > 0 && vi > 0.1) {
        const dy = at[1] - p.hub[1],
          dz = at[2] - p.hub[2]
        const radial = Math.hypot(dy, dz)
        // Along each streamtube the axial velocity grows to twice the disc's as it contracts
        // (actuator disc: v(x) = v_disc (1 + x/√(x² + R²))), and its swirl keeps its angular
        // momentum, so the swirl at a point comes from the annulus whose streamtube got there.
        const grow = 1 + behind / Math.hypot(behind, p.radius)
        const wake = p.radius * Math.sqrt((Ua + vi) / (Ua + vi * grow))
        const disc = (radial * p.radius) / wake
        const edge = Math.max(0, Math.min(1, (1.05 * p.radius - disc) / (0.1 * p.radius)))
        if (edge > 0) {
          const { axial, swirl } = this.wakeAt(disc)
          // Far behind, the jet has mixed with the air round it and wrapped round the fuselage in
          // its middle: half of its excess speed reaches the tail (judgement; actuator-disc theory
          // alone gave the tail 8 times the free stream's dynamic pressure at full power and 30 kt,
          // and the hands-off airplane looped).
          const mixed = 1 - (1 - MIXED) * Math.min(1, behind / (3 * p.diameter))
          vel[0] += axial * grow * edge * mixed
          // The air's tangential velocity, turning with the blades: v_t (0, −z, y)/r. The fuselage,
          // gear legs and struts it wraps around straighten half of it before the tail (judgement:
          // the whole swirl let the tail take back twice the swirl's own kinetic energy as thrust).
          const vt = radial > 0.05 ? (STRAIGHTENED * p.turning * swirl * grow * edge * disc) / radial : 0
          vel[1] += (vt * dz) / Math.max(radial, 0.05)
          vel[2] -= (vt * dy) / Math.max(radial, 0.05)
        }
      }
      let chord = strip.chord,
        normal = strip.normal
      if (strip.kind === 'htail') {
        // The trim turns the whole stabiliser; downwash comes down on it.
        chordScratch[0] = chord[0] * caStab + normal[0] * saStab
        chordScratch[1] = chord[1] * caStab + normal[1] * saStab
        chordScratch[2] = chord[2] * caStab + normal[2] * saStab
        normalScratch[0] = normal[0] * caStab - chord[0] * saStab
        normalScratch[1] = normal[1] * caStab - chord[1] * saStab
        normalScratch[2] = normal[2] * caStab - chord[2] * saStab
        chord = chordScratch
        normal = normalScratch
        const down = this.downwash * Math.hypot(vel[0], vel[1])
        vel[1] += down
      }
      if (strip.kind === 'wing') {
        // Sidewash: the crossflow round the fuselage in sideslip, potential flow round a circle of
        // the cabin's half depth with the wing on its top (after BL drag.rs's Fuselage::sidewash):
        // u_y = −2U R² s h/(s² + h²)², upwash under the upwind root, downwash on the downwind one.
        // That is the high wing's dihedral effect.
        const R = 0.5 * fz.depth
        const sz = at[2],
          h = R
        const d = sz * sz + h * h
        vel[1] -= (-2 * -fv[2] * R * R * sz * h) / (d * d)
      }
      // The surface's own induced angle, as air coming down through it.
      const g = k.groups[strip.group]
      const sum = this.sums[strip.group]
      const inducedAngle = this.groupLift[strip.group] * g.induced * sum.ground
      const vc0 = dot(vel, chord),
        vn0 = dot(vel, normal)
      const inPlane = Math.hypot(vc0, vn0)
      const vn = vn0 + inducedAngle * inPlane
      const vc = vc0
      const alpha = Math.atan2(-vn, vc)
      let deflection = 0
      const ctl = strip.control
      if (ctl) {
        if (ctl.kind === 'flap') deflection = flap
        else if (ctl.kind === 'aileron') deflection = -strip.side * travel.aileron * s.aileron
        else if (ctl.kind === 'elevator') deflection = elevator
        else deflection = travel.rudder * s.rudder
      }
      const ice = input.surfaceIce
      const localIce = !ice ? input.ice : strip.kind === 'wing'
        ? wingIce(ice, strip.side, Math.abs(at[2]) / k.windStations.tip[2])
        : ice.tail
      coefficients(strip.section, alpha, ctl?.share ?? 0, deflection, localIce, c, undefined, this.flaps[si], strip.kind === 'wing' && !!input.vgs)
      const V2 = vc * vc + vn * vn
      const q = 0.5 * rho * V2 * strip.area
      if (V2 > 1e-4) {
        const V = Math.sqrt(V2)
        // Unit relative motion in the strip's plane, and lift square to it about the span.
        const u0 = (chord[0] * vc + normal[0] * vn) / V,
          u1 = (chord[1] * vc + normal[1] * vn) / V,
          u2 = (chord[2] * vc + normal[2] * vn) / V
        const sp = strip.span
        const l0 = sp[1] * u2 - sp[2] * u1,
          l1 = sp[2] * u0 - sp[0] * u2,
          l2 = sp[0] * u1 - sp[1] * u0
        const sf0 = q * (c.lift * l0 - c.drag * u0),
          sf1 = q * (c.lift * l1 - c.drag * u1),
          sf2 = q * (c.lift * l2 - c.drag * u2)
        f0 += sf0
        f1 += sf1
        f2 += sf2
        const pm = q * strip.chordLength * c.moment
        m0 += sr1 * sf2 - sr2 * sf1 + pm * sp[0]
        m1 += sr2 * sf0 - sr0 * sf2 + pm * sp[1]
        m2 += sr0 * sf1 - sr1 * sf0 + pm * sp[2]
      }
      sum.lift += c.lift * q
      sum.q += q
      if (strip.kind === 'wing') {
        // How far past its stall: from the polar's own peak with this flap.
        const margin = c.margin ?? -1
        // A strip starts to drum just before peak lift. Fade out unloaded fabric
        // at walking speed. These cue thresholds are judgement, not extra forces.
        const onset = Math.min(1, Math.max(0, (margin + 0.04) / 0.12))
        const buffet = strip.area * onset * onset * (3 - 2 * onset) * Math.min(1, V2 / 225)
        if (strip.side < 0) buffetLeft += buffet
        else buffetRight += buffet
        wingArea += strip.area
        alphaSum += alpha * strip.area
        if (margin > 0) stallArea += strip.area
        worst = Math.max(worst, margin)
      }
    }
    // Each surface's lift coefficient for its next induced angle.
    for (let i = 0; i < this.sums.length; i++) {
      const sum = this.sums[i]
      const cl = sum.q > 1e-3 ? sum.lift / sum.q : 0
      this.groupLift[i] += (Math.max(-2.5, Math.min(2.5, cl)) - this.groupLift[i]) * 0.7
    }

    // The fuselage: its drag, the crossflow's drag across it and Munk's moment turning it across
    // the air.
    const fs = Math.hypot(fv[0], fv[1], fv[2])
    if (fs > 0.1) {
      const r0 = fz.at[0] - cg0,
        r1 = fz.at[1] - cg1,
        r2 = fz.at[2] - cg2
      const d = 0.5 * rho * fs * fz.frontal * fz.drag
      const ay = 0.5 * rho * Math.abs(fv[1]) * fz.side * 0.7 * fz.across,
        az = 0.5 * rho * Math.abs(fv[2]) * fz.side * fz.across
      // The flat-sided cabin and tail cone as a low-aspect-ratio lifting body in sideslip: Jones's
      // slender-wing C_L,α = πA/2 on its side area, A = depth²/side (R. T. Jones, NACA Report 835).
      const slab = (Math.PI / 2) * ((fz.depth * fz.depth) / fz.side) * fz.side
      const ff0 = -d * fv[0],
        ff1 = -d * fv[1] - ay * fv[1],
        ff2 = -d * fv[2] - az * fv[2] - 0.5 * rho * slab * fv[2] * Math.abs(fv[0])
      f0 += ff0
      f1 += ff1
      f2 += ff2
      // M = ρ Vol (k₂ − k₁) (v·x̂)(v × x̂): ½ρV² Vol (k₂−k₁) sin 2α, nose further from the air.
      const munk = rho * fz.volume * fz.munk * fv[0]
      m0 += r1 * ff2 - r2 * ff1
      m1 += r2 * ff0 - r0 * ff2 + munk * fv[2]
      m2 += r0 * ff1 - r1 * ff0 - munk * fv[1]
    }
    // Struts, gear, wires and tyres: drag areas at their places.
    for (let i = 0; i < k.drags.length; i++) {
      const d = k.drags[i]
      const r0 = d.at[0] - cg0,
        r1 = d.at[1] - cg1,
        r2 = d.at[2] - cg2
      const dv0 = v0 + w1 * r2 - w2 * r1,
        dv1 = v1 + w2 * r0 - w0 * r2,
        dv2 = v2 + w0 * r1 - w1 * r0
      const vs = Math.hypot(dv0, dv1, dv2)
      const f = 0.5 * rho * vs * d.area * (1 + input.ice * 0.5)
      const df0 = -f * dv0,
        df1 = -f * dv1,
        df2 = -f * dv2
      f0 += df0
      f1 += df1
      f2 += df2
      m0 += r1 * df2 - r2 * df1
      m1 += r2 * df0 - r0 * df2
      m2 += r0 * df1 - r1 * df0
    }

    out.force[0] = f0
    out.force[1] = f1
    out.force[2] = f2
    out.moment[0] = m0
    out.moment[1] = m1
    out.moment[2] = m2
    out.lift = wingCL
    out.buffetLeft = wingArea ? 2 * buffetLeft / wingArea : 0
    out.buffetRight = wingArea ? 2 * buffetRight / wingArea : 0
    out.stalled = wingArea ? stallArea / wingArea : 0
    out.margin = worst
    out.wingAlpha = wingArea ? alphaSum / wingArea : 0
    return out
  }
}
