// RMS equivalent of the workshop's 120 V single-phase distribution. Each bench has an
// isolated panel. Portable sources are parallel-capable inverter sets with output droop.
// The drawing's own DC wiring remains in engineering/electrical.ts.
import { compileAssembly, copperOhms, deserializeAssembly, type AssemblyDocument } from '../engineering'
import { equipment, operations, tools, type Operation, type Tool } from './equipment'
import { advanceDrive, motorDemand, pickupRpm, petrol, selfPowered, type Homebuilt } from './homebuilt'
import type { WorldPose } from './state'

export const leads = {
  light: { awg: 16, length: 15, amps: 10 },
  heavy: { awg: 12, length: 8, amps: 20 },
}
export type Lead = keyof typeof leads
export const tankL = 4
export const suppliedL = 2
export const mains = 'hangar:bench'
export const manual = (t: Tool) => t === 'press' || t === 'hoist'
export const hydraulic = {
  press: { area: 0.002, pressure: 6e6, displacement: 3e-6 },
  hoist: { area: 0.0005, pressure: 3e6, displacement: 8e-6 },
}
export type Batch = {
  name: string
  document: AssemblyDocument
  stage: number
  done: number
  paused: boolean
}
export type Drive = {
  lead?: { panel: string; kind: Lead }
  batch?: Batch
  on: boolean
  fuelL: number
  rpm: number
  tempC: number
  overload: number
  brokenGears?: string[]
  trip?: 'Overload' | 'Overheated'
}
export type Floor = Partial<Record<Tool, Drive>>
export type Station = {
  custom?: Homebuilt
  name?: string
  id: string
  tool: Tool
  pose: WorldPose
  drive: Drive
  fixed?: boolean
}
export type Sample = {
  volts: number
  amps: number
  watts: number
  loss: number
  heat: number
  load: boolean
}
export const off = (): Sample => ({ volts: 0, amps: 0, watts: 0, loss: 0, heat: 0, load: false })
const compiled = new WeakMap<AssemblyDocument, Operation[]>()
export function steps(b: Batch) {
  let result = compiled.get(b.document)
  if (!result) {
    const c = compileAssembly(deserializeAssembly(b.document))
    if (!c.parts.length || c.issues.some((i) => i.severity === 'error')) throw Error('Invalid workpiece')
    result = operations(c)
    compiled.set(b.document, result)
  }
  return result
}
export const stage = (b: Batch) => steps(b)[b.stage]
const within = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && v >= min && v <= max
export function readDrive(t: Tool, v?: unknown, hasTank = false): Drive {
  const d = (v ?? {}) as Partial<Drive>
  const drive: Drive = {
    fuelL:
      t === 'generator' || hasTank
        ? within(d.fuelL, 0, tankL)
          ? d.fuelL
          : suppliedL
        : within(d.fuelL, 0, tankL)
          ? d.fuelL
          : 0,
    on: d.on === true,
    rpm: within(d.rpm, 0, 4000) ? d.rpm : 0,
    tempC: within(d.tempC, -100, 300) ? d.tempC : 15,
    overload: within(d.overload, 0, 1) ? d.overload : 0,
  }
  if (Array.isArray(d.brokenGears))
    drive.brokenGears = [
      ...new Set(d.brokenGears.filter((p) => typeof p === 'string' && p.length > 0 && p.length <= 1024)),
    ]
  if (d.trip === 'Overload' || d.trip === 'Overheated') drive.trip = d.trip
  const l = d.lead
  if (
    t !== 'bench' &&
    l &&
    typeof l.panel === 'string' &&
    l.panel.startsWith('outfit:bench-') &&
    (l.kind === 'heavy' || l.kind === 'light')
  )
    drive.lead = { panel: l.panel, kind: l.kind }
  const b = d.batch
  if (t === 'bench' && b && typeof b.name === 'string' && Number.isInteger(b.stage) && b.stage >= 0) {
    try {
      const op = stage(b)
      if (op && within(b.done, 0, op.work))
        drive.batch = {
          document: b.document,
          name: b.name.slice(0, 70),
          stage: b.stage,
          done: b.done,
          paused: b.paused === true,
        }
    } catch {
      /* A damaged work order must not take the entire career with it. */
    }
  }
  return drive
}
export function readFloor(v: unknown): Floor {
  const floor: Floor = {}
  for (const t of tools) {
    if (t === 'generator') continue
    const d = readDrive(t, (v as Floor | null)?.[t])
    if (t !== 'bench') d.lead = { panel: mains, kind: 'heavy' }
    floor[t] = d
  }
  return floor
}

export function reach(a: Station, b: Station, kind: Lead) {
  const distance = Math.hypot(a.pose.x - b.pose.x, a.pose.z - b.pose.z, a.pose.y - b.pose.y)
  return manual(a.tool) ? distance <= 12 : distance + 1.5 <= leads[kind].length
}

export function connect(s: Station, bench: Station, kind: Lead) {
  if (s.fixed || bench.fixed || s.tool === 'bench' || bench.tool !== 'bench')
    return 'Use a portable workbench'
  if (!reach(s, bench, kind)) return 'Out of reach'
  s.drive.lead = { panel: bench.id, kind }
}
export function control(s: Station) {
  const d = s.drive
  if (d.trip) {
    if (d.tempC > 75) return 'Let the winding cool below 75 °C'
    delete d.trip
    d.overload = 0
    return 'Breaker reset'
  }
  if (s.tool === 'bench') {
    if (!d.batch) return 'Choose a drawing in Field workshop'
    d.batch.paused = !d.batch.paused
    return d.batch.paused ? 'Feed paused' : 'Feed resumed'
  }
  if (fuelled(s) && !d.on && !d.fuelL) return 'Tank empty · bring a fuel can'
  if (!d.on && s.tool !== 'generator' && !d.lead && !(s.custom && selfPowered(s.custom)))
    return 'Connect to a bench first'
  d.on = !d.on
  return d.on ? 'Started ' + equipment[s.tool].name : 'Stopped ' + equipment[s.tool].name
}
export const speed: Partial<Record<Tool, number>> = {
  drill: 1725,
  lathe: 900,
  mill: 1200,
  welder: 3300,
  generator: 3600,
}
const V = 120
export const fuelled = (s: Station) => (s.custom ? petrol(s.custom) : s.tool === 'generator')
export const online = (s: Station) =>
  s.drive.on &&
  !s.drive.trip &&
  (s.custom?.engine === undefined || s.custom.rt.state.engines[s.custom.engine].phase === 'running') &&
  s.drive.rpm > (s.custom ? pickupRpm(s.custom) : 3500)
const ratedA = (s: Station) => (s.custom?.watts ?? Math.abs(equipment[s.tool].watts)) / V
const resistance = (s: Station) => {
  if (!s.drive.lead) return 0
  const l = leads[s.drive.lead.kind]
  return copperOhms(l.awg, 2 * l.length, 20) + 0.02
}
const isSource = (s: Station) => s.tool === 'generator'
function protect(s: Station, amps: number, dt: number) {
  const d = s.drive
  if (d.trip || dt === 0) return false
  const branch = d.lead ? leads[d.lead.kind].amps : Infinity
  const limit = Math.min(branch, s.tool === 'bench' ? 30 : isSource(s) ? ratedA(s) : ratedA(s) * 1.2)
  // Inverse-time overload relay. A short spindle start can pass, a stalled motor cannot.
  const ratio = amps / limit
  d.overload = Math.max(0, Math.min(1, d.overload + dt * (ratio > 1 ? (ratio ** 2 - 1) / 1.5 : -0.16)))
  if (d.tempC > 105 || d.overload >= 1) {
    d.trip = d.tempC > 105 ? 'Overheated' : 'Overload'
    d.on = false
    return true
  }
  return false
}
function cool(d: Drive, heat: number, ambient: number, dt: number) {
  d.tempC += (dt * (heat - (d.tempC - ambient) * (2 + d.rpm / 500))) / 850
}
// Torque from air-gap power divided by synchronous speed. Under load a motor
// settles below synchronous speed. No voltage means coast-down and no cutting.
function spindle(s: Station, r: Sample, dt: number) {
  const rpm = speed[s.tool]!
  const w = (rpm * Math.PI) / 30
  const d = s.drive
  const slip = Math.max(0, 1 - d.rpm / rpm)
  const drag = 0.05 + 0.04 * (1 - slip)
  const torque = (r.watts * 0.88 - equipment[s.tool].watts * (drag + (r.load ? 0.79 : 0))) / w
  const inertia = (equipment[s.tool].watts * 0.55) / (w * w)
  d.rpm = Math.max(0, Math.min(rpm, d.rpm + (((dt * torque) / inertia) * 30) / Math.PI))
  r.heat = r.watts * (0.12 + 0.88 * slip)
}
function demand(s: Station, working: boolean) {
  const d = s.drive
  if (d.trip || (!working && !d.on)) return 0
  if (s.custom) return motorDemand(s.custom)
  const rated = equipment[s.tool].watts
  if (s.tool === 'welder') return working ? rated : 30
  const slip = Math.max(0, 1 - d.rpm / speed[s.tool]!)
  return rated * ((working ? 0.93 : 0.1) + 1.05 * slip)
}

export const panelPowered = (panel: Station, branches: Station[]) =>
  !!panel.fixed || branches.some((s) => isSource(s) && s.drive.on && !s.drive.trip)

// One workpiece can be on only one spindle, even with identical tools plugged in.
// Without panel power, prefer a self-powered tool that can cut on its own.
export function assigned(batch: Batch, branches: Station[], powered = true) {
  const tool = stage(batch).tool
  const ready = branches.filter((s) => s.tool === tool && !s.drive.trip)
  return (!powered ? ready.find((s) => s.custom && selfPowered(s.custom)) : undefined) ?? ready[0]
}

// One node after reducing the branch leads in series with their loads.
// Sum (E - Vbus)/Rsource = sum Vbus/(Rlead + Rload). Separate panels
// cannot lend each other current. Stored heat and rotor speed survive outages.
export function stepPanel(
  panel: Station,
  branches: Station[],
  samples: Map<string, Sample>,
  ambient: number,
  dt: number,
  test?: { loadW: number; cut: boolean },
) {
  const bench = panel.drive
  const batch = bench.batch
  const op = batch && !batch.paused ? stage(batch) : undefined
  const supply = branches.filter((s) => isSource(s) && online(s))
  const selected = batch && !batch.paused && assigned(batch, branches, panelPowered(panel, branches))
  const loads = branches.filter((s) => equipment[s.tool].watts > 0)
  let g = panel.fixed ? 1 / 0.08 : 0
  for (const s of supply) g += 1 / (0.23 + resistance(s))
  const currents = loads.map((s) => {
    const working = s === selected || !!test?.cut
    const p = demand(s, working)
    const wire = resistance(s)
    return { s, working, wire, conductance: p ? 1 / (wire + (V * V) / p) : 0 }
  })
  const admittance = currents.reduce((n, l) => n + l.conductance, (test?.loadW ?? 0) / (V * V))
  const bus = !bench.trip && g ? (V * g) / (g + admittance) : 0
  const total = bus * admittance
  const meter = { ...off(), volts: bus, amps: total, watts: total * bus, load: !!op }
  samples.set(panel.id, meter)
  let tripped = protect(panel, total, dt) ? panel : undefined
  for (const s of supply) {
    const wire = resistance(s)
    const amps = bus === 0 ? 0 : (V - bus) / (0.23 + wire)
    const volts = V - 0.23 * amps
    samples.set(s.id, {
      ...off(),
      volts,
      amps,
      watts: volts * amps,
      loss: amps * amps * wire,
      load: amps > 0,
    })
    if (protect(s, amps, dt)) tripped = s
  }
  for (const { s, working, wire, conductance } of currents) {
    const amps = bus * conductance
    const volts = s.drive.trip ? 0 : bus - amps * wire
    // A machine with its own engine or rotor cuts without the panel's voltage.
    const load = working && (volts >= 100 || (s.custom !== undefined && selfPowered(s.custom)))
    const r = { volts, amps, watts: volts * amps, loss: amps * amps * wire, load, heat: 0 }
    if (s.custom) advanceDrive(s.custom, s.drive, r, dt, speed[s.tool]!)
    else if (s.tool === 'welder') r.heat = r.watts * (load ? 0.18 : 1)
    else spindle(s, r, dt)
    cool(s.drive, r.heat, ambient, dt)
    samples.set(s.id, r)
    if (protect(s, amps, dt)) tripped = s
    if (!batch || !load || s.drive.trip || bench.trip) continue
    const fraction = feedRate(s, r)
    if (fraction >= (s.custom ? 0.35 : 0.65)) batch.done += Math.min(fraction, 1.5) * dt
  }
  return tripped
}

export function feedRate(s: Station, r: Sample) {
  if (s.tool === 'welder') {
    if (!s.custom) return r.watts / equipment.welder.watts
    if (s.drive.rpm < speed.welder! * 0.75) return 0
    return ((s.drive.rpm / speed.welder!) * Number(s.custom.head.spec.params.arcAmps)) / 70
  }
  return s.drive.rpm / speed[s.tool]!
}

// One stroke moves oil through a check valve. F = pA, travel = displaced volume/A.
// Release happens between pieces. The force of a single stroke cannot finish a heavy lift.
export function pump(s: Station, panel: Station | undefined) {
  const b = panel?.drive.batch
  if (!b || stage(b).tool !== s.tool || b.paused || (s.tool !== 'press' && s.tool !== 'hoist'))
    return 'No workpiece in position'
  const h = s.custom?.ram ?? hydraulic[s.tool]
  const force = h.pressure * h.area
  const travel = h.displacement / h.area
  b.done = Math.min(stage(b).work, b.done + force * travel * 0.85)
  return (force / 1000).toFixed(1) + ' kN · ' + (travel * 1000).toFixed(1) + ' mm stroke'
}

export function stepSource(s: Station, r: Sample, ambient: number, dt: number) {
  const d = s.drive
  const run = d.on && d.fuelL > 0 && !d.trip
  if (s.custom) advanceDrive(s.custom, d, r, dt, 0)
  else d.rpm = Math.max(0, Math.min(3600, d.rpm + (run ? 2900 : -1800) * dt))
  if (!s.custom && (run || r.watts > 0)) {
    // Fuel energy at 8.8 kWh/L, 22% conversion plus idling losses.
    const used = (dt * (0.26 + (V * r.amps) / (8800 * 0.22))) / 3600
    d.fuelL = Math.max(0, d.fuelL - used)
    r.heat = 220 + 0.22 * r.watts
  }
  if (online(s) && !d.lead) r.volts = V
  cool(d, r.heat, ambient, dt)
  if (d.trip || !d.on) d.overload = Math.max(0, d.overload - 0.16 * dt)
  if (fuelled(s) && d.on && !d.fuelL) {
    d.on = false
    return true
  }
  return false
}
