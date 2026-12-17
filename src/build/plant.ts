import {
  type MachineRuntime,
  type Env,
  compileAssembly,
  deserializeAssembly,
  toDocument,
} from '../engineering'
import { panelSockets } from '../places/machines'
import { shopStations } from '../places/hangar'
import { equipment, machineType, needsMachining, requirements, tools, type Job } from './equipment'
import { consume, finishedKit, homeFuelPrice, inHangar, shopAt, type Outfit } from './outfit'
import { advanceDrive, inspectDrive, rpm, selfPowered } from './homebuilt'
import { shopMachineId } from './shop'
import {
  assigned,
  connect,
  control,
  fuelled,
  feedRate,
  online,
  panelPowered,
  manual,
  off,
  pump,
  readFloor,
  reach,
  stage,
  stepPanel,
  stepSource,
  tankL,
  type Lead,
  type Sample,
  type Station,
} from './power'
import type { Blueprint, PlacedBuild } from './state'

type Point = { x: number; z: number }
export const range = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
export const label = (s: Station) =>
  s.fixed
    ? 'Hangar · ' + equipment[s.tool].name
    : (s.name ?? equipment[s.tool].name) + ' №' + s.id.split('-').at(-1)
export type Action = 'operate' | 'unplug' | 'refuel' | 'pause' | { bench: string; kind: Lead }
export function createPlant(out: Outfit) {
  const devices = new Map<string, Station>()
  const panels = new Map<string, Station[]>()
  const readings = new Map<string, Sample>()
  let field: readonly PlacedBuild[] = []
  let lag = 0
  let resolve: ((b: PlacedBuild) => MachineRuntime | undefined) | undefined
  let weatherAt: ((b: PlacedBuild) => Partial<Env>) | undefined
  function sync(builds: readonly PlacedBuild[], runtime = resolve, weather = weatherAt) {
    resolve = runtime
    weatherAt = weather
    field = builds
    const state = out.model().state
    const floor = (state.shopFloor ??= readFloor(undefined))
    devices.clear()
    panels.clear()
    for (const [model, x, z, turns] of shopStations) {
      const tool = tools.find((t) => shopMachineId(t) === model)!
      const drive = floor[tool]
      if (!drive) continue
      const id = 'hangar:' + tool
      const pose = out.hangarPose?.(x, z, turns) ?? { ...out.home, y: 0, yaw: 0 }
      devices.set(id, { tool, id, pose, drive, fixed: true })
    }
    for (const b of builds) {
      const tool = machineType(b.blueprint)
      if (!b.drive) continue
      if (tool) devices.set(b.id, { id: b.id, tool, drive: b.drive, pose: b.pose })
      else {
        const rt = runtime?.(b)
        const custom = rt && inspectDrive(rt, () => weather?.(b) ?? {})
        if (!custom || typeof custom === 'string') continue
        b.drive.rpm = rpm(custom)
        devices.set(b.id, { id: b.id, name: b.name, tool: custom.tool, drive: b.drive, pose: b.pose, custom })
      }
    }
    for (const s of devices.values()) if (s.tool === 'bench') panels.set(s.id, [])
    for (const s of devices.values()) {
      const link = s.drive.lead
      if (!link) continue
      const bench = devices.get(link.panel)
      if (
        !bench ||
        bench.tool !== 'bench' ||
        !!bench.fixed !== !!s.fixed ||
        (!s.fixed && (!reach(s, bench, link.kind) || (!manual(s.tool) && outlet(s, bench) === undefined)))
      ) {
        delete s.drive.lead
        s.drive.on = false
      } else panels.get(bench.id)!.push(s)
    }
    readings.clear()
    for (const [id, branch] of panels) stepPanel(devices.get(id)!, branch, readings, 15, 0)
    for (const s of devices.values())
      if (s.tool === 'generator' && !s.drive.lead) {
        const r = off()
        if (online(s)) r.volts = 120
        readings.set(s.id, r)
      }
  }
  function local(at: Point) {
    return [...devices.values()]
      .filter((s) => (s.fixed ? inHangar(out, at) : range(at, s.pose) <= 12))
      .sort((a, b) => range(a.pose, at) - range(b.pose, at))
  }
  function panelOf(s: Station) {
    return s.tool === 'bench' ? s : s.drive.lead ? devices.get(s.drive.lead.panel) : undefined
  }
  function outlet(s: Station, bench: Station) {
    const input = s.tool === 'generator'
    const row = input ? panelSockets.inputs : panelSockets.outputs
    const plugs = panels.get(bench.id)!.filter((v) => !manual(v.tool) && (v.tool === 'generator') === input)
    return row[plugs.includes(s) ? plugs.indexOf(s) : plugs.length]
  }
  function workpiece(s: Station) {
    const bench = panelOf(s)
    const b = bench?.drive.batch
    const branches = bench ? panels.get(bench.id)! : undefined
    if (bench && b && branches && (s === bench || assigned(b, branches, panelPowered(bench, branches)) === s))
      return b
  }
  function status(s: Station) {
    const d = s.drive
    if (d.trip) return d.trip + ' · reset breaker'
    if (s.custom && d.brokenGears?.length) return 'Broken gear · inspect ' + d.brokenGears[0]
    if (s.custom?.rt.state.slipping.some(Boolean)) return 'Belt slipping'
    const bench = panelOf(s)
    if (s.tool === 'generator') {
      if (fuelled(s) && !d.fuelL) return 'Tank empty'
      if (!d.on) return 'Stopped'
      if (!online(s)) return s.custom ? 'Below cut-in speed' : 'Starting'
      return bench ? 'Online' : 'Running unplugged'
    }
    if (!bench) return manual(s.tool) ? 'Unassigned' : 'Unplugged'
    const b = workpiece(s)
    if (b) {
      if (b.paused) return 'Paused'
      const t = stage(b).tool
      const branches = panels.get(bench.id)!
      if (!branches.some((v) => v.tool === t && !v.drive.trip)) return 'Check ' + equipment[t].name
      if (manual(t)) return 'Pump ' + equipment[t].name
      const powered = panelPowered(bench, branches)
      const unit = assigned(b, branches, powered)!
      const own = !!(unit?.custom && selfPowered(unit.custom))
      if (bench.drive.trip || (!own && !powered)) return 'Restore power'
      if (!own && !readings.get(bench.id)?.volts) return 'Waiting for power'
      if (own && !unit.drive.on) return 'Start ' + label(unit)
      const reading = readings.get(unit.id)
      if (unit.custom && reading?.load && feedRate(unit, reading) < 0.35)
        return 'Below working speed · ' + label(unit)
      return 'Working · ' + equipment[t].name
    }
    if (d.on && !(s.custom && selfPowered(s.custom)) && !readings.get(s.id)?.volts) return 'Waiting for power'
    return d.on ? 'Running' : 'Standby'
  }
  function check(at: Point, id: string, job: Job) {
    const s = devices.get(id)
    if (!s || s.tool !== 'bench' || !local(at).includes(s)) return 'Move to the bench'
    if (s.drive.batch) return 'Bench occupied'
    if (s.drive.trip) return 'Reset the panel breaker'
    const branches = panels.get(s.id)!
    const missing = job.needed.filter(
      (t) => t !== 'bench' && !branches.some((b) => b.tool === t && !b.drive.trip),
    )
    if (missing.length) return 'Connect ' + missing.map((t) => equipment[t].name).join(' · ')
    if (
      job.watts &&
      !panelPowered(s, branches) &&
      job.needed.some(
        (t) =>
          t !== 'bench' &&
          equipment[t].watts > 0 &&
          !branches.some((b) => b.tool === t && !b.drive.trip && b.custom && selfPowered(b.custom)),
      )
    )
      return 'Connect and start a generator'
    const remaining = job.kg - shopAt(out, at, field).kg
    if (remaining > 0) return 'Need ' + remaining + ' kg more stock'
  }
  function start(at: Point, id: string, bp: Blueprint) {
    const a = bp.make()
    const job = requirements(compileAssembly(a))
    if (!needsMachining(job)) return 'Assemble this drawing by hand'
    const why = check(at, id, job)
    if (why) return why
    const document = toDocument(a)
    const reason = consume(out, at, field, { needed: [], kg: job.kg, watts: 0 })
    if (reason) return reason
    devices.get(id)!.drive.batch = { name: bp.name.slice(0, 70), document, stage: 0, done: 0, paused: false }
    return 'Queued ' + bp.name + ' · collect the kit at the bench'
  }
  function command(at: Point, id: string, action: Action) {
    const s = devices.get(id)
    if (!s || !local(at).includes(s)) return 'Move closer to the machine'
    const d = s.drive
    if (typeof action === 'object') {
      const bench = devices.get(action.bench)
      if (!bench || bench.tool !== 'bench' || !local(at).includes(bench)) return 'Bench out of reach'
      if (!manual(s.tool) && outlet(s, bench) === undefined)
        return s.tool === 'generator' ? 'Both generator inlets occupied' : 'All tool outlets occupied'
      const why = connect(s, bench, action.kind)
      if (why) return why
      sync(field)
      return 'Connected to ' + label(bench)
    }
    if (action === 'unplug') {
      if (s.fixed || !d.lead) return 'No removable cord'
      delete d.lead
      if (s.tool !== 'generator') d.on = false
      sync(field)
      return 'Disconnected'
    }
    // Hangar fuel is bought at the hangar, standing at the tank. Anywhere else, pour from a can.
    if (action === 'refuel') {
      if (!fuelled(s)) return 'No fuel tank'
      if (!inHangar(out, at) || range(at, s.pose) > 3) return 'Pour from a fuel can'
      if (d.on) return 'Stop the generator first'
      const room = tankL - d.fuelL
      if (room < 0.001) return 'Tank full'
      const cost = Math.round(room * homeFuelPrice(out.model()) * 100) / 100
      if (out.model().money < cost) return 'Insufficient funds'
      out.model().pay(-cost, 'Generator fuel')
      d.fuelL = tankL
      return 'Tank · ' + d.fuelL.toFixed(2) + ' L'
    }
    const panel = panelOf(s)
    if (action === 'pause' && panel) return control(panel)
    if (manual(s.tool)) return pump(s, workpiece(s) ? panel : undefined)
    if (!d.trip && panel && workpiece(s) && !(s.custom && selfPowered(s.custom) && !d.on)) return control(panel)
    return control(s)
  }
  function update(
    dt: number,
    ambient: (s: Station) => number,
    notify: (message: string, site: Station) => void,
  ) {
    let changed = false
    lag += Math.min(0.25, dt)
    while (lag + 1e-10 >= 0.05) {
      lag -= 0.05
      for (const [id, branch] of panels) {
        const s = devices.get(id)!
        const b = s.drive.batch
        for (const v of branch) if (v.tool === 'generator') readings.delete(v.id)
        const trip = stepPanel(s, branch, readings, ambient(s), 0.05)
        if (trip) {
          notify('Breaker tripped · ' + label(trip), trip)
          changed = true
        }
        if (!b || b.done < stage(b).work) continue
        b.stage++
        b.done = 0
        changed = true
        if (stage(b)) continue
        const at = { x: s.pose.x + Math.sin(s.pose.yaw) * 1.15, z: s.pose.z + Math.cos(s.pose.yaw) * 1.15 }
        finishedKit(out.model(), at, b.name, deserializeAssembly(b.document))
        delete s.drive.batch
        notify(b.name + ' ready · crate beside ' + label(s), s)
      }
      for (const s of devices.values()) {
        if (s.tool === 'generator') {
          const sample = s.drive.lead ? (readings.get(s.id) ?? off()) : off()
          if (stepSource(s, sample, ambient(s), 0.05)) {
            notify(label(s) + ' · tank empty', s)
            changed = true
          }
          readings.set(s.id, sample)
        } else if (s.custom?.ram) {
          advanceDrive(s.custom, s.drive, off(), 0.05, 0)
        } else if (!s.drive.lead && s.tool !== 'bench') {
          if (s.custom) advanceDrive(s.custom, s.drive, off(), 0.05, 0)
          else s.drive.rpm = Math.max(0, s.drive.rpm - 75)
          s.drive.overload = Math.max(0, s.drive.overload - 0.008)
          s.drive.tempC += (ambient(s) - s.drive.tempC) * 0.0002
          readings.delete(s.id)
        }
      }
    }
    return changed
  }
  return {
    sync,
    devices,
    panels,
    readings,
    local,
    panelOf,
    outlet,
    workpiece,
    status,
    command,
    check,
    start,
    update,
  }
}
export type Plant = ReturnType<typeof createPlant>
