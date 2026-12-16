// The Vehicle Workshop's drawing file (/workshop.html, src/workshop/main.ts), read and written as
// plain text: the drawing on the bench, the named drawings and the test course. The field builds
// any named drawing that compiles cleanly, and saves a build back into the file under a new name.
// Headless and pure: the caller reads and writes browser storage.

import { type Assembly, type AssemblyDocument, compileAssembly, deserializeAssembly, toDocument } from '../engineering'
import { bounds, solid } from './state'

export const WORKSHOP_KEY = 'gg-workshop-v1'
export const MAX_WORKSHOP_PARTS = 300
export const MAX_WORKSHOP_CONNECTIONS = 750

/** The workshop's file as saved. Named drawings are [name, document] pairs in the order made. */
export type WorkshopFile = { draft?: AssemblyDocument; slots: [string, AssemblyDocument][]; course?: string }

/** A named Workshop drawing the field can build. `version` changes when the drawing does. */
export type WorkshopBlueprint = { readonly id: string; readonly name: string; readonly version: string; readonly make: () => Assembly }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The file's object, `{ slots: [] }` when there is none yet, or undefined when it cannot be read. */
function parse(raw: string | null): (Record<string, unknown> & { slots: unknown[] }) | undefined {
  if (raw === null) return { slots: [] }
  try {
    const v = JSON.parse(raw) as unknown
    if (!isObj(v)) return
    if (v.slots === undefined) return { ...v, slots: [] }
    return Array.isArray(v.slots) ? { ...v, slots: v.slots } : undefined
  } catch {
    return
  }
}

/** FNV-1a of a document's text, so a changed drawing is not mistaken for the old one. */
function version(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/** A drawing moved so its lowest solid part rests on the ground plane (the bench centres them). */
function grounded(asm: Assembly): Assembly | undefined {
  const c = compileAssembly(asm)
  if (!c.parts.some(solid) || c.issues.some((i) => i.severity === 'error')) return
  const lift = -bounds(c).min[1]
  if (!Number.isFinite(lift)) return
  if (lift === 0) return asm
  return { ...asm, nodes: asm.nodes.map((n) => ({ ...n, pose: { ...n.pose, position: [n.pose.position[0], n.pose.position[1] + lift, n.pose.position[2]] } })) }
}

/**
 * The named drawings in the file that the field can build, in the file's order. Anything malformed,
 * empty or with a drawing error is left out; a file that cannot be read gives none.
 */
export function workshopBlueprints(raw: string | null): WorkshopBlueprint[] {
  const named = new Map<string, unknown>()
  for (const slot of parse(raw)?.slots ?? []) {
    if (Array.isArray(slot) && typeof slot[0] === 'string' && slot[0].trim()) named.set(slot[0], slot[1])
  }
  const out: WorkshopBlueprint[] = []
  for (const [name, doc] of named) {
    let asm: Assembly | undefined
    try {
      asm = grounded(deserializeAssembly(doc))
    } catch {
      continue
    }
    if (!asm) continue
    const text = JSON.stringify(toDocument(asm))
    out.push({ id: 'workshop:' + name, name, version: version(text), make: () => deserializeAssembly(text) })
  }
  return out
}

/**
 * The file with one more named drawing, under `name` or the first free "name 2", "name 3"…
 * Everything else in the file is kept as it was. An unreadable file is left alone.
 */
export function addWorkshopDrawing(raw: string | null, name: string, asm: Assembly): { ok: true; text: string; name: string } | { ok: false; reason: string } {
  const file = parse(raw)
  if (!file) return { ok: false, reason: 'the Workshop file is unreadable' }
  const compiled = compileAssembly(asm)
  if (compiled.parts.length > MAX_WORKSHOP_PARTS || compiled.connections.length > MAX_WORKSHOP_CONNECTIONS)
    return { ok: false, reason: `Workshop capacity is ${MAX_WORKSHOP_PARTS} parts and ${MAX_WORKSHOP_CONNECTIONS} connections` }
  const base = name.trim() || asm.name
  const taken = new Set(file.slots.map((s) => (Array.isArray(s) ? s[0] : undefined)))
  let free = base
  for (let n = 2; taken.has(free); n++) free = `${base} ${n}`
  const slots = [...file.slots, [free, toDocument({ ...asm, name: free })]]
  return { ok: true, text: JSON.stringify({ ...file, slots }), name: free }
}
