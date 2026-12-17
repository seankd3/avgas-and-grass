// The mutable state of a running machine. Only facts that evolve live here (charge, speeds,
// temperatures, fuel, fuse heating, controller memory, what has failed); everything else is derived
// from the model each step.

import type { Env, MachineModel } from './model'

export type Signal = { value: number; valid: boolean }
export type FailureEvent = { readonly t: number; readonly part: string; readonly cause: string }

/** A parts-built engine's controls and what it is doing (see engine.ts). */
export type EngineRun = {
  /** Crank angle from top dead centre of cylinder 1 on its firing stroke, rad, 0 to 4π. */
  angle: number
  /** Whole four-stroke cycles turned since the test began. */
  cycle: number
  /** Ignition switch: the magneto only sparks with it on. */
  on: boolean
  /** The starter motor, held by the operator. */
  crank: boolean
  /** An electric-start set cranks by itself whenever it is on and below running speed. */
  autoStart: boolean
  /** Operator's throttle lever, 0 to 1. The governor closes it further near governed speed. */
  throttle: number
  /** Fuel the carburettor can draw, L. Infinity runs on the shop supply. */
  fuelL: number
  /** Bench brake on the crank, N·m, taken up through a centrifugal clutch (engine.ts). */
  loadNm: number
  rpm: number
  /** The flyweight governor's speed: crank speed averaged over a few firing strokes, rpm. */
  sensedRpm: number
  /** Throttle opening after the governor, 0 to 1. */
  opening: number
  /** Mean brake torque at the crank over the last few strokes, after friction and pumping, N·m. */
  torqueNm: number
  powerW: number
  flowLph: number
  fuelUsedL: number
  /** Share of recent strokes that fired, 0 to 1. */
  fired: number
  /** Speed ripple about the governor's mean, as a fraction of it. */
  ripple: number
  /** A piston bound in its bore: the crank will not turn again. */
  seized: boolean
  /** A piston is up against the head and the crank cannot pass top dead centre. */
  struck: boolean
  phase: 'stopped' | 'cranking' | 'running' | 'stalled' | 'seized' | 'struck'
  /** What the engine is doing, as a mechanic at the stand would say it. */
  symptom: string
}

export const restingEngine = (): EngineRun => ({
  angle: 0,
  cycle: 0,
  on: false,
  crank: false,
  autoStart: false,
  throttle: 1,
  fuelL: Infinity,
  loadNm: 0,
  rpm: 0,
  sensedRpm: 0,
  opening: 0,
  torqueNm: 0,
  powerW: 0,
  flowLph: 0,
  fuelUsedL: 0,
  fired: 0,
  ripple: 0,
  seized: false,
  struck: false,
  phase: 'stopped',
  symptom: 'Stopped',
})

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
  /** One per engine in model.engines. */
  engines: EngineRun[]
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
    engines: model.engines.map(restingEngine),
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
