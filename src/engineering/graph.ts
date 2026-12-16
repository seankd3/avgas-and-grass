// The assembly document. A component is either an atomic part or a whole sub-assembly, and a
// sub-assembly can be mounted anywhere a part can: a wheel, a generator or a cabin wall is just an
// assembly that exposes some of its inner ports. Poses are free and continuous; nothing is gridded.
//
// Every edit is a pure function returning a new document, so dismantling a wheel, packing a battery
// bank into a module or moving a battery from the aeroplane to the cabin all use the same operations.

import { AWG_RANGE, isAwg, type PartSpec, type Port, type PortKind } from './catalog'
import {
  composePose, identityPose, invertPose, type Pose, transformDir, transformPoint, type Vec3,
} from './math'

export const BEHAVIORS = ['fixed', 'fastened', 'hinge', 'slider', 'gear', 'belt', 'cable', 'wire', 'hose', 'signal'] as const
export type Behavior = (typeof BEHAVIORS)[number]

export type PortRef = { readonly node: string; readonly port: string }

/** Bolts through a joint: `count` of them on a pattern of `spacingM` (centre to centre). */
export type Fastening = { readonly bolt: PartSpec; readonly count: number; readonly spacingM?: number; readonly shearPlanes?: number }

export type Connection = {
  readonly id: string
  readonly a: PortRef
  readonly b: PortRef
  readonly behavior: Behavior
  readonly fastener?: Fastening
  /** A wire run between two terminals; without it the terminals are joined directly. */
  readonly wire?: { readonly awg: number; readonly lengthM: number }
  /** A belt's static tension each side, its friction and wrap angle on the smaller pulley. */
  readonly belt?: { readonly pretensionN: number; readonly frictionCoeff: number; readonly wrapRad: number }
}

export type PartNode = { readonly kind: 'part'; readonly id: string; readonly pose: Pose; readonly part: PartSpec }
export type SubAssemblyNode = { readonly kind: 'assembly'; readonly id: string; readonly pose: Pose; readonly assembly: Assembly }
export type ComponentNode = PartNode | SubAssemblyNode

/** A port of an inner component offered to whatever this assembly is mounted in. */
export type ExposedPort = { readonly id: string; readonly node: string; readonly port: string }

export type Assembly = {
  readonly name: string
  readonly nodes: readonly ComponentNode[]
  readonly connections: readonly Connection[]
  readonly ports: readonly ExposedPort[]
}

export const PATH_SEPARATOR = '/'

export const emptyAssembly = (name: string): Assembly => ({ name, nodes: [], connections: [], ports: [] })
export const partNode = (id: string, part: PartSpec, pose: Pose = identityPose()): PartNode => ({ kind: 'part', id, pose, part })
export const subAssemblyNode = (id: string, assembly: Assembly, pose: Pose = identityPose()): SubAssemblyNode => ({
  kind: 'assembly', id, pose, assembly,
})

// ───────────────────────────── ports through the hierarchy ─────────────────────────────

/** A port as seen from the frame of the node that owns it (sub-assembly ports carry their inner pose). */
export type ResolvedPort = {
  readonly port: Port
  /** Path of the atomic part that really owns the port, relative to the node. */
  readonly partPath: string
  /** The owning part's port id. */
  readonly partPort: string
  /** Pose of the owning part in the node's frame. */
  readonly partPose: Pose
}

/** Resolve a node's port down to the atomic part that owns it. */
export function resolveNodePort(node: ComponentNode, portId: string): ResolvedPort | undefined {
  if (node.kind === 'part') {
    const port = node.part.ports.find((p) => p.id === portId)
    return port && { port, partPath: node.id, partPort: port.id, partPose: node.pose }
  }
  const exposed = node.assembly.ports.find((p) => p.id === portId)
  if (!exposed) return undefined
  const inner = node.assembly.nodes.find((n) => n.id === exposed.node)
  if (!inner) return undefined
  const r = resolveNodePort(inner, exposed.port)
  if (!r) return undefined
  return {
    port: r.port,
    partPath: node.id + PATH_SEPARATOR + r.partPath,
    partPort: r.partPort,
    partPose: composePose(node.pose, r.partPose),
  }
}

export function resolvePort(asm: Assembly, ref: PortRef): ResolvedPort | undefined {
  const node = asm.nodes.find((n) => n.id === ref.node)
  return node && resolveNodePort(node, ref.port)
}

/** A port's position, normal and tangent in the frame that `partPose` is expressed in. */
export function portFrame(partPose: Pose, port: Port): { position: Vec3; normal: Vec3; tangent: Vec3 } {
  return {
    position: transformPoint(partPose, port.position),
    normal: transformDir(partPose, port.normal),
    tangent: transformDir(partPose, port.tangent),
  }
}

/**
 * The ports a node offers, with their kinds and dimensions, in the node's own frame (as a part's
 * ports are): a sub-assembly's exposed ports carry every inner pose down to the part that owns them.
 */
export function nodePorts(node: ComponentNode): Port[] {
  if (node.kind === 'part') return [...node.part.ports]
  const local: ComponentNode = { ...node, pose: identityPose() }
  return node.assembly.ports.flatMap((e) => {
    const r = resolveNodePort(local, e.id)
    return r ? [{ ...r.port, ...portFrame(r.partPose, r.port), id: e.id }] : []
  })
}

/** Find a component by path ("wheel/bearing-a"). */
export function findNode(asm: Assembly, path: string): ComponentNode | undefined {
  const [head, ...rest] = path.split(PATH_SEPARATOR)
  const node = asm.nodes.find((n) => n.id === head)
  if (!node || rest.length === 0) return node
  return node.kind === 'assembly' ? findNode(node.assembly, rest.join(PATH_SEPARATOR)) : undefined
}

// ───────────────────────────── connection rules ─────────────────────────────

const STRUCTURAL: ReadonlySet<PortKind> = new Set(['shaft', 'bearing', 'bolt-hole', 'face', 'mount', 'cable', 'fluid'])
const pair = (a: PortKind, b: PortKind, x: PortKind, y: PortKind) => (a === x && b === y) || (a === y && b === x)

/** Whether two port kinds can be joined by a behaviour. */
export function compatible(behavior: Behavior, a: PortKind, b: PortKind): boolean {
  switch (behavior) {
    case 'fixed':
      return STRUCTURAL.has(a) && STRUCTURAL.has(b)
    case 'fastened':
      return ['bolt-hole', 'face', 'mount'].includes(a) && ['bolt-hole', 'face', 'mount'].includes(b)
    case 'hinge':
      return pair(a, b, 'shaft', 'bearing') || pair(a, b, 'bolt-hole', 'bolt-hole') || pair(a, b, 'mount', 'mount') || pair(a, b, 'shaft', 'bolt-hole')
    case 'slider':
      return pair(a, b, 'shaft', 'bearing') || pair(a, b, 'face', 'face')
    case 'gear':
      return a === 'gear-tooth' && b === 'gear-tooth'
    case 'belt':
      return a === 'cable' && b === 'cable'
    case 'cable':
      return pair(a, b, 'cable', 'cable') || pair(a, b, 'cable', 'mount')
    case 'wire':
      return (a === 'wire-pos' || a === 'wire-neg') && (b === 'wire-pos' || b === 'wire-neg')
    case 'hose':
      return a === 'fluid' && b === 'fluid'
    case 'signal':
      return a === 'signal-out' && b === 'signal-in'
  }
}

// ───────────────────────────── edits ─────────────────────────────

function checkId(id: string, what: string) {
  if (!id || id.includes(PATH_SEPARATOR)) throw new Error(`${what} id "${id}" must be non-empty and contain no "${PATH_SEPARATOR}"`)
}

export function addNode(asm: Assembly, node: ComponentNode): Assembly {
  checkId(node.id, 'node')
  if (asm.nodes.some((n) => n.id === node.id)) throw new Error(`node "${node.id}" already exists in ${asm.name}`)
  return { ...asm, nodes: [...asm.nodes, node] }
}

/** Remove a node, its connections and any exposed ports that pointed into it. */
export function removeNode(asm: Assembly, id: string): Assembly {
  return extractNode(asm, id).assembly
}

/** Remove a node and hand it back, so it can be mounted somewhere else. */
export function extractNode(asm: Assembly, id: string): { assembly: Assembly; node: ComponentNode; connections: Connection[] } {
  const node = asm.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`no node "${id}" in ${asm.name}`)
  const touching = (c: Connection) => c.a.node === id || c.b.node === id
  return {
    node,
    connections: asm.connections.filter(touching),
    assembly: {
      ...asm,
      nodes: asm.nodes.filter((n) => n.id !== id),
      connections: asm.connections.filter((c) => !touching(c)),
      ports: asm.ports.filter((p) => p.node !== id),
    },
  }
}

export function setPose(asm: Assembly, id: string, pose: Pose): Assembly {
  if (!asm.nodes.some((n) => n.id === id)) throw new Error(`no node "${id}" in ${asm.name}`)
  return { ...asm, nodes: asm.nodes.map((n) => (n.id === id ? { ...n, pose } : n)) }
}

export type ConnectInput = Omit<Connection, 'id'> & { readonly id?: string }

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const positive = (x: unknown): x is number => finite(x) && x > 0
const wholeAtLeast1 = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1

/**
 * The one check every connection passes, however it was made (an edit, a loaded document or a
 * document assembled by hand and compiled): its ports exist and suit the behaviour, and its hardware
 * is physically real (strictly positive, finite lengths, spacings and counts). Returns the ends in
 * their canonical order (a signal runs from its output to its input).
 */
export function validateConnection(asm: Assembly, input: ConnectInput): { a: PortRef; b: PortRef } {
  if (!(BEHAVIORS as readonly string[]).includes(input.behavior)) throw new Error(`connect: unknown behaviour "${String(input.behavior)}"`)
  const ra = resolvePort(asm, input.a)
  const rb = resolvePort(asm, input.b)
  if (!ra) throw new Error(`connect: no port ${input.a.node}.${input.a.port}`)
  if (!rb) throw new Error(`connect: no port ${input.b.node}.${input.b.port}`)
  if (input.a.node === input.b.node) throw new Error('connect: a component cannot connect to itself')
  let { a, b } = input
  let ka = ra.port.kind, kb = rb.port.kind
  if (input.behavior === 'signal' && ka === 'signal-in' && kb === 'signal-out') {
    ;[a, b] = [b, a]
    ;[ka, kb] = [kb, ka]
  }
  if (!compatible(input.behavior, ka, kb)) throw new Error(`connect: ${input.behavior} cannot join ${ka} to ${kb}`)
  const { fastener, wire, belt } = input
  if (fastener && input.behavior !== 'fastened') throw new Error('connect: only a fastened joint takes bolts')
  if (wire && input.behavior !== 'wire') throw new Error('connect: only a wire connection takes a wire run')
  if (belt && input.behavior !== 'belt') throw new Error('connect: only a belt connection takes belt data')
  if (input.behavior === 'fastened') {
    if (!fastener?.bolt?.fastener) throw new Error('connect: a fastened joint needs bolt hardware')
    if (!wholeAtLeast1(fastener.count)) throw new Error('connect: bolt count must be a whole number ≥ 1')
    if (fastener.spacingM !== undefined && !positive(fastener.spacingM)) throw new Error('connect: bolt spacing must be a finite length > 0 m')
    if (fastener.shearPlanes !== undefined && !wholeAtLeast1(fastener.shearPlanes)) throw new Error('connect: shear planes must be a whole number ≥ 1')
  }
  if (wire) {
    if (!isAwg(wire.awg)) throw new Error(`connect: wire gauge must be a whole AWG from ${AWG_RANGE.min} to ${AWG_RANGE.max}`)
    if (!positive(wire.lengthM)) throw new Error('connect: wire length must be a finite length > 0 m')
  }
  if (input.behavior === 'belt') {
    if (!belt) throw new Error('connect: a belt needs its tension and friction')
    if (!finite(belt.pretensionN) || belt.pretensionN < 0) throw new Error('connect: belt pretension must be a finite force ≥ 0 N')
    if (!positive(belt.frictionCoeff)) throw new Error('connect: belt friction coefficient must be finite and > 0')
    if (!positive(belt.wrapRad)) throw new Error('connect: belt wrap angle must be finite and > 0 rad')
  }
  return { a, b }
}

/** Join two ports. Checks the ports exist, their kinds suit the behaviour and the hardware is there. */
export function connect(asm: Assembly, input: ConnectInput): Assembly {
  const { a, b } = validateConnection(asm, input)
  const id = input.id ?? nextId(asm, `${a.node}.${a.port}~${b.node}.${b.port}`)
  checkId(id, 'connection')
  if (asm.connections.some((c) => c.id === id)) throw new Error(`connection "${id}" already exists`)
  const conn: Connection = { ...input, id, a, b }
  return { ...asm, connections: [...asm.connections, conn] }
}

export function disconnect(asm: Assembly, connectionId: string): Assembly {
  if (!asm.connections.some((c) => c.id === connectionId)) throw new Error(`no connection "${connectionId}"`)
  return { ...asm, connections: asm.connections.filter((c) => c.id !== connectionId) }
}

/** Offer an inner port to whatever this assembly is mounted in. */
export function exposePort(asm: Assembly, id: string, node: string, port: string): Assembly {
  checkId(id, 'port')
  if (asm.ports.some((p) => p.id === id)) throw new Error(`exposed port "${id}" already exists`)
  if (!resolvePort(asm, { node, port })) throw new Error(`exposePort: no port ${node}.${port}`)
  return { ...asm, ports: [...asm.ports, { id, node, port }] }
}

function nextId(asm: Assembly, base: string) {
  const clean = base.replaceAll(PATH_SEPARATOR, '_')
  if (!asm.connections.some((c) => c.id === clean)) return clean
  for (let i = 2; ; i++) if (!asm.connections.some((c) => c.id === `${clean}#${i}`)) return `${clean}#${i}`
}

/**
 * Pack some nodes into one sub-assembly node. Connections inside the set move with it; connections
 * crossing its boundary are re-pointed at ports the sub-assembly exposes. With no origin given the
 * sub-assembly sits at the identity pose, so every part stays exactly where it was.
 */
export function packSubAssembly(
  asm: Assembly,
  nodeIds: readonly string[],
  subId: string,
  opts: { name?: string; origin?: Pose } = {},
): Assembly {
  checkId(subId, 'node')
  const inside = new Set(nodeIds)
  if (inside.size === 0) throw new Error('packSubAssembly: no nodes given')
  for (const id of inside) if (!asm.nodes.some((n) => n.id === id)) throw new Error(`packSubAssembly: no node "${id}"`)
  if (asm.nodes.some((n) => n.id === subId && !inside.has(n.id))) throw new Error(`packSubAssembly: "${subId}" already exists`)
  const origin = opts.origin ?? identityPose()
  const toLocal = invertPose(origin)
  const innerNodes = asm.nodes.filter((n) => inside.has(n.id)).map((n) => ({ ...n, pose: composePose(toLocal, n.pose) }))
  const exposed: ExposedPort[] = []
  const expose = (ref: PortRef): PortRef => {
    // One exposed port per inner port. Ids are "node.port", which can collide ("a" + "b.pos" and
    // "a.b" + "pos"); a clash with a different inner port gets a numbered id instead.
    const same = exposed.find((e) => e.node === ref.node && e.port === ref.port)
    if (same) return { node: subId, port: same.id }
    const base = `${ref.node}.${ref.port}`
    let id = base
    for (let k = 2; exposed.some((e) => e.id === id); k++) id = `${base}#${k}`
    exposed.push({ id, node: ref.node, port: ref.port })
    return { node: subId, port: id }
  }
  const innerConns: Connection[] = []
  const outerConns: Connection[] = []
  for (const c of asm.connections) {
    const ia = inside.has(c.a.node), ib = inside.has(c.b.node)
    if (ia && ib) innerConns.push(c)
    else if (ia) outerConns.push({ ...c, a: expose(c.a) })
    else if (ib) outerConns.push({ ...c, b: expose(c.b) })
    else outerConns.push(c)
  }
  const outerPorts = asm.ports.map((p) => (inside.has(p.node) ? { id: p.id, ...expose(p) } : p))
  const sub: SubAssemblyNode = {
    kind: 'assembly', id: subId, pose: origin,
    assembly: { name: opts.name ?? subId, nodes: innerNodes, connections: innerConns, ports: exposed },
  }
  const firstIndex = asm.nodes.findIndex((n) => inside.has(n.id))
  const nodes = asm.nodes.filter((n) => !inside.has(n.id))
  nodes.splice(Math.min(firstIndex, nodes.length), 0, sub)
  return { ...asm, nodes, connections: outerConns, ports: outerPorts }
}

/**
 * Dissolve a sub-assembly node back into its parent. Children keep their world poses; ids that would
 * clash with the parent's are prefixed with the sub-assembly's id.
 */
export function unpackSubAssembly(asm: Assembly, subId: string): Assembly {
  const sub = asm.nodes.find((n) => n.id === subId)
  if (!sub || sub.kind !== 'assembly') throw new Error(`unpackSubAssembly: "${subId}" is not a sub-assembly`)
  const taken = new Set(asm.nodes.filter((n) => n.id !== subId).map((n) => n.id))
  const rename = new Map<string, string>()
  for (const n of sub.assembly.nodes) {
    let id = n.id
    if (taken.has(id)) id = `${subId}-${n.id}`
    let k = 2
    while (taken.has(id)) id = `${subId}-${n.id}-${k++}`
    taken.add(id)
    rename.set(n.id, id)
  }
  const children = sub.assembly.nodes.map((n) => ({ ...n, id: rename.get(n.id)!, pose: composePose(sub.pose, n.pose) }))
  const mapRef = (r: PortRef): PortRef => ({ node: rename.get(r.node)!, port: r.port })
  const viaExposed = (r: PortRef): PortRef => {
    if (r.node !== subId) return r
    const e = sub.assembly.ports.find((p) => p.id === r.port)
    if (!e) throw new Error(`unpackSubAssembly: dangling port ${subId}.${r.port}`)
    return mapRef(e)
  }
  const connIds = new Set(asm.connections.map((c) => c.id))
  const innerConns = sub.assembly.connections.map((c) => {
    let id = c.id
    if (connIds.has(id)) id = `${subId}-${c.id}`
    let suffix = 2
    while (connIds.has(id)) id = `${subId}-${c.id}-${suffix++}`
    connIds.add(id)
    return { ...c, id, a: mapRef(c.a), b: mapRef(c.b) }
  })
  const outerConns = asm.connections.map((c) => ({ ...c, a: viaExposed(c.a), b: viaExposed(c.b) }))
  const index = asm.nodes.findIndex((n) => n.id === subId)
  const nodes = [...asm.nodes]
  nodes.splice(index, 1, ...children)
  return {
    ...asm,
    nodes,
    connections: [...outerConns, ...innerConns],
    ports: asm.ports.map((p) => (p.node === subId ? { id: p.id, ...viaExposed(p) } : p)),
  }
}

/** A structurally independent copy (part specs are immutable and shared). */
export function cloneAssembly(asm: Assembly, name = asm.name): Assembly {
  return {
    name,
    nodes: asm.nodes.map((n) =>
      n.kind === 'part'
        ? { ...n, pose: clonePose(n.pose) }
        : { ...n, pose: clonePose(n.pose), assembly: cloneAssembly(n.assembly) },
    ),
    connections: asm.connections.map((c) => ({ ...c, a: { ...c.a }, b: { ...c.b } })),
    ports: asm.ports.map((p) => ({ ...p })),
  }
}

const clonePose = (p: Pose): Pose => ({ position: [...p.position], quaternion: [...p.quaternion] })
