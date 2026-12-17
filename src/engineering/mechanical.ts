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

// Applied at a real rotor port before solving the whole train. The resistance
// opposes rotation in either direction, including across a reversing gear.
export type ShaftLoad = { path: string; torqueNm?: number; resistanceNm?: number; limitRadS?: number }
export function stepMechanical(model: MachineModel, state: MachineState, dt: number, env: Env, external?: readonly ShaftLoad[]) {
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
  if (external) for (const x of external) {
    const g = model.groupOf.get(x.path)
    if (g === undefined) continue
    const sign = G[g].members.find(m => m.part === x.path)!.sign
    const resistance = x.resistanceNm ?? 0
    const torque = x.torqueNm ?? 0
    const omega = state.omega[g] * sign
    // Reduce applied torque near governed or synchronous speed.
    const drive = x.limitRadS ? torque * Math.max(0, Math.min(1, (1 - omega / x.limitRadS) * 12)) : torque
    loads[g].tau += drive * sign
    loads[g].coulomb += resistance
    state.partTorque.set(x.path, (state.partTorque.get(x.path) ?? 0) + drive - Math.sign(omega) * resistance)
  }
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
  // Slipping belts rub at their limit, opposing the slip. `rubbing` is the torque each puts on pulley b.
  const rubbing = new Float64Array(model.couplings.length)
  const rub = (k: number, torqueOnB: number) => {
    const c = model.couplings[k]
    rubbing[k] = torqueOnB
    loads[c.b].tau += torqueOnB
    loads[c.a].tau -= c.ratio * torqueOnB
  }
  model.couplings.forEach((c, k) => {
    if (state.slipping[k] && !state.broken[k]) rub(k, -Math.sign(state.omega[c.b] - c.ratio * state.omega[c.a]) * c.limitNm)
  })

  // Solve the drives with the belts that grip. A gripping belt asked for more than it can carry slips
  // on this very step, rubbing at its limit in the direction it was asked to drive, and the drives are
  // solved again without it: a belt never transmits more than its capstan limit, even for one step.
  const old = Float64Array.from(state.omega)
  const wasSlipping = Uint8Array.from(state.slipping)
  let plan = solveDrives(model, state, loads, old, dt)
  for (;;) {
    let slipped = false
    model.couplings.forEach((c, k) => {
      if (c.kind !== 'belt' || !plan.locked[k]) return
      const needed = transmitted(model, plan, loads, old, k, dt)
      if (Math.abs(needed) <= c.limitNm) return
      state.slipping[k] = 1
      rub(k, Math.sign(needed) * c.limitNm)
      slipped = true
    })
    if (!slipped) break
    plan = solveDrives(model, state, loads, old, dt)
  }
  for (const id of plan.binding)
    for (const g of plan.drives[id]) for (const m of G[g].members) fail(state, m.part, 'drivetrain binds: its gear ratios disagree around a loop')
  state.omega.set(plan.omega)

  // Bearing losses become heat.
  model.bearings.forEach((b, k) => {
    const loss = bearingTorque[k] * Math.abs(state.omega[b.group])
    state.bearingLossW.set(b.part, loss)
    if (loss > 0) addHeat(state, b.part, loss)
  })

  // What each coupling transmits: a locked one the torque the far side needs to follow (J·α − Q);
  // a slipping belt its rubbing torque, until the pulleys come back into step and it grips again.
  model.couplings.forEach((c, k) => {
    if (!plan.locked[k]) {
      state.couplingTorque[k] = state.slipping[k] && !state.broken[k] ? rubbing[k] : 0
      const slip = state.omega[c.b] - c.ratio * state.omega[c.a]
      const before = old[c.b] - c.ratio * old[c.a]
      // A belt that slipped on an earlier step grips again once the pulleys are back in step.
      if (wasSlipping[k] && state.slipping[k] && (Math.abs(slip) < 0.05 || Math.sign(slip) !== Math.sign(before))) state.slipping[k] = 0
      return
    }
    const torque = transmitted(model, plan, loads, old, k, dt)
    state.couplingTorque[k] = torque
    if (c.kind === 'gear' && Math.abs(torque) > c.limitNm) {
      state.broken[k] = 1
      fail(state, c.partB, `gear tooth broke: ${Math.abs(torque).toFixed(0)} N·m past its ${c.limitNm.toFixed(0)} N·m Lewis bending limit`)
    }
  })

  // Payloads follow the drum: reel-in speed, cable tension, breaking load. The rope is only so long:
  // fully reeled in, the sled is hard against the drum and the stop's reaction is the rope's tension.
  model.payloads.forEach((p, k) => {
    if (state.snapped[k]) return
    const reel = p.sign * state.omega[p.group]
    const a = (p.sign * (state.omega[p.group] - old[p.group]) / dt) * p.radiusM
    const v = reel * p.radiusM
    const fr = p.massKg * g0 * p.frictionCoeff * Math.cos(p.slopeRad)
    const along = p.massKg * g0 * Math.sin(p.slopeRad)
    const stop = plan.stops.get(k)
    // Reeled fully in, the drum's pull against the stop is the tension; paid fully out, the rope's
    // anchored end holds the sled where it stands.
    const tension = stop?.end === 'in'
      ? Math.max(0, along - (p.sign * stop.reactionNm) / p.radiusM)
      : stop?.end === 'out'
        ? Math.max(0, along)
        : Math.max(0, p.massKg * (g0 * Math.sin(p.slopeRad) + a) + (v !== 0 ? Math.sign(v) * fr : 0))
    state.payloadSpeed[k] = v
    state.payloadM[k] = Math.max(0, Math.min(p.cableLengthM, state.payloadM[k] + v * dt))
    state.cableTension[k] = tension
    if (tension > p.breakN) {
      state.snapped[k] = 1
      state.cableTension[k] = 0
      fail(state, p.drum, `cable snapped: ${(tension / 1000).toFixed(1)} kN past its ${(p.breakN / 1000).toFixed(1)} kN breaking strength`)
    }
  })
}

type DrivePlan = {
  readonly locked: readonly boolean[]
  /** Each group's speed as a multiple of its drive's root speed. */
  readonly n: Float64Array
  readonly drive: Int32Array
  readonly drives: readonly number[][]
  readonly binding: ReadonlySet<number>
  /** Group speeds at the end of the step. */
  readonly omega: Float64Array
  /** Friction sign applied to each drive during the solve (0 if held statically at rest). */
  readonly driveDir: Float64Array
  /** Torque each group takes from a cable end-stop, about its own axis. */
  readonly stopTau: Float64Array
  /** Payloads held at a cable end this step, with the stop's torque on their drum (drum axis). */
  readonly stops: ReadonlyMap<number, { end: 'in' | 'out'; reactionNm: number }>
  /** Drives held at a cable end-stop this step: they carry steady torques, not their arrest. */
  readonly atStop: ReadonlySet<number>
}

/**
 * Groups joined by gripping couplings turn as one drive (ω_g = n_g·ω_root); integrate each drive
 * linearly-implicitly, holding it at a cable's end-stop if it would reel past one. Pure: the state's
 * speeds are not touched, so the caller can re-plan after a belt slips.
 */
function solveDrives(model: MachineModel, state: MachineState, loads: readonly GroupLoad[], old: Float64Array, dt: number): DrivePlan {
  const G = model.groups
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

  const omega = new Float64Array(G.length)
  const driveDir = new Float64Array(drives.length)
  const stopTau = new Float64Array(G.length)
  const stops = new Map<number, { end: 'in' | 'out'; reactionNm: number }>()
  const atStop = new Set<number>()
  drives.forEach((members, id) => {
    if (binding.has(id)) return // jammed: every member stays at 0
    const root = members[0]
    let J = 0, Q = 0, B = 0, C = 0
    for (const g of members) {
      const l = loads[g]
      J += l.inertia * n[g] * n[g]
      Q += l.tau * n[g]
      B += l.damping * n[g] * n[g]
      C += l.coulomb * Math.abs(n[g])
    }
    const w = old[root]
    const denom = Math.max(J + dt * B, 1e-12)
    let next: number
    if (w === 0 && Math.abs(Q) <= C) next = 0
    else {
      const dir = w !== 0 ? Math.sign(w) : Math.sign(Q)
      driveDir[id] = dir
      next = w + (dt * (Q - dir * C)) / denom
      if (w !== 0 && Math.sign(next) !== Math.sign(w) && Math.abs(Q) <= C) (next = 0), (driveDir[id] = 0)
    }
    // Cable end-stops: reeled fully in, or paid fully out, the drum turns no further that way.
    let held: { k: number; end: 'in' | 'out' } | undefined
    model.payloads.forEach((p, k) => {
      if (state.snapped[k] || drive[p.group] !== id) return
      const perRoot = p.sign * n[p.group] * p.radiusM // reel-in speed per unit root speed
      if (perRoot === 0) return
      const v = perRoot * next
      const most = (p.cableLengthM - state.payloadM[k]) / dt
      const least = -state.payloadM[k] / dt
      if (v > most) (next = most / perRoot), (held = { k, end: 'in' })
      else if (v < least) (next = least / perRoot), (held = { k, end: 'out' })
    })
    if (held) {
      // The hook's buffer takes the drive's run-on into the stop; what the stop, rope and gears then
      // carry is the drive's steady pull against it (a stalled winch), not a one-step impact that
      // would depend on the step length.
      const reaction = -Q
      const g = model.payloads[held.k].group
      stopTau[g] = reaction / n[g]
      stops.set(held.k, { end: held.end, reactionNm: reaction / n[g] })
      atStop.add(id)
    }
    for (const g of members) omega[g] = n[g] * next
  })
  return { locked, n, drive, drives, binding, omega, driveDir, stopTau, stops, atStop }
}

/** Torque a gripping coupling must put into its b side for the far side to follow the plan ((J + dt·B)·α − Q). */
function transmitted(model: MachineModel, plan: DrivePlan, loads: readonly GroupLoad[], old: Float64Array, k: number, dt: number): number {
  const c = model.couplings[k]
  const id = plan.drive[c.b]
  if (plan.binding.has(id)) return 0
  const side = new Set([c.b])
  const queue = [c.b]
  while (queue.length) {
    const g = queue.pop()!
    model.couplings.forEach((d, j) => {
      if (j === k || !plan.locked[j]) return
      const other = d.a === g ? d.b : d.b === g ? d.a : -1
      if (other >= 0 && !side.has(other) && plan.drive[other] === id) side.add(other), queue.push(other)
    })
  }
  const root = plan.drives[id][0]
  const alpha = plan.atStop.has(id) ? 0 : (plan.omega[root] - old[root]) / dt
  const dir = plan.atStop.has(id) ? 0 : plan.driveDir[id]
  let JS = 0, QS = 0
  for (const g of side) {
    JS += (loads[g].inertia + dt * loads[g].damping) * plan.n[g] * plan.n[g]
    QS += (loads[g].tau + plan.stopTau[g]) * plan.n[g] - dir * loads[g].coulomb * Math.abs(plan.n[g])
  }
  return (JS * alpha - QS) / plan.n[c.b]
}
