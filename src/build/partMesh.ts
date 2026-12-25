// A placed part's mesh as it stands today: its own shape in its stock's colour, with what has happened
// to it. A yielded member is bent, a failed one is broken through, a braced one has planks lashed
// over the break, a bad joint has its bolts backed out, and an electrical fault leaves a scorch.
// The damage itself is the machines' (src/build/machines.ts); nothing here decides it.

import { leanEnds, sawnTimber } from '../workshop/sawn'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { worldPort, type CompiledAssembly, type FlatPart } from '../engineering'
import { finish, panelUV } from '../places/materials'
import { type Amounts, dress, rustOver, unworn } from '../render/wear'
import { casting, paints, beltGeometry } from './driveMesh'
import { compiledOf, halfExtents, type PlacedBuild, solid, type StructuralDamage } from './state'

type Look = { color: number; finish: number }

/** What a part is made of, as the eye sees it. */
function look(p: FlatPart): Look {
  const s = p.spec
  if (s.type === 'runway-cone') return { color: 0xd8571c, finish: finish.rubber }
  if (s.type === 'windsock') return { color: 0xe0661f, finish: finish.cloth }
  if (s.type === 'solar-panel') return { color: 0x26324a, finish: finish.glass }
  if (s.type === 'corrugated-sheet') return { color: 0xa9aaa6, finish: finish.roof }
  if (s.type === 'battery') return { color: 0x2f3a33, finish: finish.plain }
  if (s.type === 'tire') return { color: 0x1f1f1f, finish: finish.rubber }
  if (s.type === 'wind-rotor') return { color: 0xcdb38a, finish: finish.boards }
  if (s.type === 'cargo-sled') return { color: 0xb59a6e, finish: finish.ply }
  switch (s.material) {
    case 'sitka-spruce':
      return { color: 0xb38d5d, finish: finish.boards }
    case 'birch-ply':
    case 'mineral-wool':
      return { color: 0xd3bd93, finish: finish.ply }
    case 'cast-iron':
      return { color: 0x2d2a27, finish: finish.rust }
    case 'al-6061-t6':
    case 'al-2024-t3':
    case 'al-7075-t6':
      return { color: 0xc4c7c9, finish: finish.tin }
    case 'natural-rubber':
      return { color: 0x262626, finish: finish.rubber }
    case 'cotton-canvas':
      return { color: 0xc9b98f, finish: finish.tarp }
    case 'copper':
      return { color: 0x55585a, finish: finish.plain }
    case 'lead':
      return { color: 0x30382f, finish: finish.plain }
    default:
      return { color: 0x7f8486, finish: finish.tin }
  }
}

/** A part's shape in its own frame (cylinders and spin axes along local X). */
function shapeGeometry(p: FlatPart, segments = 1): T.BufferGeometry {
  const s = p.spec
  const tb = s.mechanical?.kind === 'rotor' ? s.mechanical.turbine : undefined
  if (tb) {
    // Spruce blades radiating in the rotor plane (local Y–Z), with a steel hub.
    const parts: T.BufferGeometry[] = []
    const L = tb.radiusM * 0.88, chord = 0.08 * tb.radiusM
    for (let k = 0; k < tb.blades; k++) {
      const g = new T.BoxGeometry(0.02 * tb.radiusM + 0.01, L, chord)
      g.translate(0, tb.radiusM * 0.12 + L / 2, 0)
      g.rotateX((k * 2 * Math.PI) / tb.blades)
      parts.push(g)
    }
    const hub = new T.CylinderGeometry(0.12 * tb.radiusM, 0.12 * tb.radiusM, 0.06, 16).rotateZ(-Math.PI / 2)
    parts.push(hub)
    const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()))!
    for (const g of parts) g.dispose()
    return merged
  }
  if (s.type === 'windsock') {
    const h = halfExtents(s.shape)
    // Throat at −X on the spindle, tapering downwind along +X.
    return new T.CylinderGeometry(h[1] * 0.55, h[1], 2 * h[0], 18, 1, true).rotateZ(Math.PI / 2)
  }
  if (s.type === 'runway-cone') {
    const h = halfExtents(s.shape)
    return new T.ConeGeometry(h[0], 2 * h[1], 16)
  }
  if (s.shape.kind === 'cylinder') {
    const r = Math.max(s.shape.radius, 0.004)
    return new T.CylinderGeometry(r, r, Math.max(s.shape.length, 0.004), r > 0.2 ? 28 : 14, segments).rotateZ(-Math.PI / 2)
  }
  const size = s.shape.size.map((x) => Math.max(x, 0.004)), long = longest(size)
  const along = (axis: number) => (axis === long ? segments : 1)
  return new T.BoxGeometry(size[0], size[1], size[2], along(0), along(1), along(2))
}

const longest = (size: readonly number[]) => size.indexOf(Math.max(...size))

/** What has happened to a build's parts, as the machines keep it. */
export type Marks = {
  /** By part path or connection id. */
  readonly structural: ReadonlyMap<string, StructuralDamage['status']>
  /** Parts burnt open or welded shut. */
  readonly scorched: ReadonlySet<string>
  /** Stoves that have burned: lit, or short of the wood they came with. */
  readonly fired: ReadonlySet<string>
}
const unmarked: Marks = { structural: new Map(), scorched: new Set(), fired: new Set() }
/** The marks a build was saved with. */
export const savedMarks = (b: PlacedBuild): Marks => ({
  structural: new Map(Object.entries(b.structural ?? {}).map(([where, d]) => [where, d.status])),
  scorched: new Set(Object.entries(b.electrical ?? {}).flatMap(([path, e]) => (e.open || e.welded ? [path] : []))),
  fired: new Set(compiledOf(b).parts.flatMap(({ path, spec }) => (b.stoves[path] && spec.combustion && (b.stoves[path].lit || b.stoves[path].fuelKg < spec.combustion.fuelKg - 1e-3) ? [path] : []))),
})

// How worn a part is comes only from what the game keeps about it: its damage, its braces, whether
// it stands under a roof, and whether it has been fired. Nothing records a build's age, so a new
// part under cover has its clean finish. The amounts themselves are ours.
const HURT = {
  yielded: { wear: 0.45, rust: rustOver(0.1) },
  failed: { wear: 0.7, rust: rustOver(0.25) },
  braced: { wear: 0.45, rust: rustOver(0.1) },
} as const
/** Grime in the joints of what stands in the open. */
const EXPOSED = 0.45
/** Handled with a wood glove, and sooty in every corner. */
const FIRED = { wear: 0.35, grime: 0.6 }

function amountsOf(p: FlatPart, marks: Marks, outside: boolean): Amounts {
  const m = p.spec.material, status = marks.structural.get(p.path), fired = marks.fired.has(p.path)
  const steel = m === 'cast-iron' || (m.startsWith('steel') && m !== 'steel-304')
  const hurt = status ? HURT[status] : undefined
  return {
    wear: Math.max(hurt?.wear ?? 0, fired ? FIRED.wear : 0),
    grime: Math.max(outside ? EXPOSED : 0, fired ? FIRED.grime : 0),
    dust: 0,
    rust: steel ? hurt?.rust ?? 0 : 0,
    metal: steel || /^(steel|al-|copper|lead|bronze)/.test(m),
  }
}
/** A shop machine out in the field: whole, painted steel, standing in the weather. */
export const fieldTool: Amounts = { ...unworn, grime: EXPOSED, metal: true }

/** Whether a part has nothing broad over it. */
function outsideTest(parts: readonly FlatPart[]) {
  const roofs = parts.flatMap((p) => {
    const box = new T.Box3(), h = halfExtents(p.spec.shape), m = matrixOf(p.pose)
    for (let k = 0; k < 8; k++) box.expandByPoint(new T.Vector3(k & 1 ? h[0] : -h[0], k & 2 ? h[1] : -h[1], k & 4 ? h[2] : -h[2]).applyMatrix4(m))
    return (box.max.x - box.min.x) * (box.max.z - box.min.z) > 1 ? [{ p, box }] : []
  })
  return ({ path, pose: { position: [x, y, z] } }: FlatPart) =>
    !roofs.some(({ p, box }) => p.path !== path && box.min.y > y && x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z)
}

/** How far a damaged member stands out of true at its middle, as a share of its length, and at most, m. */
const BOW = { yielded: 0.03, failed: 0.07, braced: 0.012 } as const, MOST_BOW = 0.09
/** Half the gap where a member has broken through, m. */
const GAP = 0.008

/** The part's axes: along it, the way it bows, and across. The bow is downhill, or a sheet's own thin way. */
function axesOf(p: FlatPart) {
  const h = halfExtents(p.spec.shape), long = longest(h)
  const [u, v] = [0, 1, 2].filter((i) => i !== long)
  const thin = h[u] <= h[v] ? u : v, wide = thin === u ? v : u
  const down = new T.Vector3(0, -1, 0).applyQuaternion(new T.Quaternion(...p.pose.quaternion).invert())
  const falls = Math.abs(down.getComponent(wide)) > Math.abs(down.getComponent(thin)) && h[wide] < 6 * h[thin]
  const bow = falls ? wide : thin
  return { h, long, thin, wide, bow, sign: down.getComponent(bow) < -1e-6 ? -1 : 1 }
}

/**
 * Bend a member in its own frame, or one half of a broken one (`side` −1 or 1) down to the break in
 * the middle. The ends stay where they are fastened. Returns how far the middle moved.
 */
function deform(g: T.BufferGeometry, p: FlatPart, status: StructuralDamage['status'], side = 0) {
  const { h, long, bow, sign } = axesOf(p)
  const reach = sign * Math.min(MOST_BOW, BOW[status] * 2 * h[long]), at = g.getAttribute('position')
  for (let i = 0; i < at.count; i++) {
    const x = at.getComponent(i, long), s = Math.min(1, Math.abs(x) / h[long])
    at.setComponent(i, bow, at.getComponent(i, bow) + reach * (side ? 1 - s : 1 - s * s))
    if (side) at.setComponent(i, long, side * (GAP + Math.abs(x) * (1 - GAP / h[long])))
  }
  // Flat faces turn with the bend; a tube's smooth ones turn too little to see.
  if (p.spec.shape.kind === 'box') g.computeVertexNormals()
  return reach
}
/** Half of a part's shape, closed at the middle. */
function halfGeometry(p: FlatPart, side: number) {
  const { h, long } = axesOf(p), scale = new T.Vector3(1, 1, 1).setComponent(long, 0.5)
  const g = shapeGeometry(p, 4).scale(scale.x, scale.y, scale.z)
  const move = new T.Vector3().setComponent(long, (side * h[long]) / 2)
  return g.translate(move.x, move.y, move.z)
}

const RAW: Look = { color: 0xc9a470, finish: finish.boards }, TORN: Look = { color: 0x9a7546, finish: finish.endGrain }
const CORD: Look = { color: 0x2b2a26, finish: finish.rubber }, BOLT: Look = { color: 0x8d8f8c, finish: finish.tin }
/** A bolt that has worked in its hole. */
const pulled: Amounts = { ...unworn, wear: 0.45, rust: rustOver(0.35), metal: true }

/** A box in a part's own frame, sized along its long, bowing and crossing axes. */
function piece(axes: ReturnType<typeof axesOf>, lk: Look, c: Amounts, at: readonly [number, number, number], size: readonly [number, number, number]) {
  const { long, thin, wide } = axes
  const s = [0, 0, 0], o = [0, 0, 0]
  ;[long, thin, wide].forEach((axis, k) => ((s[axis] = size[k]), (o[axis] = at[k])))
  return dress(tint(new T.BoxGeometry(s[0], s[1], s[2]), lk).translate(o[0], o[1], o[2]), c)
}

/** Two planks of raw stock either side of a break, lashed on: the splint a temporary brace is. */
function splint(p: FlatPart) {
  const axes = axesOf(p), { h, long, thin, wide } = axes
  const L = Math.min(1.2, 1.2 * h[long]), t = 0.022, w = Math.min(0.14, Math.max(0.03, 2 * h[wide]))
  const out: T.BufferGeometry[] = []
  for (const side of [-1, 1]) out.push(piece(axes, RAW, unworn, [0, side * (h[thin] + t / 2), 0], [L, t, w]))
  for (const at of [-0.44, -0.16, 0.16, 0.44])
    out.push(piece(axes, CORD, unworn, [at * L, 0, 0], [0.024, 2 * (h[thin] + t) + 0.008, w + 0.008]))
  return out
}

/** The torn fibres a broken member's halves pull out of each other, filling the gap between them. */
function splinters(p: FlatPart, reach: number, amounts: Amounts) {
  const axes = axesOf(p), { h, thin, wide, bow } = axes
  const wood = !amounts.metal, out: T.BufferGeometry[] = []
  for (let i = 0; i < 5; i++) {
    const across = (i / 4 - 0.5) * 1.5 * h[wide], length = 2 * GAP + 0.05 * (0.4 + ((i * 0.618) % 1))
    const at: [number, number, number] = [0.012 * ((i % 3) - 1), 0, across]
    at[bow === thin ? 1 : 2] += reach
    out.push(piece(axes, wood ? TORN : BOLT, amounts, at, [length, h[thin] * (0.9 + 0.12 * (i % 3)), 0.27 * h[wide]]))
  }
  return out
}

/** A bad joint: its bolts backed out by how bad it is, or cord wound round the lighter member over it. */
function jointGeometry(c: CompiledAssembly, id: string, status: StructuralDamage['status']): T.BufferGeometry[] {
  const link = c.connections.find((k) => k.id === id)
  if (!link) return []
  const ends = [link.a, link.b].map((e) => ({ part: c.byPath.get(e.part)!, port: worldPort(c.byPath.get(e.part)!, e.port) }))
  const { position, normal, tangent } = ends[0].port
  const out: T.BufferGeometry[] = []
  const girth = (p: FlatPart) => { const { h, thin, wide } = axesOf(p); return h[thin] * h[wide] }
  const thick = (p: FlatPart) => Math.min(...halfExtents(p.spec.shape))
  const lighter = girth(ends[0].part) < girth(ends[1].part) ? ends[0].part : ends[1].part
  const n = new T.Vector3(...normal), side = new T.Vector3(...tangent), at = new T.Vector3(...position)
  const slack = status === 'yielded' ? 0.02 : 0.045, lean = status === 'yielded' ? 0.12 : 0.4
  const through = 2 * (thick(ends[0].part) + thick(ends[1].part))
  for (const k of [-1, 1]) {
    const axis = n.clone().addScaledVector(side, status === 'braced' ? 0 : k * lean).normalize()
    const shank = new T.CylinderGeometry(0.006, 0.006, through + 0.05, 8), head = new T.CylinderGeometry(0.011, 0.011, 0.008, 6)
    head.translate(0, (through + 0.05) / 2, 0)
    for (const g of [shank, head]) {
      const bolt = tint(g, BOLT)
      bolt.applyQuaternion(new T.Quaternion().setFromUnitVectors(T.Object3D.DEFAULT_UP, axis))
      const where = at.clone().addScaledVector(side, k * 0.03).addScaledVector(axis, status === 'braced' ? 0 : slack)
      out.push(dress(bolt.translate(where.x, where.y, where.z), pulled))
    }
  }
  if (status === 'braced') {
    const axes = axesOf(lighter), { h, long, thin, wide } = axes
    const local = at.clone().sub(new T.Vector3(...lighter.pose.position)).applyQuaternion(new T.Quaternion(...lighter.pose.quaternion).invert())
    const span = Math.max(0, h[long] - 0.07), x = T.MathUtils.clamp(local.getComponent(long), -span, span)
    // A wide sheet is lashed through by its edge, not all the way round.
    const w = Math.min(h[wide], 0.09), off = T.MathUtils.clamp(local.getComponent(wide), w - h[wide], h[wide] - w)
    for (const k of [-0.04, 0, 0.04])
      out.push(posePart(piece(axes, CORD, unworn, [x + k, 0, off], [0.026, 2 * h[thin] + 0.012, 2 * w + 0.012]), lighter))
  }
  return out
}

/**
 * Whether a point of a part lies on or in one it is fastened to, so an edge there is a joint and
 * not a corner. Parts that only happen to stand close leave each other alone.
 */
function jointTest(c: CompiledAssembly) {
  const others = new Map<string, Set<string>>()
  for (const { a, b } of c.connections)
    for (const [p, q] of [[a.part, b.part], [b.part, a.part]]) others.set(p, (others.get(p) ?? new Set()).add(q))
  const local = new T.Vector3()
  return (self: FlatPart) => {
    const joined = [...(others.get(self.path) ?? [])].flatMap((path) => {
      const p = c.byPath.get(path)!
      return p !== self && solid(p) ? [{ inverse: matrixOf(p.pose).invert(), h: halfExtents(p.spec.shape) }] : []
    })
    return (v: T.Vector3) =>
      joined.some(({ inverse, h }) => {
        local.copy(v).applyMatrix4(inverse)
        return Math.abs(local.x) < h[0] + 0.004 && Math.abs(local.y) < h[1] + 0.004 && Math.abs(local.z) < h[2] + 0.004
      })
  }
}

/** A part's geometry posed in its assembly (or about `origin`), with its atlas panel, stock colour and wear baked in. */
export function partGeometry(p: FlatPart, origin?: FlatPart['pose'], marks = unmarked, outside = false, joined?: (v: T.Vector3) => boolean): T.BufferGeometry {
  const status = marks.structural.get(p.path), amounts = amountsOf(p, marks, outside)
  const details = casting(p.spec)
  let pieces: T.BufferGeometry[], extra: T.BufferGeometry[] = []
  if (details) {
    // A casting is iron or alloy under its paint, whatever its insert.
    pieces = details.map(({ g, shade }) => tint(g, { finish: finish.paint, color: paints[shade] }))
  } else {
    // Only a member the load check knows bends; it needs somewhere along it to bend at.
    if (status === 'failed') {
      pieces = [-1, 1].map((side) => tint(halfGeometry(p, side), look(p)))
      const [reach] = pieces.map((g, i) => deform(g, p, status, i ? 1 : -1))
      extra = splinters(p, reach, amounts)
    } else {
      pieces = [tint(sawnTimber(p.spec) ?? leanEnds(p.spec, shapeGeometry(p, status ? 8 : 1)), look(p))]
      if (status) deform(pieces[0], p, status)
      if (status === 'braced') extra = splint(p)
    }
  }
  for (const g of pieces) {
    if (marks.scorched.has(p.path)) scorch(g)
    // Its joints are found where the part stands, before it is turned about its own origin.
    dress(posePart(g, p), amounts, joined)
  }
  for (const g of extra) posePart(g, p)
  const all = [...pieces, ...extra]
  const out = all.length === 1 ? all[0] : mergeGeometries(all)!
  if (all.length > 1) for (const g of all) g.dispose()
  if (origin) out.applyMatrix4(matrixOf(origin).invert())
  return out
}
/** Soot over everything but the last of the paint. */
function scorch(g: T.BufferGeometry) {
  const c = g.getAttribute('color')
  for (let i = 0; i < c.count; i++) c.setXYZ(i, 0.018 + 0.12 * c.getX(i), 0.016 + 0.1 * c.getY(i), 0.015 + 0.09 * c.getZ(i))
}
function tint(g0: T.BufferGeometry, lk: Look) {
  const g = g0.index ? g0.toNonIndexed() : g0
  if (g !== g0) g0.dispose()
  panelUV(lk.finish, g.getAttribute('uv') as T.BufferAttribute)
  const c = new T.Color(lk.color)
  const n = g.getAttribute('position').count
  const col = new Float32Array(n * 3)
  const nrm = g.getAttribute('normal') as T.BufferAttribute
  for (let i = 0; i < n; i++) {
    // A little ambient occlusion on downward faces keeps the stock from looking flat.
    const shade = 0.82 + 0.18 * (0.5 + 0.5 * nrm.getY(i))
    col[3 * i] = c.r * shade
    col[3 * i + 1] = c.g * shade
    col[3 * i + 2] = c.b * shade
  }
  g.setAttribute('color', new T.BufferAttribute(col, 3))
  return g
}
const matrixOf = (p: FlatPart['pose']) =>
  new T.Matrix4().compose(new T.Vector3(...p.position), new T.Quaternion(...p.quaternion), new T.Vector3(1, 1, 1))
const posePart = (g: T.BufferGeometry, p: FlatPart) => g.applyMatrix4(matrixOf(p.pose))

/** Parts of an assembly in one geometry, with its belts and hoses if `drive`, and its damaged joints if `bolts`. */
export function merged(parts: readonly FlatPart[], assembly: CompiledAssembly, drive = false, marks = unmarked, bolts = false): T.BufferGeometry | null {
  const joints = jointTest(assembly), outside = outsideTest(assembly.parts.filter(solid))
  const gs = parts.map((p) => partGeometry(p, undefined, marks, outside(p), joints(p)))
  if (bolts) for (const [where, status] of marks.structural) if (!assembly.byPath.has(where)) gs.push(...jointGeometry(assembly, where, status))
  if (drive)
    for (const link of assembly.connections) {
      if (link.behavior !== 'belt' && link.behavior !== 'hose') continue
      const a = worldPort(assembly.byPath.get(link.a.part)!, link.a.port)
      const b = worldPort(assembly.byPath.get(link.b.part)!, link.b.port)
      const start = new T.Vector3(...a.position),
        end = new T.Vector3(...b.position)
      const path =
        link.behavior === 'belt'
          ? beltGeometry(start, end, new T.Vector3(...a.normal), a.port.pitchRadiusM!, b.port.pitchRadiusM!)
          : new T.TubeGeometry(
              new T.CatmullRomCurve3([
                start,
                start
                  .clone()
                  .lerp(end, 0.5)
                  .add(new T.Vector3(0, -0.04, 0.1)),
                end,
              ]),
              24,
              0.007,
              6,
            )
      if (path) gs.push(dress(tint(path, { finish: finish.rubber, color: 0x262729 }), unworn))
    }
  if (!gs.length) return null
  const out = mergeGeometries(gs)
  for (const g of gs) g.dispose()
  out?.computeBoundingSphere()
  return out
}

