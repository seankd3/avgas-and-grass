// Direct assembly. A part carried near a free port it can join is pulled onto it: a seat takes
// the one part it was made for, a shaft drops into a bore, bolt holes line up, faces meet, gears
// mesh. Carrying a part away from what it was joined to pulls it off. Wires, hoses, belts and
// signals are strung port to port where the parts stand. Every function is a pure document edit.
import * as E from '../engineering'
import { join } from './joins'

export type Dock = {
  /** The node being carried, and its port that meets the target. */
  readonly node: string
  readonly port: string
  readonly target: E.PortRef
  readonly behavior: E.Behavior
  /** Where the carried node lands. */
  readonly pose: E.Pose
  /** The target port in the assembly frame, for the highlight. */
  readonly at: E.Vec3
  /** How far apart the two ports were when the dock was found, m. */
  readonly gapM: number
  readonly bolt?: E.PartSpec
}

type Frame = { port: E.Port; position: E.Vec3; normal: E.Vec3; tangent: E.Vec3 }

const MOVING: ReadonlySet<E.Behavior> = new Set(['fixed', 'fastened', 'hinge', 'slider'])
const RIGID: ReadonlySet<E.Behavior> = new Set(['fixed', 'fastened'])

/** Ports that accept multiple connections (electrical rails, signal outputs, open mounting faces). */
export const openPort = (p: E.Port) =>
  p.kind.startsWith('wire-') || p.kind === 'signal-out' || (p.kind === 'face' && !p.fits && p.id !== 'seat')

const used = (a: E.Assembly, node: string, port: string) =>
  a.connections.some((c) => (c.a.node === node && c.a.port === port) || (c.b.node === node && c.b.port === port))

const STANDARD_BOLTS = [3, 4, 5, 6, 6.35, 8, 9.525, 10, 12, 12.7, 16, 20, 24]

/** The bolt a fitter would reach for: the largest standard size the holes pass, long enough to grip. */
export function boltFor(a: E.Port, b: E.Port): E.PartSpec {
  const hole = Math.min(a.boltDiameterMm ?? 6.5, b.boltDiameterMm ?? 6.5)
  const d = STANDARD_BOLTS.filter((x) => x <= hole - 0.2).pop() ?? 3
  const grip = (a.gripMm ?? a.thicknessMm ?? 0) + (b.gripMm ?? b.thicknessMm ?? 0)
  const lengthMm = Math.ceil((grip + 1.21 * d + 2) / 5) * 5
  return E.hexBolt({ diameterMm: d, lengthMm, torqueNm: Math.round(1.5 * d) })
}

/** How two free ports would join when one is carried to the other, and the snap that seats it. */
function pairing(
  carried: E.ComponentNode,
  mine: E.Port,
  other: E.ComponentNode,
  theirs: E.Port,
): { behavior: E.Behavior; snap: E.SnapKind | 'seat' | 'host' } | undefined {
  if (theirs.fits)
    return carried.kind === 'part' && carried.part.type === theirs.fits && mine.id === 'seat'
      ? { behavior: 'fixed', snap: 'seat' }
      : undefined
  if (mine.fits)
    return other.kind === 'part' && other.part.type === mine.fits && theirs.id === 'seat'
      ? { behavior: 'fixed', snap: 'host' }
      : undefined
  // A part's own `seat` goes only on the seat that names its type.
  if (mine.id === 'seat' || theirs.id === 'seat') return
  const kinds = [mine.kind, theirs.kind]
  const both = (x: E.PortKind, y: E.PortKind) => (kinds[0] === x && kinds[1] === y) || (kinds[0] === y && kinds[1] === x)
  if (both('gear-tooth', 'gear-tooth')) return { behavior: 'gear', snap: 'gear-mesh' }
  if (both('bolt-hole', 'bolt-hole')) return { behavior: 'fastened', snap: 'coaxial-bolts' }
  if (both('shaft', 'bearing') || both('shaft', 'bolt-hole')) return { behavior: 'fixed', snap: 'concentric' }
  if ((mine.kind === 'face' || mine.kind === 'mount') && (theirs.kind === 'face' || theirs.kind === 'mount'))
    return { behavior: 'fixed', snap: 'flush' }
}

/**
 * Distance from a carried port to a target: to a face's plane when it lies over the face, and for
 * two gears, how far their pitch circles are from rolling on each other.
 */
function reachTo(point: E.Vec3, mine: E.Port, target: Frame) {
  const apart = E.sub(point, target.position)
  if (mine.kind === 'gear-tooth' && target.port.kind === 'gear-tooth') {
    const centres = E.length(E.reject(apart, target.normal))
    const pitch = (mine.pitchRadiusM ?? 0) + (target.port.pitchRadiusM ?? 0)
    return Math.abs(centres - pitch) + Math.abs(E.dot(apart, target.normal))
  }
  if (target.port.kind !== 'face' || !target.port.areaM2) return E.length(apart)
  const across = E.length(E.reject(apart, target.normal))
  const radius = 0.6 * Math.sqrt(target.port.areaM2)
  return across <= radius ? Math.abs(E.dot(apart, target.normal)) : E.length(apart)
}

/**
 * The best free port within `reachM` of one of the carried node's free ports, with the pose the
 * node snaps to. `pose` is where the node is being carried; `others` are moved with it and
 * cannot be docked to.
 */
export function findDock(
  a: E.Assembly,
  nodeId: string,
  pose: E.Pose,
  reachM: number,
  others: ReadonlySet<string> = new Set(),
): Dock | undefined {
  const carried = a.nodes.find((n) => n.id === nodeId)
  if (!carried) return
  let best: (Dock & { score: number }) | undefined
  const live = pullApart(E.setPose(a, nodeId, pose), [nodeId, ...others]).assembly
  const mine = E.nodePorts(carried).filter((p) => !used(live, nodeId, p.id))
  for (const other of a.nodes) {
    if (other.id === nodeId || others.has(other.id)) continue
    for (const theirs of E.nodePorts(other)) {
      if (!openPort(theirs) && used(live, other.id, theirs.id)) continue
      const target: Frame = { port: theirs, ...E.portFrame(other.pose, theirs) }
      for (const port of mine) {
        if (linked(live, { node: nodeId, port: port.id }, { node: other.id, port: theirs.id })) continue
        const gap = reachTo(E.transformPoint(pose, port.position), port, target)
        if (gap > reachM) continue
        const plan = pairing(carried, port, other, theirs)
        if (!plan) continue
        // Seats pull hardest, faces least: a near seat wins over a nearer face.
        const score = gap + (plan.snap === 'seat' || plan.snap === 'host' ? 0 : plan.snap === 'flush' ? 0.02 : 0.01)
        if (best && score >= best.score) continue
        let landed: E.Pose
        if (plan.snap === 'seat') landed = E.fitOffset(target, port)
        else if (plan.snap === 'host') landed = E.hostOffset(target, port)
        else {
          const local = { port, position: port.position, normal: port.normal, tangent: port.tangent }
          const snapped = E.snapPose(plan.snap, local, pose, target, { axialOffsetM: 0 })
          if (!snapped.ok) continue
          landed = snapped.pose
        }
        best = {
          node: nodeId,
          port: port.id,
          target: { node: other.id, port: theirs.id },
          behavior: plan.behavior,
          pose: landed,
          at: target.position,
          gapM: gap,
          bolt: plan.behavior === 'fastened' ? boltFor(port, theirs) : undefined,
          score,
        }
      }
    }
  }
  if (!best) return
  const { score: _score, ...dock } = best
  return dock
}

/** Seat the carried node where the dock puts it and join the two ports. */
export function dock(a: E.Assembly, d: Dock): E.Assembly {
  return E.connect(E.setPose(a, d.node, d.pose), {
    a: { node: d.node, port: d.port },
    b: d.target,
    behavior: d.behavior,
    fastener: d.bolt ? { bolt: d.bolt, count: 1 } : undefined,
  })
}

/** Whether a structural joint still holds its two ports together. */
function holds(a: E.Assembly, c: E.Connection, toleranceM: number) {
  const ra = E.resolvePort(a, c.a)
  const rb = E.resolvePort(a, c.b)
  if (!ra || !rb) return false
  const pa = E.portFrame(ra.partPose, ra.port)
  const pb = E.portFrame(rb.partPose, rb.port)
  const kinds = [ra.port.kind, rb.port.kind]
  const tilt = Math.min(E.angleBetween(pa.normal, pb.normal), E.angleBetween(pa.normal, E.scale(pb.normal, -1)))
  if (tilt > (2 * Math.PI) / 180) return false
  const apart = E.sub(pb.position, pa.position)
  const seat = ra.port.fits !== undefined || rb.port.fits !== undefined || ra.port.id === 'seat' || rb.port.id === 'seat'
  if (seat || (c.behavior === 'fixed' && !kinds.includes('face'))) return E.length(apart) <= toleranceM
  // Faces may slide over each other while still overlapping, sliding collars along their shafts; neither may come apart.
  if (kinds.includes('face')) {
    if (Math.abs(E.dot(apart, pa.normal)) > toleranceM) return false
    const extent = (r: E.ResolvedPort) => {
      const n = E.findNode(a, r.partPath)
      if (!n || n.kind !== 'part') return r.port.areaM2 ? Math.sqrt(r.port.areaM2) : 0.25
      const s = n.part.shape
      return s.kind === 'box' ? Math.hypot(s.size[0], s.size[1], s.size[2]) / 2 : Math.hypot(s.length / 2, s.radius)
    }
    return E.length(E.reject(apart, pa.normal)) <= extent(ra) + extent(rb) + toleranceM
  }
  if (kinds.every((k) => k === 'mount')) return E.length(apart) <= toleranceM
  return E.length(E.reject(apart, pa.normal)) <= toleranceM
}

/**
 * After nodes have been carried, the joints they were pulled out of. Joints between two carried
 * nodes, gears and flexible runs (wires, hoses, belts, signals, cables) are left alone.
 */
export function pullApart(a: E.Assembly, moved: readonly string[], toleranceM = 0.002) {
  const inside = new Set(moved)
  const detached = a.connections.filter(
    (c) =>
      MOVING.has(c.behavior) && inside.has(c.a.node) !== inside.has(c.b.node) && !holds(a, c, toleranceM),
  )
  return { assembly: detached.reduce((next, c) => E.disconnect(next, c.id), a), detached }
}

/** Every node held rigidly to this one: what moves with it when the whole unit is carried. */
export function cluster(a: E.Assembly, id: string): string[] {
  const seen = new Set([id])
  const queue = [id]
  while (queue.length) {
    const n = queue.pop()!
    for (const c of a.connections) {
      if (!RIGID.has(c.behavior)) continue
      const other = c.a.node === n ? c.b.node : c.b.node === n ? c.a.node : undefined
      if (other !== undefined && !seen.has(other)) seen.add(other), queue.push(other)
    }
  }
  return [...seen]
}

/** Behaviours for stringing two ports together where they stand, most likely first. */
const PREFERENCE: readonly E.Behavior[] = ['wire', 'hose', 'signal', 'belt', 'cable', 'gear', 'fastened', 'fixed', 'hinge', 'slider']

const linked = (a: E.Assembly, x: E.PortRef, y: E.PortRef) =>
  a.connections.some(
    (c) =>
      (c.a.node === x.node && c.a.port === x.port && c.b.node === y.node && c.b.port === y.port) ||
      (c.a.node === y.node && c.a.port === y.port && c.b.node === x.node && c.b.port === x.port),
  )

/** How two ports can be strung together without moving either part, or undefined. */
export function linkBehavior(a: E.Assembly, from: E.PortRef, to: E.PortRef): E.Behavior | undefined {
  if (from.node === to.node || linked(a, from, to)) return
  const pa = E.resolvePort(a, from)?.port
  const pb = E.resolvePort(a, to)?.port
  if (!pa || !pb) return
  if ((!openPort(pa) && used(a, from.node, from.port)) || (!openPort(pb) && used(a, to.node, to.port))) return
  return PREFERENCE.find((b) => E.compatible(b, pa.kind, pb.kind) || (b === 'signal' && E.compatible(b, pb.kind, pa.kind)))
}

/** Every free port on another node that `from` can be strung to. */
export function linkTargets(a: E.Assembly, from: E.PortRef): E.PortRef[] {
  return a.nodes.flatMap((n) =>
    E.nodePorts(n)
      .map((p) => ({ node: n.id, port: p.id }))
      .filter((to) => linkBehavior(a, from, to) !== undefined),
  )
}

/** String two ports together where they stand: a wire, hose, belt or signal, or a joint in place. */
export function link(a: E.Assembly, from: E.PortRef, to: E.PortRef): E.Assembly {
  const behavior = linkBehavior(a, from, to)
  if (!behavior) throw Error('Those ports cannot be joined')
  const bolt =
    behavior === 'fastened' ? boltFor(E.resolvePort(a, from)!.port, E.resolvePort(a, to)!.port) : undefined
  return join(a, from, to, behavior, false, bolt)
}

/** The other behaviours a joint could have between the same two ports. */
export function alternatives(a: E.Assembly, c: E.Connection): E.Behavior[] {
  const ka = E.resolvePort(a, c.a)?.port.kind
  const kb = E.resolvePort(a, c.b)?.port.kind
  if (!ka || !kb) return []
  return E.BEHAVIORS.filter(
    (b) => b !== 'fastened' && (E.compatible(b, ka, kb) || (b === 'signal' && E.compatible(b, kb, ka))),
  )
}

/** Change a joint's behaviour in place. Bolts come off a fastened joint that becomes anything else. */
export function rejoin(a: E.Assembly, id: string, behavior: E.Behavior): E.Assembly {
  const c = a.connections.find((x) => x.id === id)
  if (!c) throw Error('No such joint')
  const ra = E.resolvePort(a, c.a)!.port
  const rb = E.resolvePort(a, c.b)!.port
  const next: E.Connection = {
    id: c.id,
    a: c.a,
    b: c.b,
    behavior,
    fastener: behavior === 'fastened' ? (c.fastener ?? { bolt: boltFor(ra, rb), count: 1 }) : undefined,
    wire: behavior === 'wire' ? (c.wire ?? { awg: 12, lengthM: 0.5 }) : undefined,
    belt: behavior === 'belt' ? (c.belt ?? { pretensionN: 80, frictionCoeff: 0.45, wrapRad: Math.PI }) : undefined,
  }
  E.validateConnection(a, next)
  return { ...a, connections: a.connections.map((x) => (x.id === id ? next : x)) }
}
