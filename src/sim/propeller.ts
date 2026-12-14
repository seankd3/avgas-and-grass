// The propeller by blade elements (after Build Lab's `crates/aero/src/propeller.rs`): each annulus
// of the disc is a strip of blade with the Clark Y's polar, its own momentum and Prandtl's tip
// loss, taken at four places round the disc so that air meeting the disc at an angle loads the
// descending blade more than the rising one. P-factor, the off-axis force and the torque all come
// out of it. Each step starts from the last step's induced velocities and takes a few relaxed
// momentum iterations, so it converges over a few steps the way the real inflow settles.

import { coefficients, type Coefficients } from './polar'
import type { Craft, V3 } from './parts/compile'

const PLACES = 4

export class PropellerState {
  axial: number[]
  swirl: number[]
  constructor(n: number) {
    this.axial = new Array(n).fill(0)
    this.swirl = new Array(n).fill(0)
  }
}

export type PropellerLoad = {
  thrust: number // N along the shaft, forward
  torque: number // N m the air resists the propeller with
  force: V3 // the whole force on the airframe at the hub, body frame
  moment: V3 // about the hub from the uneven loading (P-factor), body frame
  induced: number // mean axial induced velocity at the disc, m/s
  swirl: number // mean swirl angular velocity at the disc, rad/s (in the turning's sense)
  power: number // W absorbed
}

const c: Coefficients = { lift: 0, drag: 0, moment: 0 }

// The load on the propeller turning at `omega` rad/s with the hub moving through the air at
// `inflow` (body frame, m/s), in air of `density`. `iterations` momentum passes.
export function propellerLoad(
  craft: Craft,
  state: PropellerState,
  omega: number,
  inflow: V3,
  density: number,
  iterations = 2,
  out: PropellerLoad = { thrust: 0, torque: 0, force: [0, 0, 0], moment: [0, 0, 0], induced: 0, swirl: 0, power: 0 },
) {
  const p = craft.propeller
  const B = p.count,
    R = p.radius,
    turn = p.turning
  const Ua = inflow[0]
  const vy = inflow[1],
    vz = inflow[2]
  const w = B / PLACES
  let T = 0,
    Q = 0,
    fy = 0,
    fz = 0,
    my = 0,
    mz = 0
  const n = p.annuli.length
  for (let pass = 0; pass < iterations; pass++) {
    const last = pass === iterations - 1
    T = Q = fy = fz = my = mz = 0
    for (let j = 0; j < n; j++) {
      const { r, dr, chord, pitch, section } = p.annuli[j]
      const v = state.axial[j],
        u = state.swirl[j]
      let dT = 0,
        dQ = 0,
        phiSum = 0
      for (let k = 0; k < PLACES; k++) {
        const psi = (k * 2 * Math.PI) / PLACES
        const cs = Math.cos(psi),
          sn = Math.sin(psi)
        // The blade's direction of travel there, and the air across the disc along it.
        const ty = -turn * sn,
          tz = turn * cs
        const Ut = omega * r + vy * ty + vz * tz
        const Wa = Ua + v,
          Wt = Ut - u
        const phi = Math.atan2(Wa, Wt)
        const W2 = Wa * Wa + Wt * Wt
        coefficients(section, pitch - phi, 0, 0, 0, c, 1.11 + 0.018 * 10)
        const L = 0.5 * density * W2 * chord * c.lift,
          D = 0.5 * density * W2 * chord * c.drag
        const t = (L * Math.cos(phi) - D * Math.sin(phi)) * dr * w
        const f = (L * Math.sin(phi) + D * Math.cos(phi)) * dr * w
        dT += t
        dQ += f * r
        phiSum += phi
        if (last) {
          fy -= f * ty
          fz -= f * tz
          // The thrust at (0, r cos ψ, r sin ψ) from the hub: r e_r × T x̂.
          my += t * r * sn
          mz -= t * r * cs
        }
      }
      T += dT
      Q += dQ
      // Momentum with Prandtl's tip loss on the annulus.
      const phi = Math.max(0.02, Math.abs(phiSum / PLACES))
      const F = Math.max(0.05, (2 / Math.PI) * Math.acos(Math.exp(-((B / 2) * (R - r)) / (r * Math.sin(phi)))))
      const area = 4 * Math.PI * r * density * F * dr
      const X = dT / area
      const target = X >= -(Ua * Ua) / 4 ? -Ua / 2 + Math.sqrt((Ua * Ua) / 4 + X) : -Ua / 2
      state.axial[j] = v + 0.5 * (target - v)
      const through = Math.max(1, Math.abs(Ua + state.axial[j]))
      state.swirl[j] = u + 0.5 * (dQ / (area * r * through) - u)
    }
  }
  let ind = 0,
    sw = 0,
    weight = 0
  for (let j = 0; j < n; j++) {
    const { r, dr } = p.annuli[j]
    ind += state.axial[j] * r * dr
    sw += (state.swirl[j] / r) * r * dr
    weight += r * dr
  }
  out.thrust = T
  out.torque = Q
  out.force[0] = T
  out.force[1] = fy
  out.force[2] = fz
  out.moment[0] = 0
  out.moment[1] = my
  out.moment[2] = mz
  out.induced = ind / weight
  out.swirl = sw / weight
  out.power = Q * omega
  return out
}

// The speed (rad/s) at which the propeller, held still in the air, absorbs `torque` (bisection).
export function staticSpeed(craft: Craft, torque: (omega: number) => number, density = 1.225) {
  let lo = 50,
    hi = 400
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    const s = new PropellerState(craft.propeller.annuli.length)
    let load = propellerLoad(craft, s, mid, [0, 0, 0], density, 40)
    load = propellerLoad(craft, s, mid, [0, 0, 0], density, 20)
    if (torque(mid) > load.torque) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
