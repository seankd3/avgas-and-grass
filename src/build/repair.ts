// Replacing one part of a placed build: a new part from a Workshop drawing bolts in where the old
// one stood, on the same pose and the same joints. The drawing is either a single part, or a whole
// build with a part at the same path (the rack drawn again with a thicker rail). It fits only when
// it is the same kind of part, the same size, and every port the joints use sits where the old
// one's did; the build must then still compile clean. Headless and pure.

import {
  addNode, type Assembly, compileAssembly, type CompiledAssembly, deserializeAssembly, emptyAssembly, type PartSpec, partNode, type Port, toDocument,
} from '../engineering'
import { levelOf, replaceLevel } from './attach'
import { type Blueprint, assemblyOf, bounds, compiledOf, type FieldState, type PlacedBuild, rebuild, remember, solid, touches } from './state'

const MM = 0.001

export type Fit =
  | { readonly ok: true; readonly part: PartSpec; readonly assembly: Assembly; readonly alone: Assembly }
  | { readonly ok: false; readonly reason: string }

const errors = (c: CompiledAssembly) => c.issues.filter((i) => i.severity === 'error')

/** The one part a drawing offers for `path`: its only solid part, or its part at the same path. */
function candidate(drawing: Assembly, path: string): PartSpec | string {
  let c: CompiledAssembly
  try {
    c = compileAssembly(drawing)
  } catch (e) {
    return 'the drawing does not compile: ' + (e as Error).message
  }
  const bad = errors(c)
  if (bad.length) return 'the drawing does not compile: ' + bad[0].message
  const parts = c.parts.filter(solid)
  if (parts.length === 1) return parts[0].spec
  return c.byPath.get(path)?.spec ?? `draw it as a single part, or keep the name “${path}”`
}

const close = (a: number | undefined, b: number | undefined, tol: number) => (a === undefined) === (b === undefined) && (a === undefined || Math.abs(a - b!) <= tol)

/** Why a port of the new part would not take the old one's joint, if it would not. */
function misfit(old: Port, now: Port | undefined): string | undefined {
  if (!now || now.kind !== old.kind) return `it has no ${old.kind} “${old.id}”`
  if (Math.hypot(...old.position.map((v, i) => v - now.position[i])) > MM + 1e-9) return `its ${old.id} is not where the old one's was`
  if (old.normal.reduce((s, v, i) => s + v * now.normal[i], 0) < 0.999) return `its ${old.id} faces another way`
  for (const k of ['boltDiameterMm', 'boreMm', 'diameterMm'] as const)
    if (!close(old[k], now[k], 0.01)) return `its ${old.id} is sized for another fit`
}

/**
 * Whether a drawing's part can take the place of the part at `path`, and the build with it fitted.
 * `alone` is the new part by itself, sitting on the ground: what is made or carried.
 */
export function fitPart(b: PlacedBuild, path: string, drawing: Assembly): Fit {
  const was = compiledOf(b).byPath.get(path)
  if (!was) return { ok: false, reason: 'nothing to replace there' }
  const part = candidate(drawing, path)
  if (typeof part === 'string') return { ok: false, reason: part }
  if (part.type !== was.spec.type) return { ok: false, reason: `a ${part.type} cannot stand in for a ${was.spec.type}` }
  const [s, t] = [was.spec.shape, part.shape]
  const size = (x: typeof s) => (x.kind === 'box' ? x.size : [x.length, x.radius * 2, x.radius * 2])
  if (s.kind !== t.kind || size(s).some((v, i) => Math.abs(v - size(t)[i]) > 2 * MM + 1e-9))
    return { ok: false, reason: `it is not the size of the ${was.spec.name}` }
  const c = compiledOf(b)
  for (const j of c.connections)
    for (const end of [j.a, j.b]) {
      if (end.part !== path) continue
      const why = misfit(was.spec.ports.find((p) => p.id === end.port)!, part.ports.find((p) => p.id === end.port))
      if (why) return { ok: false, reason: why }
    }
  const lv = levelOf(assemblyOf(b), path)
  if (!lv) return { ok: false, reason: 'nothing to replace there' }
  for (const ep of lv.level.asm.ports) {
    if (ep.node !== lv.node) continue
    const oldPort = was.spec.ports.find((p) => p.id === ep.port)
    if (!oldPort) continue
    const why = misfit(oldPort, part.ports.find((p) => p.id === ep.port))
    if (why) return { ok: false, reason: why }
  }
  const inner = { ...lv.level.asm, nodes: lv.level.asm.nodes.map((n) => (n.id === lv.node && n.kind === 'part' ? { ...n, part } : n)) }
  const assembly = replaceLevel(assemblyOf(b), lv.level.path, inner)
  let after: CompiledAssembly
  try {
    // Verify the serialized document also round-trips cleanly so reload can never drop the build.
    deserializeAssembly(toDocument(assembly))
    after = compileAssembly(assembly)
  } catch (e) {
    return { ok: false, reason: (e as Error).message }
  }
  const bad = errors(after)
  if (bad.length) return { ok: false, reason: bad[0].message }
  return { ok: true, part, assembly, alone: alone(lv.node, part) }
}

/** One part on its own, resting on the ground. */
function alone(id: string, part: PartSpec): Assembly {
  const at = addNode(emptyAssembly(part.name), partNode(id, part, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }))
  const lift = -bounds(compileAssembly(at)).min[1]
  return addNode(emptyAssembly(part.name), partNode(id, part, { position: [0, Number.isFinite(lift) ? lift : 0, 0], quaternion: [0, 0, 0, 1] }))
}

/** A fitted part as something to order prefabricated from Spruce Creek. */
export const partOrder = (fit: Extract<Fit, { ok: true }>): Blueprint => ({ id: 'part:' + fit.part.name, name: fit.part.name, make: () => fit.alone })

/**
 * The field with the new part fitted. Only that part's own record goes: its damage, the damage on
 * the joints it was bolted into (fresh hardware), and its charge and electrical faults. Every other
 * part keeps what it remembers.
 */
export function replacePart(field: FieldState, id: string, path: string, assembly: Assembly): FieldState {
  const b = field.builds.find((x) => x.id === id)
  if (!b) throw new Error(`replacePart: no build "${id}"`)
  const c = compiledOf(b)
  const structural = Object.fromEntries(Object.entries(b.structural ?? {}).filter(([where]) => !touches(c, where, path)))
  const electrical = Object.fromEntries(Object.entries(b.electrical ?? {}).filter(([where]) => where !== path))
  return remember(rebuild(field, id, assembly), id, { structural, electrical })
}
