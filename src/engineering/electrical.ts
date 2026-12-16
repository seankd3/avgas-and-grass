// DC circuits by nodal analysis (Kirchhoff's current law, Ohm's law) over the machine's nets.
// Every element is linearised to a Norton pair i = G·v − J each iteration; diodes, solar knees and
// hot lamp filaments are iterated to consistency. Then the slow states advance: battery charge,
// fuse heating, wire temperature, contact welding and electrolyte freezing.
//
// Battery behaviour: Linden & Reddy, Handbook of Batteries (3rd ed. 2002). Lead-acid capacity vs
// temperature (fig. 23.14): about 60 % at −18 °C, 40 % at −35 °C. Internal resistance rises
// ≈ 3× by −30 °C. Freezing point by state of charge from electrolyte specific gravity (BCI).

import { awgDiameterM, copperOhms, type ElectricalSpec } from './catalog'
import { material } from './materials'
import { lerpTable, luFactor, luSolve, smoothstep } from './math'
import type { Env, MachineModel } from './model'
import { addHeat, fail, type MachineState } from './state'

type Chem = 'lead-acid' | 'nicd'
const CAPACITY: Record<Chem, readonly [number, number][]> = {
  'lead-acid': [[-40, 0.35], [-35, 0.4], [-30, 0.45], [-18, 0.6], [0, 0.8], [25, 1], [40, 1.05]],
  nicd: [[-40, 0.5], [-30, 0.62], [-20, 0.75], [0, 0.92], [25, 1], [40, 0.97]],
}
const RESISTANCE: Record<Chem, readonly [number, number][]> = {
  'lead-acid': [[-40, 4.5], [-30, 3.2], [-18, 2.2], [0, 1.4], [25, 1], [40, 0.9]],
  nicd: [[-40, 3], [-30, 2.2], [-20, 1.7], [0, 1.2], [25, 1], [40, 0.95]],
}
// Lead-acid electrolyte freezing point vs state of charge (BCI): 1.265 SG freezes near −58 °C.
const FREEZE_LEAD_ACID: readonly [number, number][] = [[0, -8], [0.25, -16], [0.5, -24], [0.75, -40], [1, -58]]

/** Fraction of rated capacity a battery can give at a temperature. */
export const batteryCapacityFactor = (chem: Chem, tempC: number) => lerpTable(CAPACITY[chem], tempC)
export const batteryResistanceFactor = (chem: Chem, tempC: number) => lerpTable(RESISTANCE[chem], tempC)
export const batteryFreezeC = (chem: Chem, soc: number) => (chem === 'lead-acid' ? lerpTable(FREEZE_LEAD_ACID, soc) : -50)

type Battery = Extract<ElectricalSpec, { kind: 'battery' }>
/** The share of the charge the battery can still give at this temperature (the cold locks the bottom away). */
export function usableSoc(b: Battery, chargeAh: number, tempC: number) {
  const f = batteryCapacityFactor(b.chemistry, tempC)
  return Math.max(0, Math.min(1, (chargeAh / b.capacityAh - (1 - f)) / f))
}
/** Open-circuit voltage: 1.95–2.12 V/cell lead-acid, 1.15–1.30 V/cell NiCd, sagging hard near empty. */
export function openCircuitV(b: Battery, soc: number) {
  const flat = b.cells * 0.5 * Math.max(0, 1 - soc / 0.05)
  return b.cells * (b.chemistry === 'lead-acid' ? 1.95 + 0.17 * soc : 1.15 + 0.15 * soc) - flat
}
/** Extra voltage a nearly full battery pushes back with while charging (gassing, 2.4–2.5 V/cell lead-acid). */
export function chargeOverpotential(b: Battery, rawSoc: number) {
  return b.cells * (b.chemistry === 'lead-acid' ? 0.4 : 0.25) * smoothstep(0.8, 1, rawSoc)
}
export function batteryOhms(b: Battery, soc: number, tempC: number) {
  return b.internalOhm * batteryResistanceFactor(b.chemistry, tempC) * (1 + 3 * (1 - soc) ** 3)
}

/** Kt = Ke = 60 / (2π·Kv) in SI (N·m/A = V·s/rad). */
export const torqueConstant = (kvRpmPerV: number) => 60 / (2 * Math.PI * kvRpmPerV)

const OPEN = 1e-9
const CONTACT = 0.002 // Ω, closed switch or relay contacts
const DIODE = 0.7 // V, silicon cut-out diode

/** ω of a machine's own shaft from its rotating group. */
export function machineOmega(model: MachineModel, state: MachineState, part: string) {
  const g = model.groupOf.get(part)
  if (g === undefined) return 0
  const m = model.groups[g].members.find((x) => x.part === part)!
  return m.sign * state.omega[g]
}

export function stepElectrical(model: MachineModel, state: MachineState, dt: number, env: Env) {
  const nNets = model.nets
  if (nNets === 0) return
  const els = model.elements
  const temp = (p: string) => state.temp.get(p) ?? env.ambientTempC
  // Per-element iteration state.
  const diodeOn = new Uint8Array(els.length).fill(1)
  const solarKnee = new Uint8Array(els.length)
  const shuntMode = new Uint8Array(els.length) // 0 off, 1 regulating, 2 at its limit
  const batteryMode = new Uint8Array(els.length) // 0 discharging, 1 charging, 2 floating between
  const lampOhm = new Float64Array(els.length)
  els.forEach((e, i) => e.spec.kind === 'load' && (lampOhm[i] = e.spec.hotOhms))

  // Ground one net per connected island (a battery's negative where there is one).
  const parent = Array.from({ length: nNets }, (_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  for (const e of els) parent[find(e.pos)] = find(e.neg)
  for (const w of model.wires) parent[find(w.a)] = find(w.b)
  const ground = new Map<number, number>()
  for (const e of els) if (e.spec.kind === 'battery' && !ground.has(find(e.neg))) ground.set(find(e.neg), e.neg)
  for (let n = 0; n < nNets; n++) if (!ground.has(find(n))) ground.set(find(n), n)
  const grounded = new Set(ground.values())
  const unknown: number[] = []
  const slot = new Int32Array(nNets).fill(-1)
  for (let n = 0; n < nNets; n++) if (!grounded.has(n)) (slot[n] = unknown.length), unknown.push(n)
  const m = unknown.length

  const wireOhms = model.wires.map((w, k) => copperOhms(w.awg, w.lengthM, state.wireTempC[k]))
  const norton = (i: number): [number, number] => {
    const e = els[i]
    const s = e.spec
    if (state.open[i]) return [OPEN, 0]
    switch (s.kind) {
      case 'battery': {
        const soc = usableSoc(s, state.chargeAh[i], temp(e.part))
        const r = batteryOhms(s, soc, temp(e.part))
        // An empty battery has nothing left to push: its EMF collapses with the last of the charge.
        const left = smoothstep(0, 0.02, state.chargeAh[i] / s.capacityAh)
        // Charging into a nearly full battery meets the gassing overpotential: between its open-circuit
        // voltage and that, it floats and takes almost nothing.
        const emf = openCircuitV(s, soc) * left
        if (batteryMode[i] === 1) return [1 / r, (emf + chargeOverpotential(s, state.chargeAh[i] / s.capacityAh)) / r]
        if (batteryMode[i] === 2) return [1e-3 / r, (1e-3 * emf) / r]
        return [1 / r, emf / r]
      }
      case 'machine': {
        const cu = material('copper')
        const r = s.armatureOhm * (1 + cu.resistivityTempCoeff * (temp(e.part) - 20))
        const emf = torqueConstant(s.kvRpmPerV) * machineOmega(model, state, e.part)
        if (s.blockingDiode) return diodeOn[i] ? [1 / r, (emf - DIODE) / r] : [OPEN, 0]
        return [1 / r, emf / r]
      }
      case 'load':
        return [1 / lampOhm[i], 0]
      case 'conductor':
        return [1 / copperOhms(s.awg, s.lengthM, temp(e.part)), 0]
      case 'switch':
      case 'relay':
        return state.closed[i] || state.welded[i] ? [1 / CONTACT, 0] : [OPEN, 0]
      case 'fuse':
        return [1 / s.coldOhm, 0]
      case 'electronics':
        return [s.supplyW / (s.nominalV * s.nominalV), 0]
      case 'shunt':
        return shuntMode[i] === 0 ? [OPEN, 0] : shuntMode[i] === 1 ? [s.slopeAPerV, s.slopeAPerV * s.setV] : [OPEN, -s.maxA]
      case 'solar': {
        const T = temp(e.part)
        const iph = s.iscA * (env.sunIrradiance / 1000) * (1 + 0.0005 * (T - 25))
        const voc = s.vocV * (1 - 0.0037 * (T - 25))
        const vk = s.vmpV * (1 - 0.0037 * (T - 25))
        const g1 = (0.08 * iph) / vk + 1e-6
        if (!solarKnee[i]) return [g1, iph]
        const ik = iph - g1 * vk
        const g2 = ik / Math.max(voc - vk, 0.1) + 1e-6
        return [g2, g2 * voc]
      }
    }
  }

  const v = new Float64Array(nNets)
  const vAcross = (i: number) => v[els[i].pos] - v[els[i].neg]
  for (let iter = 0; iter < 40; iter++) {
    const Y = new Float64Array(m * m)
    const rhs = new Float64Array(m)
    const stamp = (p: number, n: number, g: number, j: number) => {
      const a = slot[p], b = slot[n]
      if (a >= 0) (Y[a * m + a] += g), (rhs[a] += j)
      if (b >= 0) (Y[b * m + b] += g), (rhs[b] -= j)
      if (a >= 0 && b >= 0) (Y[a * m + b] -= g), (Y[b * m + a] -= g)
    }
    els.forEach((e, i) => {
      const [g, j] = norton(i)
      stamp(e.pos, e.neg, g, j)
    })
    model.wires.forEach((w, k) => stamp(w.a, w.b, 1 / wireOhms[k], 0))
    for (let k = 0; k < m; k++) Y[k * m + k] += 1e-12
    const x = m > 0 ? luSolve(luFactor(Y, m), rhs) : new Float64Array(0)
    v.fill(0)
    unknown.forEach((n, k) => (v[n] = x[k]))
    // Re-check the nonlinear states.
    let changed = false
    els.forEach((e, i) => {
      const s = e.spec
      const va = vAcross(i)
      if (s.kind === 'machine' && s.blockingDiode && !state.open[i]) {
        const emf = torqueConstant(s.kvRpmPerV) * machineOmega(model, state, e.part)
        const want = va < emf - DIODE ? 1 : 0
        if (want !== diodeOn[i]) (diodeOn[i] = want), (changed = true)
      }
      if (s.kind === 'battery' && !state.open[i]) {
        const T = temp(e.part)
        const left = smoothstep(0, 0.02, state.chargeAh[i] / s.capacityAh)
        const emf = openCircuitV(s, usableSoc(s, state.chargeAh[i], T)) * left
        const over = chargeOverpotential(s, state.chargeAh[i] / s.capacityAh)
        const want = va > emf + over ? 1 : va >= emf && over > 1e-6 ? 2 : 0
        if (want !== batteryMode[i]) (batteryMode[i] = want), (changed = true)
      }
      if (s.kind === 'shunt') {
        const want = va <= s.setV ? 0 : va < s.setV + s.maxA / s.slopeAPerV ? 1 : 2
        if (want !== shuntMode[i]) (shuntMode[i] = want), (changed = true)
      }
      if (s.kind === 'solar') {
        const vk = s.vmpV * (1 - 0.0037 * (temp(e.part) - 25))
        const want = va > vk ? 1 : 0
        if (want !== solarKnee[i]) (solarKnee[i] = want), (changed = true)
      }
      if (s.kind === 'load' && s.role === 'lamp') {
        // Tungsten: R ∝ V^0.42 near rated (cold filament about a twelfth of hot).
        const r = s.hotOhms * Math.max(1 / 12, Math.pow(Math.max(Math.abs(va), 1e-3) / s.nominalV, 0.42))
        if (Math.abs(r - lampOhm[i]) > 1e-4 * s.hotOhms) (lampOhm[i] = 0.5 * (lampOhm[i] + r)), (changed = true)
      }
    })
    if (!changed) break
  }
  state.netV.set(v)

  // Currents, heat and slow states.
  els.forEach((e, i) => {
    const s = e.spec
    const [g, j] = norton(i)
    const va = vAcross(i)
    const cur = g * va - j
    state.current[i] = cur
    let heat = 0
    switch (s.kind) {
      case 'battery': {
        const T = temp(e.part)
        const soc = usableSoc(s, state.chargeAh[i], T)
        heat = cur * cur * batteryOhms(s, soc, T)
        const eff = cur > 0 ? (s.chemistry === 'lead-acid' ? 0.9 : 0.8) : 1
        const next = state.chargeAh[i] + (cur * eff * dt) / 3600
        if (next > s.capacityAh) heat += (next - s.capacityAh) * 3600 / dt * openCircuitV(s, 1) // overcharge gasses as heat
        state.chargeAh[i] = Math.max(0, Math.min(s.capacityAh, next))
        const freeze = batteryFreezeC(s.chemistry, state.chargeAh[i] / s.capacityAh)
        if (!state.open[i] && T < freeze) {
          state.open[i] = 1
          fail(state, e.part, `electrolyte froze at ${T.toFixed(0)} °C (a ${Math.round((100 * state.chargeAh[i]) / s.capacityAh)} % charged battery freezes below ${freeze.toFixed(0)} °C): case cracked`)
        }
        break
      }
      case 'machine': {
        const r = 1 / g
        heat = state.open[i] ? 0 : cur * cur * r + (s.blockingDiode && diodeOn[i] ? DIODE * Math.abs(cur) : 0)
        break
      }
      case 'load':
        heat = va * cur
        state.lumens[i] = s.role === 'lamp' ? s.ratedW * s.lumensPerW * Math.pow(Math.max(0, Math.abs(va)) / s.nominalV, 3.4) : 0
        break
      case 'fuse': {
        heat = cur * cur * s.coldOhm
        // First-order element heating, τ = 4 s, melts where 1.25× rating levels off (SAE J1284 blow times).
        const ss = (cur / (1.25 * s.ratingA)) ** 2
        state.fuseHeat[i] = ss + (state.fuseHeat[i] - ss) * Math.exp(-dt / 4)
        if (!state.open[i] && state.fuseHeat[i] >= 1) {
          state.open[i] = 1
          fail(state, e.part, `fuse blew: ${Math.abs(cur).toFixed(1)} A through a ${s.ratingA} A fuse`)
        }
        break
      }
      case 'switch':
      case 'relay':
        heat = cur * cur * (state.closed[i] || state.welded[i] ? CONTACT : 0)
        if (!state.welded[i] && Math.abs(cur) > 3 * s.ratingA) {
          state.welded[i] = 1
          fail(state, e.part, `contacts welded shut: ${Math.abs(cur).toFixed(0)} A through ${s.ratingA} A contacts`)
        }
        break
      default:
        heat = Math.max(0, va * cur)
    }
    state.heatW[i] = heat
    if (heat > 0) addHeat(state, e.part, heat)
  })

  // Wire runs: copper and jacket heat per metre against still air, h ≈ 10 W/m²K over the jacket.
  const cu = material('copper')
  model.wires.forEach((w, k) => {
    const cur = (v[w.a] - v[w.b]) / wireOhms[k]
    state.wireCurrent[k] = cur
    const perMetre = (cur * cur * wireOhms[k]) / w.lengthM
    const d = awgDiameterM(w.awg)
    const jacket = Math.PI * (d + 0.0016)
    const capacity = cu.density * (Math.PI / 4) * d * d * cu.specificHeat + 1400 * Math.PI * (d + 0.0008) * 0.0008 * 1000
    const ss = env.ambientTempC + perMetre / (10 * jacket)
    state.wireTempC[k] = ss + (state.wireTempC[k] - ss) * Math.exp((-10 * jacket * dt) / capacity)
    if (state.wireTempC[k] > 105) fail(state, w.connection, `wire insulation melted: ${Math.abs(cur).toFixed(0)} A in ${w.awg} AWG reached ${state.wireTempC[k].toFixed(0)} °C`)
  })
}
