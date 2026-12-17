// The topology a running machine is simulated on, derived once from the compiled assembly:
// electrical nets and elements, rotating groups and their gear and belt couplings, thermal zones and
// who sits in them, and the signal wiring. The mutable state lives in MachineState.

import type { ControlSpec, ElectricalSpec, MechanicalSpec } from './catalog'
import { STANDARD_GRAVITY } from './catalog'
import type { CompiledAssembly, FlatPart } from './compile'
import { worldPort } from './compile'
import { material } from './materials'
import { type Engine, findEngines } from './engine'
import { angleBetween, distance, dot, normalize, rotate, scale, type Vec3 } from './math'
import { gearMeshIssues } from './snap'

export type Env = {
  readonly ambientTempC: number
  readonly windSpeedMs: number
  /** Solar irradiance on a surface facing the sun, W/m². */
  readonly sunIrradiance: number
  readonly snowLoadPa: number
  readonly gravity: number
  readonly pressurePa?: number
}

export const defaultEnv = (): Env => ({ ambientTempC: 15, windSpeedMs: 0, sunIrradiance: 0, snowLoadPa: 0, gravity: STANDARD_GRAVITY })

// ── electrical ──
export type Element = {
  readonly part: string
  readonly spec: ElectricalSpec
  readonly pos: number // net index
  readonly neg: number
}
export type WireRun = { readonly connection: string; readonly awg: number; readonly lengthM: number; readonly a: number; readonly b: number }

// ── mechanical ──
export type RotorMember = { readonly part: string; readonly sign: 1 | -1; readonly spec: Extract<MechanicalSpec, { kind: 'rotor' }> }
export type Group = { readonly id: number; readonly members: readonly RotorMember[]; readonly axis: Vec3; readonly inertia: number; readonly weightN: number }
export type Coupling = {
  readonly connection: string
  readonly kind: 'gear' | 'belt'
  readonly a: number // group
  readonly b: number
  readonly ra: number
  readonly rb: number
  /** ω_b = ratio · ω_a when locked. */
  readonly ratio: number
  /** Belt: torque it can carry at pulley b before slipping, N·m. Gear: tooth bending limit at b. */
  readonly limitNm: number
  readonly partA: string
  readonly partB: string
}
export type BearingLink = { readonly part: string; readonly group: number; readonly frictionCoeff: number; readonly boreMm: number; readonly sealTorqueNm: number; readonly radialN: number }
export type PayloadLink = {
  readonly sled: string
  readonly drum: string
  readonly group: number
  readonly sign: 1 | -1
  readonly radiusM: number
  readonly massKg: number
  readonly slopeRad: number
  readonly frictionCoeff: number
  readonly breakN: number
  readonly cableLengthM: number
}

// ── thermal ──
export type Zone = { readonly part: string; readonly volumeM3: number; readonly ach: number }

// ── controls ──
export type ControlPart = { readonly part: string; readonly spec: ControlSpec; readonly supply?: number /* element index */ }

export type MachineModel = {
  readonly compiled: CompiledAssembly
  readonly nets: number
  readonly terminal: ReadonlyMap<string, number>
  readonly elements: readonly Element[]
  readonly elementOf: ReadonlyMap<string, number>
  readonly wires: readonly WireRun[]
  readonly groups: readonly Group[]
  readonly groupOf: ReadonlyMap<string, number>
  readonly couplings: readonly Coupling[]
  readonly bearings: readonly BearingLink[]
  readonly payloads: readonly PayloadLink[]
  readonly zones: readonly Zone[]
  /** Part path → zone index for parts inside a shelter. */
  readonly inZone: ReadonlyMap<string, number>
  /** Part path → zone index for wall and roof panels. */
  readonly envelopeOf: ReadonlyMap<string, number>
  readonly controls: readonly ControlPart[]
  /** "part:port" of a signal input → the part whose output drives it. */
  readonly signalSource: ReadonlyMap<string, string>
  /** rpm sensor part → the rotating group it reads. */
  readonly rpmTarget: ReadonlyMap<string, number>
  readonly issues: readonly string[]
  /** Every crankcase and what is fitted to it, checked as a mechanic would. */
  readonly engines: readonly Engine[]
  /** What stops those engines from running, in plain words. */
  readonly engineIssues: readonly string[]
}

const key = (part: string, port: string) => `${part}:${port}`

class UnionFind {
  parent: number[] = []
  make() {
    this.parent.push(this.parent.length)
    return this.parent.length - 1
  }
  find(x: number): number {
    while (this.parent[x] !== x) x = this.parent[x] = this.parent[this.parent[x]]
    return x
  }
  union(a: number, b: number) {
    this.parent[this.find(a)] = this.find(b)
  }
}

function electricalPorts(spec: ElectricalSpec): [string, string] {
  switch (spec.kind) {
    case 'conductor':
      return ['a', 'b']
    case 'switch':
    case 'relay':
    case 'fuse':
    case 'load':
      return ['in', 'out']
    default:
      return ['pos', 'neg']
  }
}

export function buildModel(compiled: CompiledAssembly): MachineModel {
  const issues: string[] = []
  const conns = compiled.connections
  const part = (path: string) => compiled.byPath.get(path)!

  // ── electrical nets: terminals joined directly share a net; wire runs are resistors.
  const uf = new UnionFind()
  const terminal = new Map<string, number>()
  const term = (p: string, port: string) => {
    const k = key(p, port)
    let t = terminal.get(k)
    if (t === undefined) terminal.set(k, (t = uf.make()))
    return t
  }
  for (const p of compiled.parts) {
    if (!p.spec.electrical) continue
    const [a, b] = electricalPorts(p.spec.electrical)
    term(p.path, a)
    term(p.path, b)
  }
  const runs: { connection: string; awg: number; lengthM: number; a: number; b: number }[] = []
  for (const c of conns) {
    if (c.behavior !== 'wire') continue
    const ta = term(c.a.part, c.a.port), tb = term(c.b.part, c.b.port)
    if (c.source.wire) runs.push({ connection: c.id, awg: c.source.wire.awg, lengthM: c.source.wire.lengthM, a: ta, b: tb })
    else uf.union(ta, tb)
  }
  const netIndex = new Map<number, number>()
  const net = (t: number) => {
    const r = uf.find(t)
    let n = netIndex.get(r)
    if (n === undefined) netIndex.set(r, (n = netIndex.size))
    return n
  }
  const elements: Element[] = []
  const elementOf = new Map<string, number>()
  for (const p of compiled.parts) {
    const e = p.spec.electrical
    if (!e) continue
    const [a, b] = electricalPorts(e)
    elementOf.set(p.path, elements.length)
    elements.push({ part: p.path, spec: e, pos: net(terminal.get(key(p.path, a))!), neg: net(terminal.get(key(p.path, b))!) })
  }
  const wires: WireRun[] = runs.map((r) => ({ ...r, a: net(r.a), b: net(r.b) }))
  const finalTerminal = new Map([...terminal].map(([k, t]) => [k, net(t)]))

  // ── rotating groups: rotor ports rigidly joined turn together.
  const rotors = compiled.parts.filter((p) => p.spec.mechanical?.kind === 'rotor')
  const ruf = new UnionFind()
  const rIndex = new Map(rotors.map((p) => [p.path, ruf.make()]))
  const isRotorPort = (path: string, port: string) => {
    const m = compiled.byPath.get(path)?.spec.mechanical
    return m?.kind === 'rotor' && m.rotorPorts.includes(port)
  }
  for (const c of conns) {
    if (c.behavior !== 'fixed' && c.behavior !== 'fastened') continue
    if (isRotorPort(c.a.part, c.a.port) && isRotorPort(c.b.part, c.b.port)) {
      const pa = part(c.a.part), pb = part(c.b.part)
      const wa = worldPort(pa, c.a.port), wb = worldPort(pb, c.b.port)
      const span = (p: FlatPart, wp: ReturnType<typeof worldPort>) =>
        p.spec.type === 'shaft' && wp.port.id === 'mid' && p.spec.shape.kind === 'cylinder'
          ? p.spec.shape.length / 2 + 0.012
          : 0.04
      if (distance(wa.position, wb.position) <= Math.max(span(pa, wa), span(pb, wb)))
        ruf.union(rIndex.get(c.a.part)!, rIndex.get(c.b.part)!)
    }
  }
  const byRoot = new Map<number, FlatPart[]>()
  for (const p of rotors) {
    const r = ruf.find(rIndex.get(p.path)!)
    byRoot.set(r, [...(byRoot.get(r) ?? []), p])
  }
  const groups: Group[] = []
  const groupOf = new Map<string, number>()
  const axisOf = (p: FlatPart) => normalize(rotate(p.pose.quaternion, [1, 0, 0]))
  for (const members of byRoot.values()) {
    const axis = axisOf(members[0])
    const id = groups.length
    const ms: RotorMember[] = members.map((p) => {
      const d = dot(axisOf(p), axis)
      if (Math.abs(d) < 0.999) issues.push(`${p.path}: spin axis not in line with ${members[0].path}; the drive binds`)
      groupOf.set(p.path, id)
      return { part: p.path, sign: d >= 0 ? 1 : -1, spec: p.spec.mechanical as RotorMember['spec'] }
    })
    groups.push({
      id, members: ms, axis,
      inertia: ms.reduce((s, m) => s + m.spec.spinInertia, 0),
      weightN: members.reduce((s, p) => s + p.massKg * STANDARD_GRAVITY, 0),
    })
  }

  // ── gear and belt couplings.
  const couplings: Coupling[] = []
  for (const c of conns) {
    if (c.behavior !== 'gear' && c.behavior !== 'belt') continue
    const ga = groupOf.get(c.a.part), gb = groupOf.get(c.b.part)
    if (ga === undefined || gb === undefined) {
      issues.push(`${c.id}: ${c.behavior} between parts that cannot turn`)
      continue
    }
    const pa = part(c.a.part), pb = part(c.b.part)
    const wa = worldPort(pa, c.a.port), wb = worldPort(pb, c.b.port)
    if (c.behavior === 'gear') {
      // Teeth that do not engage (wrong module, skewed, off centre, faces apart) transmit nothing.
      const miss = gearMeshIssues(wa, wb).filter((i) => i.severity === 'error')
      if (miss.length) {
        issues.push(`${c.id}: no mesh, no drive: ${miss.map((i) => i.message).join('; ')}`)
        continue
      }
    }
    if (c.behavior === 'belt') {
      const tilt = Math.min(angleBetween(wa.normal, wb.normal), angleBetween(wa.normal, scale(wb.normal, -1)))
      if (tilt > Math.PI / 180) {
        issues.push(`${c.id}: belt runs off: pulleys out of parallel`)
        continue
      }
    }
    const ra = wa.port.pitchRadiusM ?? 0, rb = wb.port.pitchRadiusM ?? 0
    if (ra <= 0 || rb <= 0) {
      issues.push(`${c.id}: drive coupling has non-positive pitch radius`)
      continue
    }
    // Spin about each port's own axis, expressed in its group's axis.
    const sa = Math.sign(dot(wa.normal, groups[ga].axis) || 1)
    const sb = Math.sign(dot(wb.normal, groups[gb].axis) || 1)
    const same = dot(normalize(wa.normal), normalize(wb.normal)) >= 0 ? 1 : -1
    // ω about each port's own axis: gear mesh reverses, belt keeps. Convert to group axes.
    const portRatio = (c.behavior === 'gear' ? -1 : 1) * same * (ra / rb)
    const ratio = sa * sb * portRatio
    let limitNm = Infinity
    if (c.behavior === 'belt') {
      const belt = c.source.belt!
      // Exact algebraic identity: (e^(μθ) - 1) / (e^(μθ) + 1) === tanh(μθ / 2), overflow-free for any finite wrap.
      limitNm = 2 * belt.pretensionN * Math.tanh(0.5 * belt.frictionCoeff * belt.wrapRad) * rb
    } else {
      // Lewis bending at the weaker tooth: W_t = σ_y·F·m·Y (Shigley eq. 14-3).
      // Both gears carry the same tangential load; express the weaker one's limit as torque at b.
      const lim = [pa, pb].map((p) => {
        const g = p.spec.mechanical?.kind === 'rotor' ? p.spec.mechanical.gear : undefined
        if (!g) return Infinity
        const wt = 1e6 * material(p.spec.material).yieldMPa * (g.faceWidthMm / 1000) * (g.moduleMm / 1000) * g.lewisY
        return wt * rb
      })
      limitNm = Math.min(...lim)
    }
    couplings.push({ connection: c.id, kind: c.behavior, a: ga, b: gb, ra, rb, ratio, limitNm, partA: pa.path, partB: pb.path })
  }

  // ── bearings: a bore hinged on a rotor carries its share of that group's weight.
  const bearingConns: { part: string; group: number; spec: Extract<MechanicalSpec, { kind: 'bearing' }> }[] = []
  for (const c of conns) {
    if (c.behavior !== 'hinge' && c.behavior !== 'slider') continue
    for (const [mine, other] of [[c.a, c.b], [c.b, c.a]] as const) {
      const m = compiled.byPath.get(mine.part)?.spec.mechanical
      const g = groupOf.get(other.part)
      if (m?.kind === 'bearing' && g !== undefined) bearingConns.push({ part: mine.part, group: g, spec: m })
    }
  }
  const perGroup = new Map<number, number>()
  for (const b of bearingConns) perGroup.set(b.group, (perGroup.get(b.group) ?? 0) + 1)
  const bearings: BearingLink[] = bearingConns.map((b) => ({
    part: b.part, group: b.group, frictionCoeff: b.spec.frictionCoeff, boreMm: b.spec.boreMm, sealTorqueNm: b.spec.sealTorqueNm,
    radialN: groups[b.group].weightN / perGroup.get(b.group)!,
  }))

  // ── payloads on drum cables.
  const payloads: PayloadLink[] = []
  for (const c of conns) {
    if (c.behavior !== 'cable') continue
    for (const [mine, other] of [[c.a, c.b], [c.b, c.a]] as const) {
      const m = compiled.byPath.get(mine.part)?.spec.mechanical
      const drum = compiled.byPath.get(other.part)?.spec.mechanical
      const g = groupOf.get(other.part)
      if (m?.kind === 'payload' && drum?.kind === 'rotor' && drum.drum && g !== undefined) {
        const member = groups[g].members.find((x) => x.part === other.part)!
        payloads.push({
          sled: mine.part, drum: other.part, group: g, sign: member.sign, radiusM: drum.drum.radiusM, massKg: m.massKg,
          slopeRad: (m.slopeDeg * Math.PI) / 180, frictionCoeff: m.frictionCoeff, breakN: drum.drum.cableBreakN, cableLengthM: drum.drum.cableLengthM,
        })
      }
    }
  }

  // ── thermal zones.
  const zones: Zone[] = []
  const zoneIndex = new Map<string, number>()
  for (const p of compiled.parts) {
    if (!p.spec.zone) continue
    zoneIndex.set(p.path, zones.length)
    zones.push({ part: p.path, volumeM3: p.spec.zone.volumeM3, ach: p.spec.zone.airChangesPerHour })
  }
  const inZone = new Map<string, number>()
  const envelopeOf = new Map<string, number>()
  for (const c of conns) {
    for (const [mine, other] of [[c.a, c.b], [c.b, c.a]] as const) {
      const z = zoneIndex.get(other.part)
      if (z === undefined) continue
      if (other.port === 'interior') inZone.set(mine.part, z)
      if (other.port === 'envelope') {
        if (compiled.byPath.get(mine.part)?.spec.envelope) envelopeOf.set(mine.part, z)
        else issues.push(`${mine.part}: not a wall or roof panel, cannot enclose ${other.part}`)
      }
    }
  }

  // ── controls and signals.
  const controls: ControlPart[] = compiled.parts
    .filter((p) => p.spec.control)
    .map((p) => ({ part: p.path, spec: p.spec.control!, supply: elementOf.get(p.path) }))
  const signalSource = new Map<string, string>()
  for (const c of conns) if (c.behavior === 'signal') signalSource.set(key(c.b.part, c.b.port), c.a.part)
  const rpmTarget = new Map<string, number>()
  for (const ctl of controls) {
    if (ctl.spec.kind !== 'sensor' || ctl.spec.measures !== 'rpm') continue
    for (const c of conns) {
      const other = c.a.part === ctl.part && c.a.port === 'mount' ? c.b.part : c.b.part === ctl.part && c.b.port === 'mount' ? c.a.part : undefined
      const g = other !== undefined ? groupOf.get(other) : undefined
      if (g !== undefined) rpmTarget.set(ctl.part, g)
    }
  }

  const engines = findEngines(compiled)
  return {
    compiled, nets: netIndex.size, terminal: finalTerminal, elements, elementOf, wires,
    groups, groupOf, couplings, bearings, payloads, zones, inZone, envelopeOf, controls, signalSource, rpmTarget, issues,
    engines, engineIssues: engines.flatMap((e) => e.issues),
  }
}

export { key as terminalKey }
