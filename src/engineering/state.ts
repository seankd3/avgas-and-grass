// The mutable state of a running machine. Only facts that evolve live here (charge, speeds,
// temperatures, fuel, fuse heating, controller memory, what has failed); everything else is derived
// from the model each step.

import type { Env, MachineModel } from './model'

export type Signal = { value: number; valid: boolean }
export type FailureEvent = { readonly t: number; readonly part: string; readonly cause: string }

export type MachineState = {
  t: number
  // electrical, per net / element / wire run
  netV: Float64Array
  current: Float64Array // through each element, + from its positive (in) terminal to its negative (out)
  heatW: Float64Array // dissipated in each element
  wireCurrent: Float64Array
  wireTempC: Float64Array
  chargeAh: Float64Array // batteries
  fuseHeat: Float64Array // fuse element heating, 1 = melts
  open: Uint8Array // an element that has failed open (blown, burned, frozen)
  closed: Uint8Array // switch and relay contacts
  welded: Uint8Array
  lumens: Float64Array
  // mechanical, per group / coupling / payload
  omega: Float64Array
  slipping: Uint8Array
  broken: Uint8Array
  couplingTorque: Float64Array
  payloadM: Float64Array // cable reeled in so far, m
  payloadSpeed: Float64Array
  cableTension: Float64Array
  snapped: Uint8Array
  partTorque: Map<string, number> // drive torque a part puts on its shaft, N·m about its own axis
  bearingLossW: Map<string, number>
  // thermal
  temp: Map<string, number>
  zoneTemp: Float64Array
  heatIn: Map<string, number> // W into each part this step, from every domain
  // controls
  signal: Map<string, Signal>
  integral: Map<string, number> // PID integral term ki·∫e dt, in output units
  previous: Map<string, number>
  held: Map<string, number>
  // combustion
  fuelKg: Map<string, number>
  lit: Map<string, boolean>
  // failures, by cause
  failures: FailureEvent[]
}

export function createState(model: MachineModel, env: Env): MachineState {
  const ne = model.elements.length
  const state: MachineState = {
    t: 0,
    netV: new Float64Array(model.nets),
    current: new Float64Array(ne),
    heatW: new Float64Array(ne),
    wireCurrent: new Float64Array(model.wires.length),
    wireTempC: new Float64Array(model.wires.length).fill(env.ambientTempC),
    chargeAh: new Float64Array(ne),
    fuseHeat: new Float64Array(ne),
    open: new Uint8Array(ne),
    closed: new Uint8Array(ne),
    welded: new Uint8Array(ne),
    lumens: new Float64Array(ne),
    omega: new Float64Array(model.groups.length),
    slipping: new Uint8Array(model.couplings.length),
    broken: new Uint8Array(model.couplings.length),
    couplingTorque: new Float64Array(model.couplings.length),
    payloadM: new Float64Array(model.payloads.length),
    payloadSpeed: new Float64Array(model.payloads.length),
    cableTension: new Float64Array(model.payloads.length),
    snapped: new Uint8Array(model.payloads.length),
    partTorque: new Map(),
    bearingLossW: new Map(),
    temp: new Map(model.compiled.parts.map((p) => [p.path, env.ambientTempC])),
    zoneTemp: new Float64Array(model.zones.length).fill(env.ambientTempC),
    heatIn: new Map(),
    signal: new Map(),
    integral: new Map(),
    previous: new Map(),
    held: new Map(),
    fuelKg: new Map(),
    lit: new Map(),
    failures: [],
  }
  model.elements.forEach((e, i) => {
    if (e.spec.kind === 'battery') state.chargeAh[i] = e.spec.capacityAh
    if (e.spec.kind === 'switch') state.closed[i] = e.spec.closed ? 1 : 0
  })
  for (const p of model.compiled.parts) {
    const c = p.spec.combustion
    if (c) state.fuelKg.set(p.path, c.fuelKg), state.lit.set(p.path, c.lit)
  }
  return state
}

/** Record a failure once per part and kind of cause (the text before its first colon). */
export function fail(state: MachineState, part: string, cause: string) {
  const kind = cause.split(':')[0]
  if (state.failures.some((f) => f.part === part && f.cause.split(':')[0] === kind)) return
  state.failures.push({ t: state.t, part, cause })
}

export const addHeat = (state: MachineState, part: string, w: number) => state.heatIn.set(part, (state.heatIn.get(part) ?? 0) + w)
