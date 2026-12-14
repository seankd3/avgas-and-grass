// The air on N72AK, by strips: the wing, the horizontal tail and the fin are each cut into strips
// (./parts/compile.ts), and each strip reads its section's polar with its own local air: the
// body's motion, its rotation × r (roll damping, adverse yaw, the inside wing in a turn), sideslip
// across its dihedral, the propeller's slipstream and swirl where it reaches, the wing's downwash
// at the tail, late, and its own surface's induced angle, which the ground's image weakens (ground
// effect). Nothing is added for any behaviour: stall, wing drop, spin, slip and P-factor come out
// of the strips, the propeller and the fuselage.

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

export type AeroInput = {
  velocity: V3 // the centre of gravity's velocity through the air, body frame (forward, up, right)
  rates: V3 // body angular velocity: (roll right, yaw left, pitch up), rad/s
  cg: V3
  air: Air
  ice: number // airframe ice 0..1
  height: number // the wing's height above the ground, m
  surfaces: Surfaces
  omega: number // propeller speed, rad/s
  dt: number // time since the last evaluation (0: settle the lags at once)
}

export type AeroOutput = {
  force: V3 // body frame, N
  moment: V3 // body frame about the centre of gravity, N m
  propeller: PropellerLoad
  lift: number // wing lift coefficient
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

// The ground's image (McCormick): the induced angle at height h over span b falls by this factor.
export const groundFactor = (h: number, b: number) => {
  const x = (16 * Math.max(0, h)) / b
  return (x * x) / (1 + x * x)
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
    stalled: 0,
    margin: -1,
    wingAlpha: 0,
  }
  private sums: { lift: number; q: number }[]
  private flaps: FlapShift[]
  constructor(craft: Craft) {
    this.flaps = craft.strips.map(() => flapCache())
    this.craft = craft
    this.propState = new PropellerState(craft.propeller.annuli.length)
    this.groupLift = craft.groups.map(() => 0)
    this.sums = craft.groups.map(() => ({ lift: 0, q: 0 }))
  }
  // Swap in another compiled craft (a part fitted or the tyres changed) keeping the air's state.
  refit(craft: Craft) {
    if (craft.groups.length !== this.craft.groups.length) this.groupLift = craft.groups.map(() => 0)
    if (craft.propeller.annuli.length !== this.craft.propeller.annuli.length)
      this.propState = new PropellerState(craft.propeller.annuli.length)
    this.craft = craft
    this.sums = craft.groups.map(() => ({ lift: 0, q: 0 }))
    this.flaps = craft.strips.map(() => flapCache())
  }

  // The disc's axial and tangential induced velocities at radius r, between its annuli.
  private wake = { axial: 0, swirl: 0 }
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
    const rho = air.density
    const F: V3 = [0, 0, 0],
      M: V3 = [0, 0, 0]
    const apply = (at: V3, f0: number, f1: number, f2: number) => {
      const r0 = at[0] - cg[0],
        r1 = at[1] - cg[1],
        r2 = at[2] - cg[2]
      F[0] += f0
      F[1] += f1
      F[2] += f2
      M[0] += r1 * f2 - r2 * f1
      M[1] += r2 * f0 - r0 * f2
      M[2] += r0 * f1 - r1 * f0
    }
    // The velocity of a point fixed to the airframe through the air.
    const pointVelocity = (at: V3, o: V3) => {
      const r0 = at[0] - cg[0],
        r1 = at[1] - cg[1],
        r2 = at[2] - cg[2]
      o[0] = v[0] + w[1] * r2 - w[2] * r1
      o[1] = v[1] + w[2] * r0 - w[0] * r2
      o[2] = v[2] + w[0] * r1 - w[1] * r0
      return o
    }

    // The propeller, in the air its hub meets.
    const p = k.propeller
    const hubVel = pointVelocity(p.hub, [0, 0, 0])
    const prop = propellerLoad(k, this.propState, input.omega, hubVel, rho, propIterations, out.propeller)
    apply(p.hub, prop.force[0], prop.force[1], prop.force[2])
    // The torque the engine turns it against reacts on the airframe the other way round.
    M[0] += prop.moment[0] - p.turning * prop.torque
    M[1] += prop.moment[1]
    M[2] += prop.moment[2]
    const Ua = Math.max(0, hubVel[0])
    const vi = Math.max(0, prop.induced)

    // The wing's downwash reaches the tail a tail arm's flight later.
    const speed = Math.hypot(v[0], v[1], v[2])
    const wingGroups = k.groups.map((g) => g.kind === 'wing')
    let wingCL = 0,
      n = 0
    k.groups.forEach((g, i) => {
      if (wingGroups[i]) (wingCL += this.groupLift[i]), n++
    })
    wingCL /= Math.max(1, n)
    const wing = k.wing
    const ground = groundFactor(input.height, wing.span)
    // The downwash at the tail from the wing's lift (DATCOM's gradient, ./parts/compile.ts),
    // weakened near the ground like the wing's own induced angle.
    const target = k.downwash * wingCL * ground
    const lag = input.dt > 0 ? 1 - Math.exp(-(input.dt * Math.max(speed, 5)) / Math.max(1, k.tailArm)) : 1
    this.downwash += (target - this.downwash) * lag

    for (const sum of this.sums) (sum.lift = 0), (sum.q = 0)
    const stab = s.trim > 0 ? -travel.stabDown * s.trim : -travel.stabUp * s.trim
    const elevator = s.elevator > 0 ? -travel.elevatorUp * s.elevator : -travel.elevatorDown * s.elevator
    const flap = flapDegrees(Math.max(0, Math.min(1, s.flap))) * DEG
    let stallArea = 0,
      wingArea = 0,
      worst = -1,
      alphaSum = 0
    const vel: V3 = [0, 0, 0]
    const c = this.c
    const fv0 = pointVelocity(k.fuselage.at, [0, 0, 0])
    for (let si = 0; si < k.strips.length; si++) {
      const strip = k.strips[si]
      pointVelocity(strip.at, vel)
      if (strip.kind !== 'wing') {
        // The tail sits in the fuselage's boundary layer and the wing's wake, which take about a
        // tenth of its dynamic pressure (DATCOM's usual η = 0.9).
        vel[0] *= TAIL
        vel[1] *= TAIL
        vel[2] *= TAIL
      }
      // The slipstream behind the disc: its axial speed grows to twice the disc's induced velocity
      // as it contracts, and it swirls with the blades.
      const behind = p.hub[0] - strip.at[0]
      if (behind > 0 && vi > 0.1) {
        const dy = strip.at[1] - p.hub[1],
          dz = strip.at[2] - p.hub[2]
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
        const ca = Math.cos(stab),
          sa = Math.sin(stab)
        chord = [chord[0] * ca + normal[0] * sa, chord[1] * ca + normal[1] * sa, chord[2] * ca + normal[2] * sa]
        normal = [normal[0] * ca - strip.chord[0] * sa, normal[1] * ca - strip.chord[1] * sa, normal[2] * ca - strip.chord[2] * sa]
        const down = this.downwash * Math.hypot(vel[0], vel[1])
        vel[1] += down
      }
      if (strip.kind === 'wing') {
        // Sidewash: the crossflow round the fuselage in sideslip, potential flow round a circle of
        // the cabin's half depth with the wing on its top (after BL drag.rs's Fuselage::sidewash):
        // u_y = −2U R² s h/(s² + h²)², upwash under the upwind root, downwash on the downwind one.
        // That is the high wing's dihedral effect.
        const R = 0.5 * k.fuselage.depth
        const sz = strip.at[2],
          h = R
        const d = sz * sz + h * h
        vel[1] -= (-2 * -fv0[2] * R * R * sz * h) / (d * d)
      }
      // The surface's own induced angle, as air coming down through it.
      const g = k.groups[strip.group]
      const groundHere = g.kind === 'vtail' ? 1 : g.kind === 'wing' ? ground : groundFactor(input.height - 1, g.span)
      const inducedAngle = this.groupLift[strip.group] * g.induced * groundHere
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
      coefficients(strip.section, alpha, ctl?.share ?? 0, deflection, input.ice, c, undefined, this.flaps[si])
      const V2 = vc * vc + vn * vn
      const q = 0.5 * rho * V2 * strip.area
      if (V2 > 1e-4) {
        const V = Math.sqrt(V2)
        // Unit relative motion in the strip's plane, and lift square to it about the span.
        const m0 = (chord[0] * vc + normal[0] * vn) / V,
          m1 = (chord[1] * vc + normal[1] * vn) / V,
          m2 = (chord[2] * vc + normal[2] * vn) / V
        const sp = strip.span
        const l0 = sp[1] * m2 - sp[2] * m1,
          l1 = sp[2] * m0 - sp[0] * m2,
          l2 = sp[0] * m1 - sp[1] * m0
        apply(strip.at, q * (c.lift * l0 - c.drag * m0), q * (c.lift * l1 - c.drag * m1), q * (c.lift * l2 - c.drag * m2))
        const pm = q * strip.chordLength * c.moment
        M[0] += pm * sp[0]
        M[1] += pm * sp[1]
        M[2] += pm * sp[2]
      }
      const sum = this.sums[strip.group]
      sum.lift += c.lift * q
      sum.q += q
      if (strip.kind === 'wing') {
        // How far past its stall: from the polar's own peak with this flap.
        const margin = c.margin ?? -1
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
      this.groupLift[i] += (Math.max(-2.5, Math.min(2.5, cl)) - this.groupLift[i]) * (input.dt > 0 ? 0.7 : 0.7)
    }

    // The fuselage: its drag, the crossflow's drag across it and Munk's moment turning it across
    // the air.
    const fz = k.fuselage
    const fv = pointVelocity(fz.at, [0, 0, 0])
    const fs = Math.hypot(fv[0], fv[1], fv[2])
    if (fs > 0.1) {
      const d = 0.5 * rho * fs * fz.frontal * fz.drag
      apply(fz.at, -d * fv[0], -d * fv[1], -d * fv[2])
      // Crossflow: the side in sideslip, about 0.7 of it from below (judgement: the plan view).
      const ay = 0.5 * rho * Math.abs(fv[1]) * fz.side * 0.7 * fz.across,
        az = 0.5 * rho * Math.abs(fv[2]) * fz.side * fz.across
      apply(fz.at, 0, -ay * fv[1], -az * fv[2])
      // The flat-sided cabin and tail cone as a low-aspect-ratio lifting body in sideslip: Jones's
      // slender-wing C_L,α = πA/2 on its side area, A = depth²/side (R. T. Jones, NACA Report 835).
      const slab = (Math.PI / 2) * ((fz.depth * fz.depth) / fz.side) * fz.side
      apply(fz.at, 0, 0, -0.5 * rho * slab * fv[2] * Math.abs(fv[0]))
      // M = ρ Vol (k₂ − k₁) (v·x̂)(v × x̂): ½ρV² Vol (k₂−k₁) sin 2α, nose further from the air.
      const munk = rho * fz.volume * fz.munk * fv[0]
      M[1] += munk * fv[2]
      M[2] += -munk * fv[1]
    }
    // Struts, gear, wires and tyres: drag areas at their places.
    for (const d of k.drags) {
      pointVelocity(d.at, vel)
      const vs = Math.hypot(vel[0], vel[1], vel[2])
      const f = 0.5 * rho * vs * d.area * (1 + input.ice * 0.5)
      apply(d.at, -f * vel[0], -f * vel[1], -f * vel[2])
    }

    out.force[0] = F[0]
    out.force[1] = F[1]
    out.force[2] = F[2]
    out.moment[0] = M[0]
    out.moment[1] = M[1]
    out.moment[2] = M[2]
    out.lift = wingCL
    out.stalled = wingArea ? stallArea / wingArea : 0
    out.margin = worst
    out.wingAlpha = wingArea ? alphaSum / wingArea : 0
    return out
  }
}
