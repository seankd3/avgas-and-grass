import * as E from '../engineering'
import { MAX_WORKSHOP_PARTS } from '../build/workshop'
import { unique } from './design'

type Axis = 0 | 1 | 2
type Pattern =
  | { axis: Axis; mode: 'row'; copies: number; step: number }
  | { axis: Axis; mode: 'mirror'; plane: number }

function size(nodes: readonly E.ComponentNode[]): number {
  return nodes.reduce((n, node) => n + (node.kind === 'part' ? 1 : Math.max(1, size(node.assembly.nodes))), 0)
}

// A reflected placement still uses the real part, never a negative-scale mesh.
// A left-handed part stays left-handed. Reject copies with impossible internal joints.
export function pattern(a: E.Assembly, ids: readonly string[], p: Pattern) {
  const nodes = a.nodes.filter((n) => ids.includes(n.id))
  const count = p.mode === 'row' ? p.copies : 1
  if (!nodes.length || !Number.isInteger(count) || count < 1 || count * size(nodes) + size(a.nodes) > MAX_WORKSHOP_PARTS)
    throw Error(`Choose a whole number of copies within the ${MAX_WORKSHOP_PARTS} part limit`)
  if (p.mode === 'row' ? !Number.isFinite(p.step) || p.step === 0 : !Number.isFinite(p.plane))
    throw Error('Check the distance in millimetres')
  let next = a
  const selection: string[] = []
  const newLinks = new Set<string>()
  for (let i = 1; i <= count; i++) {
    const map = new Map<string, string>()
    for (const node of nodes) {
      const position: E.Vec3 = [...node.pose.position],
        quaternion: E.Quat = [...node.pose.quaternion]
      if (p.mode === 'row') position[p.axis] += i * p.step
      else {
        position[p.axis] = 2 * p.plane - position[p.axis]
        if (Math.abs(position[p.axis] - node.pose.position[p.axis]) < 1e-7)
          throw Error('Leave parts on the mirror plane out of the selection')
        for (let k = 0; k < 3; k++) if (k !== p.axis) quaternion[k] *= -1
      }
      const id = unique(next, node.kind === 'part' ? node.part.type : 'module')
      map.set(node.id, id)
      selection.push(id)
      next = E.addNode(next, { ...node, id, pose: { position, quaternion } })
    }
    for (const link of a.connections) {
      const left = map.get(link.a.node),
        right = map.get(link.b.node)
      if (!left || !right) continue
      next = E.connect(next, {
        ...link,
        id: undefined,
        a: { ...link.a, node: left },
        b: { ...link.b, node: right },
      })
      newLinks.add(next.connections.at(-1)!.id)
    }
  }
  if (p.mode === 'mirror' && newLinks.size) {
    const issue = E.compileAssembly(next).issues.find(
      (i) => i.severity === 'error' && i.connection && newLinks.has(i.connection),
    )
    if (issue) throw Error('Mirrored joint will not fit. ' + issue.message)
  }
  return { next, selection }
}

// Reuse the chosen bolt only on empty, aligned pairs between these same two
// parts. Check real seat spacing and hardware limits through the normal solver.
export function fillHoles(a: E.Assembly, link: E.Connection) {
  if (!link.fastener || link.behavior !== 'fastened') throw Error('Choose a bolted joint')
  const key = (r: E.PortRef) => JSON.stringify([r.node, r.port])
  const used = new Set(a.connections.flatMap((c) => [c.a, c.b]).map(key))
  const holes = (id: string) => {
    const node = a.nodes.find((n) => n.id === id)!
    return E.nodePorts(node)
      .filter((p) => p.kind === 'bolt-hole' && !used.has(key({ node: id, port: p.id })))
      .map((port) => ({ port, ...E.portFrame(node.pose, port) }))
  }
  const right = holes(link.b.node)
  let next = a
  for (const l of holes(link.a.node)) {
    const index = right.findIndex((r) => {
      const depth = (p: E.Port) => p.seatM ?? (p.gripMm ?? p.thicknessMm ?? 0) / 2000
      const gap = Math.abs(E.dot(E.sub(l.position, r.position), l.normal)) - depth(l.port) - depth(r.port)
      if (Math.abs(gap) > 0.00025) return false
      return !E.checkConnection({ id: link.id, behavior: 'fastened', source: link }, l, r).some(
        (i) => i.severity === 'error',
      )
    })
    if (index < 0) continue
    const [r] = right.splice(index, 1)
    next = E.connect(next, {
      a: { node: link.a.node, port: l.port.id },
      b: { node: link.b.node, port: r.port.id },
      behavior: 'fastened',
      fastener: { bolt: link.fastener.bolt, count: 1 },
    })
  }
  return next
}
