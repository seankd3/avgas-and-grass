// Building engines in a drawing: size a part for the seat it is dropped on, keep fitted parts on
// their seats when a part changes size, lay out a whole engine from a displacement, and open a
// catalogue petrol engine up into the same parts without losing its shaft or its mounting. Every
// function is a pure document edit.

import {
  buildPart,
  camshaft,
  carburettor,
  connectingRod,
  crankcase,
  crankshaft,
  cylinderBarrel,
  cylinderHead,
  engineFlywheel,
  magneto,
  type PartSpec,
  type PartType,
  pistonCrownM,
  piston,
  portOf,
  sparkPlug,
} from './catalog'
import { fitOffset } from './engine'
import {
  addNode,
  type Assembly,
  type ComponentNode,
  type Connection,
  connect,
  type PortRef,
  partNode,
  portFrame,
  resolvePort,
  setPose,
  validateConnection,
} from './graph'
import { composePose, type Pose, rotate, sub, transformPoint } from './math'

/** Short names for one-click fitting. */
const FIT_LABELS: Partial<Record<PartType, string>> = {
  crankshaft: 'Crankshaft',
  'engine-flywheel': 'Flywheel',
  'connecting-rod': 'Rod',
  piston: 'Piston',
  'cylinder-barrel': 'Barrel',
  'cylinder-head': 'Head',
  'spark-plug': 'Plug',
  carburettor: 'Carburettor',
  camshaft: 'Camshaft',
  magneto: 'Magneto',
}
/** Node ids a fitted part takes, before any number. */
const FIT_IDS: Partial<Record<PartType, string>> = {
  'engine-flywheel': 'flywheel',
  'connecting-rod': 'rod',
  'cylinder-barrel': 'barrel',
  'cylinder-head': 'head',
  'spark-plug': 'plug',
  carburettor: 'carb',
}
/** Cylinder-numbered parts. */
const NUMBERED = new Set<PartType>(['connecting-rod', 'piston', 'cylinder-barrel', 'cylinder-head', 'spark-plug', 'carburettor'])

/** An unused node id: `base`, else `base-2`, `base-3`... */
function freshId(asm: Assembly, base: string) {
  if (!asm.nodes.some((n) => n.id === base)) return base
  for (let k = 2; ; k++) if (!asm.nodes.some((n) => n.id === `${base}-${k}`)) return `${base}-${k}`
}

const partsOf = (asm: Assembly, type: PartType) =>
  asm.nodes.flatMap((n) => (n.kind === 'part' && n.part.type === type ? [n.part] : []))

/**
 * The part a parts counter would hand you for a seat: the same as one already in the drawing (a
 * twin's second barrel matches its first), with its mating journal sized to the host. Fits and
 * clearances are left to the mechanic.
 */
export function suitedPart(asm: Assembly, type: PartType, host: PartSpec): PartSpec {
  const like = { ...(partsOf(asm, type)[0]?.params ?? {}) }
  const h = host.params
  switch (type) {
    case 'crankshaft':
      return crankshaft({
        ...like,
        throws: Number(h.cylinders),
        pitchMm: Number(h.pitchMm),
        shaftMm: Number(h.mainMm),
      })
    case 'engine-flywheel':
      return engineFlywheel({ ...like, boreMm: Number(h.shaftMm) })
    case 'connecting-rod':
      return connectingRod({ ...like, bigEndMm: Number(h.shaftMm) })
    default:
      return buildPart(type, like)
  }
}

/** Put a part on a seat with its own seat port and join them: exact, no alignment drift. */
function seatOn(asm: Assembly, host: PortRef, id: string, spec: PartSpec, add: boolean): Assembly {
  const resolved = resolvePort(asm, host)
  const mine = portOf(spec, 'seat')
  if (!resolved || !mine) throw new Error(`${host.node}.${host.port} is not a seat`)
  const pose = fitOffset({ port: resolved.port, ...portFrame(resolved.partPose, resolved.port) }, mine)
  const placed = add ? addNode(asm, partNode(id, spec, pose)) : setPose(asm, id, pose)
  return connect(placed, { a: { node: id, port: 'seat' }, b: host, behavior: 'fixed' })
}

/**
 * After a part changes size, carry everything seated on it to its seats again, and on down the
 * chain: a longer rod lifts its piston, a longer stroke moves the rods to the new pins, a taller
 * deck raises the barrels and all they carry.
 */
export function reseat(asm: Assembly, nodeId: string, seen = new Set<string>()): Assembly {
  const host = asm.nodes.find((n) => n.id === nodeId)
  if (host?.kind !== 'part' || seen.has(nodeId)) return asm
  seen.add(nodeId)
  let a = asm
  for (const c of asm.connections) {
    const [mine, other] = c.a.node === nodeId ? [c.a, c.b] : c.b.node === nodeId ? [c.b, c.a] : []
    if (!mine || !other || other.port !== 'seat') continue
    const seat = portOf(host.part, mine.port)
    const child = a.nodes.find((n) => n.id === other.node)
    if (!seat?.fits || child?.kind !== 'part' || child.part.type !== seat.fits) continue
    const resolved = resolvePort(a, mine)!
    a = setPose(a, child.id, fitOffset({ port: resolved.port, ...portFrame(resolved.partPose, resolved.port) }, portOf(child.part, 'seat')!))
    a = reseat(a, child.id, seen)
  }
  return a
}

// ───────────────────────────── whole engines ─────────────────────────────

export type EngineDesign = {
  readonly cylinders: 1 | 2
  readonly boreMm: number
  readonly strokeMm: number
  readonly rodMm: number
  readonly compressionRatio: number
  readonly shaftMm: number
  readonly governorRpm: number
  /** Crank centre height above the crankcase foot, mm. */
  readonly footMm?: number
}

const round = (x: number, step = 0.1) => Math.round(x / step) * step

/**
 * A sound, slightly over-square engine of a displacement: stroke 0.7 × bore, rod 1.82 × stroke,
 * 8.5:1, as the 1990s industrial engines were laid out.
 */
export function engineDesign(
  displacementCc: number,
  opts: { cylinders?: 1 | 2; shaftMm?: number; governorRpm?: number; footMm?: number } = {},
): EngineDesign {
  const cylinders = opts.cylinders ?? 1
  const bore = Math.cbrt((displacementCc / cylinders) * 1000 * (4 / (0.7 * Math.PI)))
  const boreMm = round(bore)
  const strokeMm = round(0.7 * bore)
  return {
    cylinders,
    boreMm,
    strokeMm,
    rodMm: round(1.82 * strokeMm, 1),
    compressionRatio: 8.5,
    shaftMm: opts.shaftMm ?? 20,
    governorRpm: opts.governorRpm ?? 3600,
    footMm: opts.footMm,
  }
}

/** The parts of an engine design, every one sized to its neighbours. */
export function engineParts(d: EngineDesign) {
  const pistonMm = round(d.boreMm - 0.06, 0.01)
  const pitchMm = Math.max(100, Math.round(1.5 * d.boreMm))
  // Deck: crown at TDC 0.9 mm below the head face.
  const deckMm = round(d.strokeMm / 2 + d.rodMm + pistonCrownM(pistonMm) * 1000 + 0.9 - 1.2 * d.boreMm, 0.01)
  const sweptCc = (Math.PI / 4) * (d.boreMm / 10) ** 2 * (d.strokeMm / 10)
  const squishCc = (Math.PI / 4) * (d.boreMm / 10) ** 2 * 0.09
  const flywheelR = Math.min(250, Math.max(60, Math.round(1.65 * d.boreMm)))
  return {
    crankcase: crankcase({
      cylinders: d.cylinders,
      deckMm,
      footMm: d.footMm ?? Math.max(120, flywheelR + 15),
      mainMm: d.shaftMm,
      pitchMm,
    }),
    crankshaft: crankshaft({ throws: d.cylinders, strokeMm: d.strokeMm, shaftMm: d.shaftMm, pitchMm }),
    flywheel: engineFlywheel({
      massKg: round(2 + (sweptCc * d.cylinders) / 45),
      radiusMm: flywheelR,
      boreMm: d.shaftMm,
    }),
    rod: connectingRod({ lengthMm: d.rodMm, bigEndMm: d.shaftMm }),
    piston: piston({ diameterMm: pistonMm }),
    barrel: cylinderBarrel({ boreMm: d.boreMm }),
    head: cylinderHead({
      chamberCc: round(sweptCc / (d.compressionRatio - 1) - squishCc),
      valveMm: Math.min(45, Math.max(12, round(0.4 * d.boreMm))),
    }),
    plug: sparkPlug({ gapMm: 0.7 }),
    carburettor: carburettor({ venturiMm: Math.min(40, Math.max(8, round(0.28 * d.boreMm))), airFuelRatio: 12.8 }),
    camshaft: camshaft({ liftMm: round(0.09 * d.boreMm), durationDeg: 240 }),
    magneto: magneto({ advanceDeg: 22, governorRpm: d.governorRpm }),
  }
}

/**
 * A complete engine on its own: the crankcase at the origin, everything fitted seat by seat with
 * the crank at top dead centre of cylinder 1.
 */
export function engineKit(d: EngineDesign, name = d.cylinders === 1 ? 'Single-cylinder engine' : 'Inline twin engine'): Assembly {
  const p = engineParts(d)
  let a: Assembly = { name, nodes: [partNode('crankcase', p.crankcase)], connections: [], ports: [] }
  const fit = (host: string, port: string, id: string, spec: PartSpec) => {
    a = seatOn(a, { node: host, port }, id, spec, true)
  }
  fit('crankcase', 'main', 'crankshaft', p.crankshaft)
  fit('crankshaft', 'rear', 'flywheel', p.flywheel)
  fit('crankcase', 'cam', 'camshaft', p.camshaft)
  fit('crankcase', 'ignition', 'magneto', p.magneto)
  for (let i = 1; i <= d.cylinders; i++) {
    fit('crankshaft', `pin-${i}`, `rod-${i}`, p.rod)
    fit(`rod-${i}`, 'wrist', `piston-${i}`, p.piston)
    fit('crankcase', `deck-${i}`, `barrel-${i}`, p.barrel)
    fit(`barrel-${i}`, 'head', `head-${i}`, p.head)
    fit(`head-${i}`, 'spark', `plug-${i}`, p.plug)
    fit(`head-${i}`, 'intake', `carb-${i}`, p.carburettor)
  }
  return a
}

/**
 * Lay another assembly's nodes and connections into this one at a pose. Ids that clash take a
 * prefix. Returns the new drawing and the id each incoming node ended up with.
 */
export function mergeAssembly(into: Assembly, from: Assembly, at: Pose, prefix: string) {
  const rename = new Map<string, string>()
  let a = into
  for (const n of from.nodes) {
    const id = a.nodes.some((m) => m.id === n.id) ? freshId(a, `${prefix}-${n.id}`) : n.id
    rename.set(n.id, id)
    a = addNode(a, { ...n, id, pose: composePose(at, n.pose) } as ComponentNode)
  }
  const ref = (r: PortRef): PortRef => ({ node: rename.get(r.node)!, port: r.port })
  for (const c of from.connections) {
    const { id: _id, ...rest } = c
    a = connect(a, { ...rest, a: ref(c.a), b: ref(c.b) })
  }
  return { assembly: a, rename }
}

/**
 * Open a catalogue petrol engine into its parts, in place. The new crankshaft's output lands
 * exactly where the old shaft was, on the same axis, and the crankcase foot sits in the old foot's
 * plane, so whatever the shaft drove and whatever the engine stood on stay joined.
 */
export function openEngine(asm: Assembly, nodeId: string): { assembly: Assembly; ids: string[] } {
  const node = asm.nodes.find((n) => n.id === nodeId)
  if (node?.kind !== 'part' || node.part.type !== 'petrol-engine') throw new Error(`${nodeId} is not a petrol engine`)
  const spec = node.part
  const shaft = portOf(spec, 'shaft')!
  const foot = portOf(spec, 'foot')!
  const design = engineDesign(Number(spec.params.displacementCc), {
    shaftMm: Number(spec.params.shaftMm),
    governorRpm: Number(spec.params.governorRpm),
    footMm: Math.round(-foot.position[1] * 1000),
  })
  const kit = engineKit(design)
  const crank = kit.nodes.find((n) => n.id === 'crankshaft')
  if (crank?.kind !== 'part') throw new Error('engine kit has no crankshaft')
  const output = transformPoint(crank.pose, portOf(crank.part, 'shaft')!.position)
  const q = node.pose.quaternion
  const at: Pose = { position: sub(transformPoint(node.pose, shaft.position), rotate(q, output)), quaternion: q }

  // Lift the old engine out, keeping what it was joined to.
  const outside = asm.connections.filter((c) => c.a.node === nodeId || c.b.node === nodeId)
  const without: Assembly = {
    ...asm,
    nodes: asm.nodes.filter((n) => n.id !== nodeId),
    connections: asm.connections.filter((c) => !outside.includes(c)),
    ports: asm.ports.filter((p) => p.node !== nodeId),
  }
  const { assembly, rename } = mergeAssembly(without, kit, at, nodeId)
  const moved = (r: PortRef): PortRef =>
    r.node !== nodeId
      ? r
      : r.port === 'shaft'
        ? { node: rename.get('crankshaft')!, port: 'shaft' }
        : { node: rename.get('crankcase')!, port: 'foot' }
  let a = assembly
  for (const c of outside) {
    const next: Connection = { ...c, a: moved(c.a), b: moved(c.b) }
    validateConnection(a, next)
    a = { ...a, connections: [...a.connections, next] }
  }
  a = {
    ...a,
    ports: [...a.ports, ...asm.ports.filter((p) => p.node === nodeId).map((p) => ({ id: p.id, ...moved(p) }))],
  }
  return { assembly: a, ids: [...rename.values()] }
}
