// A station is inferred from its working end and a continuous drive path.
// Nothing here relies on a drawing name, node name, or a preset ID.
import * as E from '../engineering'
import { equipment, type Tool } from './equipment'
import type { Drive, Sample } from './power'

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

export type Homebuilt = {
  rt: E.MachineRuntime
  tool: Tool
  head: E.FlatPart
  driver: E.FlatPart
  socket: E.Vec3
  watts: number
  ratio: number
  ram?: { area: number; pressure: number; displacement: number }
  weather: () => Partial<E.Env>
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
    return { rt, head, driver, tool, ram, weather, ratio: 0, watts: 0, socket: head.pose.position }
  }
  const generator = tool === 'generator'
  const movers = c.parts.filter((p) =>
    generator
      ? ['petrol-engine', 'wind-rotor', 'dc-motor'].includes(p.spec.type)
      : p.spec.type === 'induction-motor',
  )
  if (movers.length !== 1)
    return generator
      ? 'Fit one petrol engine, wind rotor or DC motor to drive the alternator.'
      : 'Fit one induction motor to drive the working head.'
  const driver = movers[0]
  // A concentric fit alone permits arbitrary axial slide. A hub must actually
  // reach its journal. A belt has to run in the plane of both sheaves.
  for (const j of c.connections) {
    const end = (v: E.FlatEnd) => {
      const p = c.byPath.get(v.part)!,
        mech = p.spec.mechanical
      if (mech?.kind === 'rotor' && mech.rotorPorts.includes(v.port)) {
        const port = E.portOf(p.spec, v.port)!
        return { ...E.portFrame(p.pose, port), port }
      }
    }
    const a = end(j.a),
      b = end(j.b)
    if (!a || !b) continue
    if (j.behavior === 'fixed') {
      if (![a.port.kind, b.port.kind].includes('shaft') || E.distance(a.position, b.position) > 0.012)
        return 'Seat the shaft in its hub. Use Fixed with Align enabled.'
    }
    if (
      j.behavior === 'belt' &&
      (Math.abs(E.dot(a.normal, b.normal)) < 0.999 ||
        Math.abs(E.dot(E.sub(b.position, a.position), a.normal)) > 0.005 ||
        E.distance(a.position, b.position) < (a.port.pitchRadiusM ?? 0) + (b.port.pitchRadiusM ?? 0))
    )
      return 'Align the pulleys in one plane and leave room between their rims.'
  }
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
    return 'No drive to the head. Join shaft to hub with Fixed, or couple the shafts with gears or a belt.'
  const terminal = generator ? head : driver
  const shape = terminal.spec.shape
  const socket = E.transformPoint(terminal.pose, [0, 0, shape.kind === 'cylinder' ? shape.radius : 0])
  return { rt, tool, driver, head, ratio, watts: Number(terminal.spec.params.ratingW), socket, weather }
}

const rad = Math.PI / 30
export function rpm(h: Homebuilt, p = h.head) {
  const g = h.rt.model.groupOf.get(p.path)
  return g === undefined ? 0 : Math.abs(h.rt.state.omega[g]) / rad
}
export const syncRpm = (h: Homebuilt) => 3600 / Number(h.driver.spec.params.polePairs)
export const pickupRpm = (h: Homebuilt) => Number(h.head.spec.params.ratedRpm) * 0.9
export const petrol = (h: Homebuilt) => h.driver.spec.type === 'petrol-engine'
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
  const drive = petrol(h) ? Number(h.driver.spec.params.governorRpm) : h.tool === 'generator' ? 0 : syncRpm(h)
  const speeds = drive ? Math.round(drive * h.ratio) + ' rpm unloaded' : 'external drive'
  const pickup = h.tool === 'generator' ? ' · cut-in ' + Math.round(pickupRpm(h)) + ' rpm' : ''
  return h.watts + ' W · ' + h.ratio.toFixed(2) + '× · ' + speeds + pickup
}
export function motorDemand(h: Homebuilt) {
  const slip = 1 - rpm(h, h.driver) / syncRpm(h)
  return h.watts * (0.08 + 1.72 * E.clamp(slip * 6, 0, 1))
}

// Apply drive and reaction at different rotors. Existing drivetrain integration
// distributes torque, inertia, slip and tooth loads through the player's train.
export function advanceDrive(h: Homebuilt, d: Drive, r: Sample, dt: number, targetRpm: number) {
  if (!dt) return
  const { rt, driver, head } = h
  if (h.ram) {
    rt.step(dt, h.weather())
    return
  }
  const input = rpm(h, driver) * rad
  let torqueNm = 0,
    limitRadS = 0,
    brake = 0
  const source = h.tool === 'generator'
  if (source) {
    if (petrol(h) && d.on && d.fuelL > 0 && !d.trip) {
      torqueNm = engineTorque(h)
      limitRadS = Number(driver.spec.params.governorRpm) * rad
    }
    // Inverter input includes winding and conversion losses.
    brake = (120 * r.amps) / (0.87 * Math.max(1, rpm(h) * rad))
    r.heat = 0.15 * r.watts
  } else {
    limitRadS = syncRpm(h) * rad
    torqueNm = (r.watts * 0.88) / limitRadS
    if (r.load && (h.tool !== 'welder' || rpm(h) > targetRpm * 0.75)) {
      const work =
        h.tool === 'welder' ? Number(h.head.spec.params.arcAmps) * 22 : equipment[h.tool].watts * 0.68
      brake = work / (targetRpm * rad)
    }
  }
  rt.step(dt, h.weather(), [
    { path: driver.path, torqueNm, limitRadS, resistanceNm: 0.045 + 0.00028 * input },
    { path: head.path, resistanceNm: brake + 0.03 },
  ])
  // The gear solver reports tooth failure on the driven part. Keep that
  // part path across repacking and runtime rebuilds until it is replaced.
  for (const [i, link] of rt.model.couplings.entries()) {
    if (!rt.state.broken[i] || link.kind !== 'gear') continue
    const broken = (d.brokenGears ??= [])
    if (!broken.includes(link.partB)) broken.push(link.partB)
  }
  d.rpm = rpm(h)
  const power = Math.max(0, (rt.state.partTorque.get(driver.path) ?? 0) * input)
  if (source && torqueNm) {
    const litresPerHour = Number(driver.spec.params.displacementCc) * 0.0017 + power / (8800 * 0.22)
    d.fuelL = Math.max(0, d.fuelL - (dt * litresPerHour) / 3600)
  } else if (!source) r.heat = Math.max(0, r.watts - power)
}
