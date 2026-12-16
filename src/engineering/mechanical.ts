// Drivetrains. Rotating groups locked together by gears and gripping belts form one degree of
// freedom each; torques from motors, generators, wind rotors and winch loads are summed through the
// ratios (power-consistent: Q = Σ nᵢτᵢ, J = Σ nᵢ²Jᵢ) and integrated linearly-implicitly so stiff
// electrical damping stays stable at long steps. Bearing and seal friction and sled friction are
// Coulomb. A belt that is asked for more torque than its tension and wrap can grip (Euler-Eytelwein
// capstan, T₁/T₂ = e^{μθ}) slips; a gear tooth past its Lewis bending limit breaks; a cable past its
// breaking load snaps.
//
// Wind rotor: actuator-disc power P = ½ρAv³·Cp(λ) (Burton et al., Wind Energy Handbook 2nd ed. ch. 3).

import { torqueConstant } from './electrical'
import { lerpTable } from './math'
import type { Env, MachineModel } from './model'
import { addHeat, fail, type MachineState } from './state'

// Grease thickening: a sealed bearing's drag rises steeply in the cold (SKF, low-temperature greases).
const SEAL_COLD: readonly [number, number][] = [[-40, 5], [-30, 3.5], [-20, 2.3], [0, 1.4], [20, 1]]

export const airDensity = (tempC: number, pressurePa = 101325) => pressurePa / (287.05 * (tempC + 273.15))

type GroupLoad = { tau: number; damping: number; coulomb: number; inertia: number }

/** The torque a wind rotor gives at a speed, and its slope, about its own axis. */
export function rotorTorque(radiusM: number, cpMax: number, tsrOpt: number, wind: number, omega: number, rho: number) {
  if (wind < 0.1) return { tau: 0, slope: 0 }
  const lambda = Math.max(0, (omega * radiusM) / wind)
  const cq = cpMax * (2 / tsrOpt - lambda / (tsrOpt * tsrOpt))
  const k = 0.5 * rho * Math.PI * radiusM ** 3 * wind * wind
  return { tau: k * cq, slope: (k * cpMax * radiusM) / (wind * tsrOpt * tsrOpt) }
}

export function stepMechanical(model: MachineModel, state: MachineState, dt: number, env: Env) {
  const G = model.groups
  if (G.length === 0) return
  const temp = (p: string) => state.temp.get(p) ?? env.ambientTempC
  const loads: GroupLoad[] = G.map((g) => ({ tau: 0, damping: 0, coulomb: 0, inertia: g.inertia }))
  state.partTorque.clear()

  // Machines: τ = Kt·i about their own shaft.
  model.elements.forEach((e, i) => {
    if (e.spec.kind !== 'machine') return
    const g = model.groupOf.get(e.part)
    if (g === undefined) return
    const sign = G[g].members.find((m) => m.part === e.part)!.sign
    const kt = torqueConstant(e.spec.kvRpmPerV)
    const tau = kt * state.current[i]
    state.partTorque.set(e.part, tau)
    loads[g].tau += sign * tau
    if (!state.open[i]) loads[g].damping += (kt * kt) / e.spec.armatureOhm
  })
  // Wind rotors.
  const rho = airDensity(env.ambientTempC, env.pressurePa)
  G.forEach((g, k) => {
    for (const m of g.members) {
      const t = m.spec.turbine
      if (!t) continue
      const wind = model.inZone.has(m.part) ? 0 : env.windSpeedMs
      const { tau, slope } = rotorTorque(t.radiusM, t.cpMax, t.tsrOpt, wind, m.sign * state.omega[k], rho)
      state.partTorque.set(m.part, tau)
      loads[k].tau += m.sign * tau
      loads[k].damping += slope
    }
  })
  // Bearings: μ·F·d/2 plus seal drag, thicker when cold.
  const bearingTorque = model.bearings.map((b) => b.frictionCoeff * b.radialN * (b.boreMm / 2000) + b.sealTorqueNm * lerpTable(SEAL_COLD, temp(b.part)))
  model.bearings.forEach((b, k) => (loads[b.group].coulomb += bearingTorque[k]))
  // Winch payloads: the cable pulls the drum back by the sled's weight down the slope.
  const g0 = env.gravity
  model.payloads.forEach((p, k) => {
    if (state.snapped[k]) return
    const along = p.massKg * g0 * Math.sin(p.slopeRad)
    loads[p.group].tau -= p.sign * along * p.radiusM
    loads[p.group].coulomb += p.massKg * g0 * p.frictionCoeff * Math.cos(p.slopeRad) * p.radiusM
    loads[p.group].inertia += p.massKg * p.radiusM ** 2
  })
  // Slipping belts rub at their limit, opposing the slip.
  model.couplings.forEach((c, k) => {
    if (!state.slipping[k] || state.broken[k]) return
    const slip = state.omega[c.b] - c.ratio * state.omega[c.a]
    const s = Math.sign(slip)
    loads[c.b].tau -= s * c.limitNm
    loads[c.a].tau += c.ratio * s * c.limitNm
  })

  // Drives: groups joined by locked couplings, each with ω_g = n_g·ω_root.
  const locked = model.couplings.map((_, k) => !state.slipping[k] && !state.broken[k])
  const n = new Float64Array(G.length)
  const drive = new Int32Array(G.length).fill(-1)
  const drives: number[][] = []
  const binding = new Set<number>()
  for (let r = 0; r < G.length; r++) {
    if (drive[r] >= 0) continue
    const id = drives.length
    const members = [r]
    drive[r] = id
    n[r] = 1
    for (let q = 0; q < members.length; q++) {
      const g = members[q]
      model.couplings.forEach((c, k) => {
        if (!locked[k]) return
        const [other, ratio] = c.a === g ? [c.b, c.ratio] : c.b === g ? [c.a, 1 / c.ratio] : [-1, 0]
        if (other < 0) return
        const want = n[g] * ratio
        if (drive[other] === id) {
          if (Math.abs(n[other] - want) > 1e-6 * Math.max(1, Math.abs(want))) binding.add(id)
          return
        }
        drive[other] = id
        n[other] = want
        members.push(other)
      })
    }
    drives.push(members)
  }

  const old = Float64Array.from(state.omega)
  drives.forEach((members, id) => {
    const root = members[0]
    if (binding.has(id)) {
      for (const g of members) state.omega[g] = 0
      for (const g of members) for (const m of G[g].members) fail(state, m.part, 'drivetrain binds: its gear ratios disagree around a loop')
      return
    }
    let J = 0, Q = 0, B = 0, C = 0
    for (const g of members) {
      const l = loads[g]
      J += l.inertia * n[g] * n[g]
      Q += l.tau * n[g]
      B += l.damping * n[g] * n[g]
      C += l.coulomb * Math.abs(n[g])
    }
    const w = state.omega[root]
    const denom = Math.max(J + dt * B, 1e-12)
    let next: number
    if (w === 0 && Math.abs(Q) <= C) next = 0
    else {
      const dir = w !== 0 ? Math.sign(w) : Math.sign(Q)
      next = w + (dt * (Q - dir * C)) / denom
      if (w !== 0 && Math.sign(next) !== Math.sign(w) && Math.abs(Q) <= C) next = 0
    }
    for (const g of members) state.omega[g] = n[g] * next
  })

  // Bearing losses become heat.
  model.bearings.forEach((b, k) => {
    const loss = bearingTorque[k] * Math.abs(state.omega[b.group])
    state.bearingLossW.set(b.part, loss)
    if (loss > 0) addHeat(state, b.part, loss)
  })

  // What each locked coupling transmits: the torque the far side needs to follow (J·α − Q).
  model.couplings.forEach((c, k) => {
    if (!locked[k]) {
      state.couplingTorque[k] = state.slipping[k] ? Math.sign(state.omega[c.b] - c.ratio * state.omega[c.a]) * -c.limitNm : 0
      if (state.slipping[k] && Math.abs(state.omega[c.b] - c.ratio * state.omega[c.a]) < 0.05) state.slipping[k] = 0
      return
    }
    const id = drive[c.b]
    const side = new Set([c.b])
    const queue = [c.b]
    while (queue.length) {
      const g = queue.pop()!
      model.couplings.forEach((d, j) => {
        if (j === k || !locked[j]) return
        const other = d.a === g ? d.b : d.b === g ? d.a : -1
        if (other >= 0 && !side.has(other) && drive[other] === id) side.add(other), queue.push(other)
      })
    }
    const root = drives[id][0]
    const alpha = (state.omega[root] - old[root]) / dt
    let JS = 0, QS = 0
    for (const g of side) {
      JS += loads[g].inertia * n[g] * n[g]
      QS += loads[g].tau * n[g] - Math.sign(state.omega[root]) * loads[g].coulomb * Math.abs(n[g])
    }
    const torque = (JS * alpha - QS) / n[c.b]
    state.couplingTorque[k] = torque
    if (Math.abs(torque) > c.limitNm) {
      if (c.kind === 'belt') state.slipping[k] = 1
      else {
        state.broken[k] = 1
        fail(state, c.partB, `gear tooth broke: ${Math.abs(torque).toFixed(0)} N·m past its ${c.limitNm.toFixed(0)} N·m Lewis bending limit`)
      }
    }
  })

  // Payloads follow the drum: reel-in speed, cable tension, breaking load.
  model.payloads.forEach((p, k) => {
    if (state.snapped[k]) return
    const reel = p.sign * state.omega[p.group]
    const a = (p.sign * (state.omega[p.group] - old[p.group]) / dt) * p.radiusM
    const v = reel * p.radiusM
    const fr = p.massKg * g0 * p.frictionCoeff * Math.cos(p.slopeRad)
    const tension = Math.max(0, p.massKg * (g0 * Math.sin(p.slopeRad) + a) + (v !== 0 ? Math.sign(v) * fr : 0))
    state.payloadSpeed[k] = v
    state.payloadM[k] += v * dt
    state.cableTension[k] = tension
    if (tension > p.breakN) {
      state.snapped[k] = 1
      state.cableTension[k] = 0
      fail(state, p.drum, `cable snapped: ${(tension / 1000).toFixed(1)} kN past its ${(p.breakN / 1000).toFixed(1)} kN breaking strength`)
    }
  })
}

