// A station is inferred from its working end and a continuous drive path.
// Nothing here relies on a drawing name, node name, or a preset ID.
import * as E from '../engineering'
import { equipment, type Tool } from './equipment'
import type { Drive, Sample } from './power'
import { clamp } from '../math'

function headTool(spec: E.PartSpec): Tool | undefined {
  if (spec.type === 'welding-dynamo') return 'welder'
  if (spec.type === 'inverter-alternator') return 'generator'
  if (spec.type === 'tool-spindle' || spec.type === 'shop-ram') return spec.params.operation as Tool
}
export function drawingTool(c: E.CompiledAssembly | E.Assembly): Tool | undefined {
  if ('parts' in c) {
    const head = c.parts.find((p) => headTool(p.spec))
    return head && headTool(head.spec)
  }
  for (const n of c.nodes) {
    const tool = n.kind === 'part' ? headTool(n.part) : drawingTool(n.assembly)
    if (tool) return tool
  }
}

/**
 * What turns the head. An engine (catalogue or parts-built) burns its own fuel, a wind rotor or a
 * battery-fed DC motor brings its own power, a hand pump is worked by hand, and an induction motor
 * runs from the bench panel.
 */
export type Driver = 'engine' | 'petrol' | 'motor' | 'wind' | 'dc' | 'manual'

export type Homebuilt = {
  rt: E.MachineRuntime
  tool: Tool
  head: E.FlatPart
  driver: E.FlatPart
  /** How the driver is powered. */
  kind: Driver
  socket: E.Vec3
  watts: number
  ratio: number
  ram?: { area: number; pressure: number; displacement: number }
  /** A parts-built engine driving the head: its index in rt.engines and rt.state.engines. */
  engine?: number
  weather: () => Partial<E.Env>
}

const DRIVERS: Partial<Record<E.PartType, Driver>> = {
  'petrol-engine': 'petrol',
  'induction-motor': 'motor',
  'wind-rotor': 'wind',
  'dc-motor': 'dc',
}

export function inspectDrive(
  rt: E.MachineRuntime,
  weather: Homebuilt['weather'] = () => ({}),
): Homebuilt | string | undefined {
  const { compiled: c, model: m } = rt
  const heads = c.parts.filter((p) => headTool(p.spec))
  if (!heads.length) return
  if (heads.length !== 1) return 'Use one working head per drawing. Connect separate machines at the bench.'
  const head = heads[0],
    tool = headTool(head.spec)!
  // Seating and alignment are the compiler's: a hub off its shaft end, a bore off its shaft's axis
  // or a belt off its pulleys' plane is a drawing error before it is a drive.
  const issue = c.issues.find((i) => i.severity === 'error')?.message ?? m.issues[0]
  if (issue) return issue
  if (head.spec.type === 'shop-ram') {
    const links = c.connections.filter(
      (j) => j.behavior === 'hose' && (j.a.part === head.path || j.b.part === head.path),
    )
    const hose = links[0]
    const driver = hose && c.byPath.get(hose.a.part === head.path ? hose.b.part : hose.a.part)
    if (links.length !== 1 || driver?.spec.type !== 'hand-pump')
      return 'Hose the hand pump outlet to the ram inlet.'
    const ram = {
      area: Math.PI * (Number(head.spec.params.boreMm) / 2000) ** 2,
      pressure: Number(driver.spec.params.reliefMPa) * 1e6,
      displacement: (Number(driver.spec.params.flowLpm) / 60000) * 0.2,
    }
    return {
      rt,
      head,
      driver,
      kind: 'manual',
      tool,
      ram,
      weather,
      ratio: 0,
      watts: 0,
      socket: head.pose.position,
    }
  }
  // Any shaft driver can turn any rotating head; a parts-built engine drives through its crank.
  const cranks = new Set(rt.engines.flatMap((e) => (e.crank ? [e.crank] : [])))
  const kindOf = (p: E.FlatPart): Driver | undefined => (cranks.has(p.path) ? 'engine' : DRIVERS[p.spec.type])
  const movers = c.parts.filter((p) => kindOf(p))
  if (movers.length !== 1) return 'Fit one engine or motor to drive the ' + equipment[tool].name.toLowerCase() + '.'
  const driver = movers[0],
    kind = kindOf(driver)!
  const generator = tool === 'generator'
  if (generator && kind === 'motor')
    return 'An induction motor runs from the panel the alternator would feed. Drive it with an engine, wind rotor or DC motor.'
  const ratios = new Map([[m.groupOf.get(driver.path)!, 1]])
  for (const [k, n] of ratios)
    for (const link of m.couplings) {
      if (link.a !== k && link.b !== k) continue
      const i = k === link.a ? link.b : link.a,
        ratio = k === link.a ? n * link.ratio : n / link.ratio
      if (!ratios.has(i)) ratios.set(i, ratio)
      else if (Math.abs(ratios.get(i)! - ratio) > 1e-5)
        return 'Drive binds. Check the ratios around the loop.'
    }
  const ratio = Math.abs(ratios.get(m.groupOf.get(head.path)!) ?? 0)
  if (!ratio)
    return 'No drive to the head. Seat the shaft in its hub, or couple the shafts with gears or a belt.'
  const terminal = generator || kind !== 'motor' ? head : driver
  const shape = terminal.spec.shape
  const socket = E.transformPoint(terminal.pose, [0, 0, shape.kind === 'cylinder' ? shape.radius : 0])
  const engine = rt.engines.findIndex((e) => e.crank === driver.path)
  return {
    rt,
    tool,
    driver,
    kind,
    head,
    ratio,
    watts: Number(terminal.spec.params.ratingW ?? equipment[tool].watts),
    socket,
    weather,
    engine: engine >= 0 ? engine : undefined,
  }
}

const rad = Math.PI / 30
export function rpm(h: Homebuilt, p = h.head) {
  const g = h.rt.model.groupOf.get(p.path)
  return g === undefined ? 0 : Math.abs(h.rt.state.omega[g]) / rad
}
const syncRpm = (h: Homebuilt) => 3600 / Number(h.driver.spec.params.polePairs)
export const pickupRpm = (h: Homebuilt) => Number(h.head.spec.params.ratedRpm) * 0.9
/** Burns fuel from its own tank: a catalogue or a parts-built engine. */
export const petrol = (h: Homebuilt) => h.kind === 'petrol' || h.kind === 'engine'
/** Brings its own power, so it draws nothing from the bench panel. */
export const selfPowered = (h: Homebuilt) => h.kind !== 'motor'
const governed = (h: Homebuilt) =>
  h.engine !== undefined ? h.rt.engines[h.engine].governorRpm : Number(h.driver.spec.params.governorRpm)
// Approximate four-stroke brake torque at 650 kPa mean effective pressure.
const engineTorque = (h: Homebuilt) => (0.65 * Number(h.driver.spec.params.displacementCc)) / (4 * Math.PI)
export function describe(h: Homebuilt) {
  if (h.ram)
    return (
      ((h.ram.area * h.ram.pressure) / 1000).toFixed(1) +
      ' kN · ' +
      ((1000 * h.ram.displacement) / h.ram.area).toFixed(1) +
      ' mm per stroke'
    )
  const drive = petrol(h) ? governed(h) : h.kind === 'motor' ? syncRpm(h) : 0
  const speeds = drive ? Math.round(drive * h.ratio) + ' rpm unloaded' : 'external drive'
  const pickup = h.tool === 'generator' ? ' · cut-in ' + Math.round(pickupRpm(h)) + ' rpm' : ''
  return h.watts + ' W · ' + h.ratio.toFixed(2) + '× · ' + speeds + pickup
}
/** What the station draws from its panel, W. */
export function motorDemand(h: Homebuilt) {
  if (selfPowered(h)) return 0
  const slip = 1 - rpm(h, h.driver) / syncRpm(h)
  return h.watts * (0.08 + 1.72 * clamp(slip * 6, 0, 1))
}

// Apply drive and reaction at different rotors. Existing drivetrain integration
// distributes torque, inertia, slip and tooth loads through the player's train.
export function advanceDrive(h: Homebuilt, d: Drive, r: Sample, dt: number, targetRpm: number) {
  if (!dt) return
  const { rt, driver, head } = h
  if (h.ram) {
    rt.step(dt, h.weather(), [])
    return
  }
  const input = rpm(h, driver) * rad
  const source = h.tool === 'generator'
  const live = d.on && !d.trip
  // A parts-built engine fires itself inside the step: switch it on, give it the tank, and let
  // its electric starter crank whenever it is below running speed.
  const run = h.engine === undefined ? undefined : rt.state.engines[h.engine]
  if (run) {
    run.on = live && d.fuelL > 0
    run.autoStart = true
    run.fuelL = d.fuelL
  }
  let torqueNm = 0,
    limitRadS = 0,
    brake = 0
  if (h.kind === 'petrol' && live && d.fuelL > 0) {
    torqueNm = engineTorque(h)
    limitRadS = governed(h) * rad
  } else if (h.kind === 'motor') {
    limitRadS = syncRpm(h) * rad
    torqueNm = (r.watts * 0.88) / limitRadS
  }
  if (source) {
    // Inverter input includes winding and conversion losses.
    brake = (120 * r.amps) / (0.87 * Math.max(1, rpm(h) * rad))
    r.heat = 0.15 * r.watts
  } else if (r.load && (h.tool !== 'welder' || rpm(h) > targetRpm * 0.75)) {
    const work = h.tool === 'welder' ? Number(h.head.spec.params.arcAmps) * 22 : equipment[h.tool].watts * 0.68
    brake = work / (targetRpm * rad)
  }
  const headLoad = { path: head.path, resistanceNm: brake + 0.03 }
  rt.step(
    dt,
    h.weather(),
    run
      ? [headLoad]
      : [{ path: driver.path, torqueNm, limitRadS, resistanceNm: 0.045 + 0.00028 * input }, headLoad],
  )
  // The gear solver reports tooth failure on the driven part. Keep that
  // part path across repacking and runtime rebuilds until it is replaced.
  for (const [i, link] of rt.model.couplings.entries()) {
    if (!rt.state.broken[i] || link.kind !== 'gear') continue
    const broken = (d.brokenGears ??= [])
    if (!broken.includes(link.partB)) broken.push(link.partB)
  }
  d.rpm = rpm(h)
  const power = Math.max(0, (rt.state.partTorque.get(driver.path) ?? 0) * input)
  if (run) d.fuelL = run.fuelL
  else if (h.kind === 'petrol' && torqueNm) {
    const litresPerHour = Number(driver.spec.params.displacementCc) * 0.0017 + power / (8800 * 0.22)
    d.fuelL = Math.max(0, d.fuelL - (dt * litresPerHour) / 3600)
  }
  if (h.kind === 'motor' && !source) r.heat = Math.max(0, r.watts - power)
}
