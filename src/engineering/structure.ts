// Static load cases. Each supported part is a rigid body; each structural joint is a stiff spring at
// its port. Solving K·x = F spreads the load over redundant paths by joint stiffness (a rigid-body
// spring model), then every joint is checked with its real hardware (bolt preload, friction, shank
// shear, thread tension, hole bearing) and every beam with its real section and material. Failures
// come only from these numbers, and each names its cause.
//
// Bolted-joint method: Shigley's Mechanical Engineering Design (10th ed.) ch. 8: preload F_i = T/(K·d),
// joint constant C ≈ 0.25, separation at F_i/(1 − C). Slip resistance μ·F_i per faying surface,
// μ = 0.30 (AISC 360 Class A, clean mill scale) for metal, 0.40 for wood. Bolt shear at 0.6·S_ut.
// Hole bearing at 1.5·S_ut for metals (MMPDS e/D = 1.5), compression parallel to grain for wood.
// What a part's own cuts take from it (net section, stress at a hole's edge, splitting) is in cuts.ts.
//
// The loads here come and go: gusts, snow, vibration. A hole in ductile metal is therefore checked as a
// load repeated from nothing to full, by modified Goodman at a thousand cycles (Shigley ch. 6):
// Kt·(σ/2)/(f·S_ut) + (σ/2)/S_ut = 1, with f = 0.9 and full notch sensitivity (Kf = Kt). A thousand
// cycles is a service life chosen for the game, an estimate.

import { type CompiledAssembly, type FlatPart, worldPort } from './compile'
import { materialBehind, notchSplit, splitAcross, splitOutEnd, tearOut, type WeakSection } from './cuts'
import { STANDARD_GRAVITY } from './catalog'
import { materialAtTemp } from './materials'
import {
  add, cross, dot, length, mat3FromQuat, mat3Transpose, mat3Vec, normalize, rotate, scale, sub, transformPoint, type Vec3,
} from './math'

export type LoadCase = {
  readonly gravity?: number
  readonly snowLoadPa?: number
  readonly windSpeedMs?: number
  /** Direction the wind blows toward (default +X). */
  readonly windDirection?: Vec3
  readonly airDensity?: number
  readonly tempC?: number
  /** Forces at points on parts: `at` is in the part's frame (default its centre of mass). */
  readonly pointLoads?: readonly { readonly part: string; readonly forceN: Vec3; readonly at?: Vec3 }[]
}

export type Status = 'ok' | 'slipping' | 'yielded' | 'failed'

export type JointReport = {
  readonly connection: string
  readonly behavior: string
  /** Force and moment the `a` side exerts on the `b` side at the joint, world frame. */
  readonly forceN: Vec3
  readonly momentNm: Vec3
  readonly tensionN: number
  readonly shearN: number
  readonly bolt?: { readonly tensionN: number; readonly shearN: number; readonly slipCapacityN: number; readonly preloadN: number }
  readonly safetyFactor: number
  readonly status: Status
  readonly cause?: string
}

export type MemberReport = {
  readonly part: string
  readonly maxStressMPa: number
  readonly allowableMPa: number
  readonly safetyFactor: number
  /** Along the member's local X axis, m. */
  readonly atM: number
  /** The hole or notch that governs, if one does. */
  readonly at?: string
  readonly status: Status
  readonly cause?: string
}

export type Failure = { readonly where: string; readonly status: Status; readonly cause: string }

export type LoadReport = {
  readonly ok: boolean
  readonly joints: readonly JointReport[]
  readonly members: readonly MemberReport[]
  readonly failures: readonly Failure[]
  readonly unsupported: readonly string[]
  readonly mechanisms: readonly string[]
  readonly minSafetyFactor: number
}

const STRUCTURAL = new Set(['fixed', 'fastened', 'hinge', 'slider'])
const JOINT_C = 0.25
/** Share of the ultimate strength a metal keeps after a thousand load cycles (Shigley fig. 6–18, at its high end). */
const THOUSAND_CYCLES = 0.9

type Joint = {
  id: string
  i: number // index into bodies (−1 if anchored)
  j: number
  a: FlatPart
  b: FlatPart
  point: Vec3
  /** n points from the a side toward the b side, so pulling b away from a along n is tension. */
  frame: [Vec3, Vec3, Vec3] // n, t1, t2
  /** True when neither a mating face nor axial COM separation distinguishes compression from pull. */
  bidirectionalAxial: boolean
  kt: Vec3
  kr: Vec3
  conn: CompiledAssembly['connections'][number]
}

const FLAT = new Set(['face', 'mount'])

/**
 * The joint's separation direction, from the a side toward the b side, decided by the physical parts
 * and never by which one the connection names first: a face's outward normal points at what it
 * touches, and a hole or bore axis (which has no inside) is turned toward the side b's body sits on.
 * Writing the joint (b, a) gives exactly the opposite direction. When neither a mating face nor axial
 * COM separation distinguishes the two sides (e.g. concentric hinge knuckles on a bolt), both axial
 * pull directions load the bolt in tension (`bidirectionalAxial = true`).
 */
function separation(
  a: FlatPart,
  wa: { port: { kind: string }; normal: Vec3 },
  b: FlatPart,
  wb: { port: { kind: string }; normal: Vec3 },
): { nrm: Vec3; bidirectionalAxial: boolean } {
  const flatA = FLAT.has(wa.port.kind), flatB = FLAT.has(wb.port.kind)
  if (flatA || flatB) {
    // A mating face defines the contact plane: outward from a, inward into b.
    let sum: Vec3 = [0, 0, 0]
    if (flatA) sum = add(sum, normalize(wa.normal))
    if (flatB) sum = add(sum, scale(normalize(wb.normal), -1))
    if (length(sum) > 1e-9) return { nrm: normalize(sum), bidirectionalAxial: false }
    return { nrm: normalize(wa.normal), bidirectionalAxial: true }
  }
  // Two bores/holes have no intrinsic inside: align their axes into one half-space first so they
  // average cleanly without cancellation, then orient the single averaged axis from a toward b.
  const na = normalize(wa.normal), nb = normalize(wb.normal)
  const axis = normalize(add(na, dot(na, nb) >= 0 ? nb : scale(nb, -1)))
  const proj = dot(sub(b.com, a.com), axis)
  if (Math.abs(proj) <= 1e-9) return { nrm: axis, bidirectionalAxial: true }
  return { nrm: proj > 0 ? axis : scale(axis, -1), bidirectionalAxial: false }
}

const skew = (r: Vec3) => [0, -r[2], r[1], r[2], 0, -r[0], -r[1], r[0], 0]

/** 6×6 map from a body's (u, θ) to the motion of a point at offset r: [[I, −[r]×], [0, I]]. */
function pointMap(r: Vec3): Float64Array {
  const a = new Float64Array(36)
  const s = skew(r)
  for (let k = 0; k < 3; k++) {
    a[k * 6 + k] = 1
    a[(k + 3) * 6 + k + 3] = 1
    for (let l = 0; l < 3; l++) a[k * 6 + 3 + l] = -s[k * 3 + l]
  }
  return a
}

function jointStiffness(j: Joint): Float64Array {
  const k = new Float64Array(36)
  for (let blk = 0; blk < 2; blk++) {
    const d = blk === 0 ? j.kt : j.kr
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        let v = 0
        for (let m = 0; m < 3; m++) v += j.frame[m][r] * d[m] * j.frame[m][c]
        k[(blk * 3 + r) * 6 + blk * 3 + c] = v
      }
  }
  return k
}

const mul6 = (a: Float64Array, b: Float64Array, ta = false) => {
  const r = new Float64Array(36)
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++) {
      let s = 0
      for (let k = 0; k < 6; k++) s += (ta ? a[k * 6 + i] : a[i * 6 + k]) * b[k * 6 + j]
      r[i * 6 + j] = s
    }
  return r
}

/** Weight, snow and wind on a part as forces at points (spread along beams so bending is right). */
function bodyLoads(p: FlatPart, lc: LoadCase): { at: Vec3; f: Vec3 }[] {
  const g = lc.gravity ?? STANDARD_GRAVITY
  const weight: Vec3 = [0, -p.massKg * g, 0]
  let total: Vec3 = [0, 0, 0]
  const up = rotate(p.pose.quaternion, [0, 1, 0])
  if (p.spec.snowAreaM2 && (lc.snowLoadPa ?? 0) > 0 && up[1] > 0) total = add(total, [0, -(lc.snowLoadPa ?? 0) * p.spec.snowAreaM2 * up[1], 0])
  if (p.spec.dragAreaM2 && (lc.windSpeedMs ?? 0) > 0) {
    const q = 0.5 * (lc.airDensity ?? 1.293) * (lc.windSpeedMs ?? 0) ** 2
    total = add(total, scale(normalize(lc.windDirection ?? [1, 0, 0]), q * p.spec.dragAreaM2))
  }
  const sec = p.spec.section
  if (!sec) return [{ at: p.com, f: add(weight, total) }]
  const n = 16
  // Lean the spread so the weight still acts at the balance point of an uneven part.
  const [cx, cy, cz] = p.spec.com
  const lean = (12 * cx) / (sec.lengthM ** 2 * (1 - 1 / n ** 2))
  const loads = Array.from({ length: n }, (_, k) => {
    const x = -sec.lengthM / 2 + (sec.lengthM * (k + 0.5)) / n
    return { at: transformPoint(p.pose, [x, cy, cz]), f: scale(add(scale(weight, 1 + lean * x), total), 1 / n) }
  })
  return loads
}

export function evaluateLoads(compiled: CompiledAssembly, lc: LoadCase = {}): LoadReport {
  // Air spaces carry no load; sleds and cargo rest on the ground, not on the structure.
  const carried = (p: FlatPart) => !p.spec.zone && p.spec.mechanical?.kind !== 'payload'
  const parts = compiled.parts.filter(carried)
  const structural = compiled.connections.filter(
    (c) => STRUCTURAL.has(c.behavior) && carried(compiled.byPath.get(c.a.part)!) && carried(compiled.byPath.get(c.b.part)!),
  )
  // Which parts reach an anchor through structural joints.
  const adj = new Map<string, string[]>()
  for (const c of structural) {
    adj.set(c.a.part, [...(adj.get(c.a.part) ?? []), c.b.part])
    adj.set(c.b.part, [...(adj.get(c.b.part) ?? []), c.a.part])
  }
  const anchors = parts.filter((p) => p.spec.anchor).map((p) => p.path)
  const reached = new Set(anchors)
  const queue = [...anchors]
  while (queue.length) for (const next of adj.get(queue.shift()!) ?? []) if (!reached.has(next)) reached.add(next), queue.push(next)
  const unsupported = parts.filter((p) => !reached.has(p.path) && p.massKg > 0).map((p) => p.path)
  const bodies = parts.filter((p) => reached.has(p.path) && !p.spec.anchor)
  const index = new Map(bodies.map((b, k) => [b.path, k]))
  const n = bodies.length * 6

  const joints: Joint[] = []
  for (const c of structural) {
    const a = compiled.byPath.get(c.a.part)!, b = compiled.byPath.get(c.b.part)!
    if (!reached.has(a.path) || !reached.has(b.path)) continue
    const wa = worldPort(a, c.a.port), wb = worldPort(b, c.b.port)
    const { nrm, bidirectionalAxial } = separation(a, wa, b, wb)
    let t1 = sub(wa.tangent, scale(nrm, dot(wa.tangent, nrm)))
    if (length(t1) < 1e-6) t1 = sub(wb.tangent, scale(nrm, dot(wb.tangent, nrm)))
    t1 = normalize(t1)
    const t2 = cross(nrm, t1)
    const bolts = c.source.fastener?.count ?? 1
    let kt: Vec3 = [1e9, 1e9, 1e9], kr: Vec3 = [1e8, 1e8, 1e8]
    if (c.behavior === 'fastened') (kt = [2e8 * bolts, 2e8 * bolts, 2e8 * bolts]), (kr = [2e7 * bolts, 2e7 * bolts, 2e7 * bolts])
    if (c.behavior === 'hinge') kr = [1e-3, 1e8, 1e8]
    if (c.behavior === 'slider') {
      const axial = wa.port.kind === 'shaft' || wa.port.kind === 'bearing'
      kt = axial ? [1e-3, 1e9, 1e9] : [1e9, 1e-3, 1e9]
    }
    joints.push({
      // Midway between the two ports, so the moments are the same whichever end is named first.
      id: c.id, i: index.get(a.path) ?? -1, j: index.get(b.path) ?? -1, a, b, point: scale(add(wa.position, wb.position), 0.5),
      frame: [nrm, t1, t2], bidirectionalAxial, kt, kr, conn: c,
    })
  }

  // Assemble and solve.
  const K = new Float64Array(n * n)
  const F = new Float64Array(n)
  const maps = new Map<Joint, { ai: Float64Array | null; aj: Float64Array | null; k6: Float64Array }>()
  for (const jt of joints) {
    const k6 = jointStiffness(jt)
    const ai = jt.i >= 0 ? pointMap(sub(jt.point, bodies[jt.i].com)) : null
    const aj = jt.j >= 0 ? pointMap(sub(jt.point, bodies[jt.j].com)) : null
    maps.set(jt, { ai, aj, k6 })
    const add6 = (r: number, c: number, m: Float64Array, sign: number) => {
      for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) K[(r * 6 + x) * n + c * 6 + y] += sign * m[x * 6 + y]
    }
    if (ai) add6(jt.i, jt.i, mul6(ai, mul6(k6, ai), true), 1)
    if (aj) add6(jt.j, jt.j, mul6(aj, mul6(k6, aj), true), 1)
    if (ai && aj) {
      add6(jt.i, jt.j, mul6(ai, mul6(k6, aj), true), -1)
      add6(jt.j, jt.i, mul6(aj, mul6(k6, ai), true), -1)
    }
  }
  const loadsOf = new Map<string, { at: Vec3; f: Vec3 }[]>()
  for (const p of parts) loadsOf.set(p.path, bodyLoads(p, lc))
  for (const pl of lc.pointLoads ?? []) {
    const p = compiled.byPath.get(pl.part)
    if (!p) throw new Error(`evaluateLoads: no part "${pl.part}"`)
    loadsOf.get(p.path)?.push({ at: pl.at ? transformPoint(p.pose, pl.at) : p.com, f: pl.forceN })
  }
  bodies.forEach((b, k) => {
    for (const { at, f } of loadsOf.get(b.path) ?? []) {
      const m = cross(sub(at, b.com), f)
      for (let d = 0; d < 3; d++) (F[k * 6 + d] += f[d]), (F[k * 6 + 3 + d] += m[d])
    }
  })
  let maxDiag = 1
  for (let d = 0; d < n; d++) maxDiag = Math.max(maxDiag, K[d * n + d])
  for (let d = 0; d < n; d++) K[d * n + d] += 1e-9 * maxDiag + 1e-6
  const x = n > 0 ? solveSym(K, F, n) : new Float64Array(0)

  const mechanisms: string[] = []
  bodies.forEach((b, k) => {
    const u = length([x[k * 6], x[k * 6 + 1], x[k * 6 + 2]])
    const th = length([x[k * 6 + 3], x[k * 6 + 4], x[k * 6 + 5]])
    if (u > 0.05 || th > 0.05) mechanisms.push(b.path)
  })

  const temp = lc.tempC ?? 20
  const jointReports: JointReport[] = []
  const onPart = new Map<string, { at: Vec3; f: Vec3; m: Vec3 }[]>()
  const push = (path: string, v: { at: Vec3; f: Vec3; m: Vec3 }) => onPart.set(path, [...(onPart.get(path) ?? []), v])
  for (const jt of joints) {
    const { ai, aj, k6 } = maps.get(jt)!
    const D = new Float64Array(6)
    for (let r = 0; r < 6; r++) {
      let s = 0
      for (let c = 0; c < 6; c++) {
        if (aj) s += aj[r * 6 + c] * x[jt.j * 6 + c]
        if (ai) s -= ai[r * 6 + c] * x[jt.i * 6 + c]
      }
      D[r] = s
    }
    const g = new Float64Array(6)
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) g[r] -= k6[r * 6 + c] * D[c]
    const force: Vec3 = [g[0], g[1], g[2]]
    const moment: Vec3 = [g[3], g[4], g[5]]
    push(jt.b.path, { at: jt.point, f: force, m: moment })
    push(jt.a.path, { at: jt.point, f: scale(force, -1), m: scale(moment, -1) })
    jointReports.push(checkJoint(jt, force, moment, temp))
  }

  const memberReports: MemberReport[] = []
  const fitted = new Set(compiled.connections.flatMap((c) => [`${c.a.part}:${c.a.port}`, `${c.b.part}:${c.b.port}`]))
  for (const b of bodies) {
    if (!b.spec.section) continue
    memberReports.push(checkMember(b, [...(loadsOf.get(b.path) ?? []).map((l) => ({ ...l, m: [0, 0, 0] as Vec3 })), ...(onPart.get(b.path) ?? [])], temp, fitted))
  }

  const failures: Failure[] = [
    ...unsupported.map((p) => ({ where: p, status: 'failed' as Status, cause: 'unsupported: not attached to anything anchored, it falls' })),
    ...mechanisms.map((p) => ({ where: p, status: 'failed' as Status, cause: 'mechanism: free to move under load, it collapses' })),
    ...jointReports.filter((j) => j.status !== 'ok').map((j) => ({ where: j.connection, status: j.status, cause: j.cause ?? j.status })),
    ...memberReports.filter((m) => m.status !== 'ok').map((m) => ({ where: m.part, status: m.status, cause: m.cause ?? m.status })),
  ]
  const factors = [...jointReports, ...memberReports].map((r) => r.safetyFactor)
  return {
    ok: !failures.some((f) => f.status === 'failed' || f.status === 'yielded'),
    joints: jointReports,
    members: memberReports,
    failures,
    unsupported,
    mechanisms,
    minSafetyFactor: factors.length ? Math.min(...factors) : Infinity,
  }
}

function solveSym(K: Float64Array, F: Float64Array, n: number): Float64Array {
  // Cholesky: K is symmetric positive definite after regularisation.
  const L = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = K[i * n + j]
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]
      if (i === j) L[i * n + i] = Math.sqrt(Math.max(s, 1e-30))
      else L[i * n + j] = s / L[j * n + j]
    }
  }
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = F[i]
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k]
    y[i] = s / L[i * n + i]
  }
  const x = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]
    x[i] = s / L[i * n + i]
  }
  return x
}

const isWood = (p: FlatPart) => materialAtTemp(p.spec.material, 20).family === 'wood'

function checkJoint(jt: Joint, force: Vec3, moment: Vec3, tempC: number): JointReport {
  const [nrm] = jt.frame
  // `force` acts on b; nrm points from a to b, so a pull on b back toward a is a tension.
  // For coplanar bore/knuckle joints with no contact plane separating the parts, either axial pull loads the bolt.
  const axial = dot(force, nrm)
  const tension = jt.bidirectionalAxial ? Math.abs(axial) : Math.max(0, -axial)
  const shear = length(sub(force, scale(nrm, axial)))
  const torsion = Math.abs(dot(moment, nrm))
  const bending = length(sub(moment, scale(nrm, dot(moment, nrm))))
  const base = { connection: jt.id, behavior: jt.conn.behavior, forceN: force, momentNm: moment, tensionN: tension, shearN: shear }
  const f = jt.conn.source.fastener
  const bolt = f?.bolt.fastener
  if (jt.conn.behavior !== 'fastened' || !f || !bolt) return { ...base, safetyFactor: Infinity, status: 'ok' }

  const count = f.count
  const d = bolt.diameterMm / 1000
  const spacing = f.spacingM ?? 4 * d
  const planes = f.shearPlanes ?? 1
  const boltMat = materialAtTemp(bolt.material, tempC)
  const lever = count === 1 ? spacing / 2 : spacing
  const tExt = tension / count + bending / (lever * Math.max(1, Math.floor(count / 2)))
  const preload = bolt.preloadN
  const separated = tExt > preload / (1 - JOINT_C)
  const boltTension = separated ? tExt : preload + JOINT_C * tExt
  const mu = isWood(jt.a) || isWood(jt.b) ? 0.4 : 0.3
  const clamp = Math.max(0, preload - (1 - JOINT_C) * tExt)
  const slipCapacity = mu * clamp * planes
  const vTorsion = count === 1 ? 0 : torsion / (count * (spacing / 2))
  let vBolt = shear / count + vTorsion
  // A single bolt resists twisting only by friction under its head and nut.
  const spinSlip = count === 1 && torsion > mu * clamp * 0.75 * d
  if (count === 1 && spinSlip) vBolt += torsion / (2 * d)

  const at = bolt.tensileStressAreaM2
  const yieldTension = boltMat.yieldMPa * 1e6 * at
  // Shigley's load factor: how many times the external tension the bolt takes before it yields.
  const tensileSF = tExt > 0 ? (separated ? yieldTension / tExt : (yieldTension - preload) / (JOINT_C * tExt)) : Infinity
  const shearCapacity = 0.6 * boltMat.ultimateMPa * 1e6 * bolt.shankAreaM2 * planes
  const slipping = vBolt > slipCapacity || spinSlip
  // While the joint holds by friction the bolt shank carries no shear.
  const shearSF = slipping ? shearCapacity / Math.max(vBolt, 1e-9) : Infinity
  const ports = [worldPort(jt.a, jt.conn.a.port).port, worldPort(jt.b, jt.conn.b.port).port]
  let bearingSF = Infinity
  let bearingPart = ''
  let torn = ''
  if (slipping) {
    ;[jt.a, jt.b].forEach((p, k) => {
      const t = (ports[k].thicknessMm ?? 0) / 1000
      if (t <= 0) return
      const mat = materialAtTemp(p.spec.material, tempC)
      const allow = mat.family === 'wood' ? mat.yieldMPa : 1.5 * mat.ultimateMPa
      const sf = (allow * 1e6 * d * t) / vBolt
      if (sf < bearingSF) (bearingSF = sf), (bearingPart = p.path), (torn = '')
      // The bolt pushes this part the way the joint's force acts on it. Twisting pushes each bolt its own way.
      const pushed = sub(force, scale(nrm, axial))
      const dir = shear / count > vTorsion + (spinSlip ? torsion / (2 * d) : 0)
        ? mat3Vec(mat3Transpose(mat3FromQuat(p.pose.quaternion)), scale(normalize(pushed), k ? 1 : -1))
        : undefined
      const tear = tearing(p, ports[k].id, dir, t, mat.shearUltimateMPa)
      if (tear && tear.n / vBolt < bearingSF) (bearingSF = tear.n / vBolt), (bearingPart = p.path), (torn = tear.cause)
    })
  }
  const safetyFactor = Math.min(tensileSF, shearSF, bearingSF)
  const report = { ...base, bolt: { tensionN: boltTension, shearN: vBolt, slipCapacityN: slipCapacity, preloadN: preload }, safetyFactor }
  const brittle = boltMat.brittle ? ' (brittle in the cold)' : ''
  if (slipping && shearSF < 1)
    return { ...report, status: 'failed', cause: `bolt sheared: ${(vBolt / 1000).toFixed(2)} kN per bolt against ${(shearCapacity / 1000).toFixed(2)} kN shank shear strength${brittle}` }
  if (boltTension > boltMat.ultimateMPa * 1e6 * at)
    return { ...report, status: 'failed', cause: `bolt snapped in tension: ${(boltTension / 1000).toFixed(2)} kN against ${((boltMat.ultimateMPa * 1e6 * at) / 1000).toFixed(2)} kN${brittle}` }
  if (slipping && bearingSF < 1)
    return { ...report, status: 'failed', cause: torn ? `${torn}: ${(vBolt / 1000).toFixed(2)} kN per bolt against ${((bearingSF * vBolt) / 1000).toFixed(2)} kN in ${bearingPart}` : `hole tore out: bolt bearing crushed ${bearingPart}` }
  if (boltTension > yieldTension)
    return { ...report, status: 'yielded', cause: `bolt stretched past yield: preload lost, the joint will loosen` }
  if (separated) return { ...report, status: 'slipping', cause: `joint gapping: external tension ${(tExt / 1000).toFixed(2)} kN exceeds what the preload holds closed` }
  if (slipping)
    return { ...report, status: 'slipping', cause: `joint slips: ${(vBolt / 1000).toFixed(2)} kN per bolt exceeds ${(slipCapacity / 1000).toFixed(2)} kN of friction; it will work the nuts loose under vibration` }
  return { ...report, status: 'ok' }
}

/** What a bolt has to tear loose to come out of a part's edge, N, and how that part lets go. */
function tearing(p: FlatPart, port: string, dir: Vec3 | undefined, thicknessM: number, shearMPa: number): { n: number; cause: string } | undefined {
  const { stock, cuts } = p.spec
  const hole = cuts?.find((c) => c.kind === 'hole' && c.port === port)
  if (!stock || !cuts || hole?.kind !== 'hole') return
  const behind = materialBehind(stock, cuts, port, dir)
  const gap = `${(behind * 1000).toFixed(0)} mm of ${stock.form === 'timber' ? 'wood' : 'material'} behind it`
  if (stock.form !== 'timber') return Number.isFinite(behind) ? { n: tearOut(behind, thicknessM, shearMPa), cause: `hole tore out to the edge at ${port}, ${gap}` } : undefined
  // Along the grain it shears a plug out of the end; across it, it splits the timber at the bolt.
  const along = dir ? Math.abs(dir[0]) : 1, across = dir ? Math.abs(dir[1]) : 1
  const end = along > 1e-6 && Number.isFinite(behind) ? splitOutEnd(behind + hole.diameterM / 2, thicknessM, shearMPa) / along : Infinity
  const split = across > 1e-6 ? splitAcross(stock.yM / 2, stock.yM, thicknessM) / across : Infinity
  return end < split ? { n: end, cause: `split out the end along the grain at ${port}, ${gap}` } : { n: split, cause: `split along the grain at ${port}` }
}

type Worst = { stress: number; allowable: number; atM: number; bending: boolean; cut?: string; how: 'gross' | 'net' | 'crack' | 'shear' | 'split' }

function checkMember(p: FlatPart, loads: { at: Vec3; f: Vec3; m: Vec3 }[], tempC: number, fitted: ReadonlySet<string>): MemberReport {
  const sec = p.spec.section!
  const R = mat3FromQuat(p.pose.quaternion)
  const Rt = mat3Transpose(R)
  const local = loads.map((l) => ({ x: mat3Vec(Rt, sub(l.at, p.pose.position))[0], at: l.at, f: l.f, m: l.m }))
  const mat = materialAtTemp(p.spec.material, tempC)
  const wood = mat.family === 'wood'
  const strength = (wood || mat.brittle ? mat.ultimateMPa : mat.yieldMPa) * 1e6
  let cracked: Worst | undefined
  let worst: Worst = { stress: 0, allowable: strength, atM: 0, bending: false, how: 'gross' }
  const consider = (w: Worst) => {
    if (w.stress / w.allowable > worst.stress / worst.allowable) worst = w
  }
  /** Force and moment, in the part's axes, on the piece to the left of a section. */
  const carried = (s: number): [Vec3, Vec3] => {
    const cut = transformPoint(p.pose, [s, 0, 0])
    let f: Vec3 = [0, 0, 0]
    let m: Vec3 = [0, 0, 0]
    for (const l of local) {
      if (l.x >= s) continue
      f = add(f, l.f)
      m = add(add(m, l.m), cross(sub(l.at, cut), l.f))
    }
    return [mat3Vec(Rt, f), mat3Vec(Rt, m)]
  }
  const samples = 48
  for (let k = 0; k <= samples; k++) {
    const s = -sec.lengthM / 2 + (sec.lengthM * k) / samples
    const [fl, ml] = carried(s)
    const bendingPa = (Math.abs(ml[1]) * sec.zMaxM) / sec.iyM4 + (Math.abs(ml[2]) * sec.yMaxM) / sec.izM4
    const stress = Math.abs(fl[0]) / sec.areaM2 + bendingPa
    consider({ stress, allowable: strength, atM: s, bending: bendingPa > stress / 2, how: 'gross' })
  }
  const atCut = (w: WeakSection, s: number) => {
    const [fl, ml] = carried(s)
    const axial = Math.abs(fl[0])
    const my = Math.abs(ml[1]) + axial * w.shiftZM, mz = Math.abs(ml[2]) + axial * w.shiftYM
    const bendingPa = (my * w.zMaxM) / w.iyM4 + (mz * w.yMaxM) / w.izM4
    const stress = axial / w.areaM2 + bendingPa
    consider({ stress, allowable: strength, atM: s, bending: bendingPa > stress / 2, cut: w.at, how: 'net' })
    if (w.hole && !wood) {
      const inPlane = axial / w.areaM2 + (my * w.hole.zM) / w.iyM4, out = (mz * w.hole.yM) / w.izM4
      const nominal = inPlane + out, peak = w.hole.kt * inPlane + w.hole.ktBend * out
      const su = mat.ultimateMPa * 1e6
      const used = mat.brittle ? peak / su : (peak / THOUSAND_CYCLES + nominal) / (2 * su)
      if (used > 0) {
        const crack: Worst = { stress: peak, allowable: peak / used, atM: s, bending: out > peak / 2, cut: w.at, how: 'crack' }
        if (!cracked || used > cracked.stress / cracked.allowable) cracked = crack
        consider(crack)
      }
    }
    if (wood) {
      consider({ stress: (1.5 * Math.hypot(fl[1], fl[2])) / w.areaM2, allowable: mat.shearUltimateMPa * 1e6, atM: s, bending: false, cut: w.at, how: 'shear' })
      if (w.corner) {
        // The load on the thin piece pulls the corner open when it pushes away from the cut face, and so
        // does a moment that puts the cut face in tension (a sagging beam has a negative moment here).
        const { thinSide, face } = w.corner
        const away = face === 'bottom' ? 1 : -1
        const used = notchSplit(-thinSide * away * fl[1], -away * ml[2], w.areaM2, w.corner, mat.shearUltimateMPa)
        if (used > 0) consider({ stress: used * mat.shearUltimateMPa * 1e6, allowable: mat.shearUltimateMPa * 1e6, atM: s, bending: false, cut: w.at, how: 'split' })
      }
    }
  }
  // A bolt's force enters right at its hole, so look just to either side of it.
  for (const w of sec.weak ?? []) {
    if (w.ifUsed && !fitted.has(`${p.path}:${w.at}`)) continue
    if (w.span) {
      // Loads can enter anywhere along a notch, and at a beam's end the worst of it is right at the mount.
      const [from, to] = [w.span[0] + 1e-6, w.span[1] - 1e-6]
      for (let k = 0; k <= 16; k++) atCut(w, from + ((to - from) * k) / 16)
    } else for (const side of [-1e-6, 1e-6]) atCut(w, w.xM + side)
  }

  const sf = worst.allowable / Math.max(worst.stress, 1e-9)
  // A part bent past yield that has also cracked at a hole is broken, not bent.
  if (sf < 1 && !wood && cracked && cracked.stress >= cracked.allowable && worst.stress <= mat.ultimateMPa * 1e6) worst = cracked
  const mpa = worst.stress / 1e6
  const base = { part: p.path, maxStressMPa: mpa, allowableMPa: worst.allowable / 1e6, safetyFactor: sf, atM: worst.atM, ...(worst.cut ? { at: worst.cut } : {}) }
  if (sf >= 1) return { ...base, status: 'ok' }
  const mode = worst.bending ? 'bending' : 'axial load'
  const where = worst.cut ? ` at ${worst.cut}` : ''
  if (worst.how === 'split')
    return { ...base, status: 'failed', cause: `${mat.name} split along the grain${where}: ${mpa.toFixed(1)} MPa at the corner against its ${mat.shearUltimateMPa.toFixed(1)} MPa shear strength` }
  if (worst.how === 'shear')
    return { ...base, status: 'failed', cause: `${mat.name} sheared along the grain${where}: ${mpa.toFixed(1)} MPa against its ${mat.shearUltimateMPa.toFixed(1)} MPa shear strength` }
  if (wood)
    return { ...base, status: 'failed', cause: `${mat.name} snapped${where} in ${mode}: ${mpa.toFixed(1)} MPa against its ${mat.ultimateMPa.toFixed(1)} MPa modulus of rupture` }
  if (mat.brittle)
    return { ...base, status: 'failed', cause: `${mat.name} cracked${where} (brittle fracture at ${tempC} °C): ${mpa.toFixed(1)} MPa in ${mode}` }
  if (worst.how === 'crack')
    return { ...base, status: 'failed', cause: `${mat.name} cracked${where}: ${mpa.toFixed(0)} MPa at the edge of the hole, coming and going, against ${(worst.allowable / 1e6).toFixed(0)} MPa` }
  if (worst.stress > mat.ultimateMPa * 1e6)
    return { ...base, status: 'failed', cause: `${mat.name} broke${where} in ${mode}: ${mpa.toFixed(0)} MPa past its ${mat.ultimateMPa.toFixed(0)} MPa ultimate strength` }
  return { ...base, status: 'yielded', cause: `${mat.name} yielded${where} in ${mode} (permanent bend): ${mpa.toFixed(0)} MPa past its ${mat.yieldMPa.toFixed(0)} MPa yield` }
}
