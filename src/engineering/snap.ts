// Magnetic free-3D placement. Given a port on the component being placed and a port it should meet,
// compute the exact pose that satisfies one geometric constraint while changing everything else as
// little as possible: a shaft keeps its roll and axial slide in a bore, a face keeps its slide and
// spin on the face it lands on. Also checks that the parts really fit (bore against shaft, bolt
// against hole, module against module) and finds misalignment that would bind.

import type { Port } from './catalog'
import type { FlatConnection } from './compile'
import {
  type Assembly, type ComponentNode, type PortRef, portFrame, resolveNodePort,
} from './graph'
import {
  add, angleBetween, cross, dot, identityPose, length, normalize, type Pose, quatFromAxisAngle, quatFromTo, quatMul,
  quatNormalize, reject, rotate, scale, sub, twistAngle, type Vec3,
} from './math'

export type Issue = {
  readonly severity: 'error' | 'warning'
  readonly message: string
  readonly connection?: string
  readonly part?: string
}

export type WorldPort = { readonly port: Port; readonly position: Vec3; readonly normal: Vec3; readonly tangent: Vec3 }

export type SnapKind = 'concentric' | 'coaxial-bolts' | 'flush' | 'gear-mesh' | 'measured-offset'

export type SnapOptions = {
  /** concentric: where along the bore's axis the shaft's port lands (default: where it already is). */
  readonly axialOffsetM?: number
  /** flush: gap between the faces. */
  readonly gapM?: number
  /** measured-offset: offset of the moving port from the target port in the target's frame. */
  readonly offset?: { readonly normalM?: number; readonly tangentM?: number; readonly binormalM?: number }
}

export type SnapResult = { readonly ok: boolean; readonly pose: Pose; readonly issues: readonly Issue[] }

const DEG = Math.PI / 180

// ───────────────────────────── fit checks ─────────────────────────────

/** Shaft in a bore: interference, press, slip or loose. */
export function shaftFit(shaftMm: number, boreMm: number): Issue[] {
  const diff = shaftMm - boreMm
  if (diff > 0.05)
    return [{ severity: 'error', message: `interference: a ${fmt(shaftMm)} mm shaft will not enter a ${fmt(boreMm)} mm bore` }]
  if (-diff > 0.5)
    return [{ severity: 'warning', message: `loose fit: ${fmt(-diff)} mm clearance, a ${fmt(shaftMm)} mm shaft wobbles in a ${fmt(boreMm)} mm bore` }]
  return []
}

/** A bolt through two holes. */
export function boltFit(boltMm: number | undefined, holeA?: number, holeB?: number): Issue[] {
  const issues: Issue[] = []
  if (holeA !== undefined && holeB !== undefined && Math.abs(holeA - holeB) > 0.2)
    issues.push({ severity: 'warning', message: `bolt-hole mismatch: ${fmt(holeA)} mm against ${fmt(holeB)} mm` })
  if (boltMm !== undefined) {
    for (const h of [holeA, holeB]) {
      if (h === undefined) continue
      if (boltMm > h + 0.1) issues.push({ severity: 'error', message: `a ${fmt(boltMm)} mm bolt will not pass a ${fmt(h)} mm hole` })
      else if (h - boltMm > 1.0) issues.push({ severity: 'warning', message: `slop: a ${fmt(boltMm)} mm bolt in a ${fmt(h)} mm hole lets the joint shift` })
    }
  }
  return issues
}

const fmt = (x: number) => (Math.round(x * 100) / 100).toString()

function axialPair(a: WorldPort, b: WorldPort): [shaft: WorldPort, bore: WorldPort] | undefined {
  const shaftLike = (p: Port) => p.kind === 'shaft'
  const boreLike = (p: Port) => p.kind === 'bearing' || p.kind === 'bolt-hole'
  if (shaftLike(a.port) && boreLike(b.port)) return [a, b]
  if (shaftLike(b.port) && boreLike(a.port)) return [b, a]
  return undefined
}

const boreOf = (p: Port) => p.boreMm ?? p.boltDiameterMm
const axisAngle = (a: Vec3, b: Vec3) => Math.min(angleBetween(a, b), angleBetween(a, scale(b, -1)))
const offAxis = (point: Vec3, axisPoint: Vec3, axis: Vec3) => length(reject(sub(point, axisPoint), normalize(axis)))

/** Check a placed connection: does it fit, and is it aligned well enough not to bind? */
export function checkConnection(c: Pick<FlatConnection, 'id' | 'behavior' | 'source'>, a: WorldPort, b: WorldPort): Issue[] {
  const tag = (list: Issue[]) => list.map((i) => ({ ...i, connection: c.id }))
  const issues: Issue[] = []
  const axial = axialPair(a, b)
  if (axial && (c.behavior === 'hinge' || c.behavior === 'slider' || c.behavior === 'fixed')) {
    const [s, h] = axial
    const bore = boreOf(h.port)
    if (s.port.diameterMm !== undefined && bore !== undefined) issues.push(...shaftFit(s.port.diameterMm, bore))
    // Direct-drive hub centres meet the shaft end. A sliding collar or
    // ordinary journal may instead sit anywhere along its shaft.
    if (c.behavior === 'fixed' && h.port.id === 'hub') {
      const gap = Math.abs(dot(sub(h.position, s.position), s.normal))
      if (gap > 0.001) issues.push({ severity: 'error', message: `hub is ${fmt(gap * 1000)} mm from shaft end` })
    }
    const tilt = axisAngle(s.normal, h.normal)
    if (tilt > 0.5 * DEG) issues.push({ severity: 'error', message: `binding: shaft ${fmt(tilt / DEG)}° out of line with its bore` })
    const off = offAxis(s.position, h.position, h.normal)
    if (off > 0.2e-3) issues.push({ severity: 'error', message: `binding: shaft ${fmt(off * 1000)} mm off the bore's centre` })
  }
  if (c.behavior === 'fastened') {
    const bolt = c.source.fastener?.bolt.fastener
    const holes = a.port.kind === 'bolt-hole' && b.port.kind === 'bolt-hole'
    issues.push(...boltFit(bolt?.diameterMm, a.port.boltDiameterMm, b.port.boltDiameterMm))
    if (holes) {
      const tilt = axisAngle(a.normal, b.normal)
      if (tilt > 1 * DEG) issues.push({ severity: 'error', message: `holes ${fmt(tilt / DEG)}° out of line` })
      const off = offAxis(b.position, a.position, a.normal)
      const slack = Math.max(0, Math.min(a.port.boltDiameterMm ?? 0, b.port.boltDiameterMm ?? 0) - (bolt?.diameterMm ?? 0))
      if (off * 1000 > slack + 0.25) issues.push({ severity: 'error', message: `holes miss each other by ${fmt(off * 1000)} mm` })
      if (bolt) {
        const depth = (p: Port) => p.gripMm ?? p.thicknessMm ?? 0
        const grip = depth(a.port) + depth(b.port)
        const seat = (p: Port) => p.seatM ?? depth(p) / 2000
        const gap = Math.abs(dot(sub(a.position, b.position), a.normal)) - seat(a.port) - seat(b.port)
        if (gap > 0.00025) issues.push({ severity: 'error', message: `bolt seats separated by ${fmt(gap * 1000)} mm` })
        const needed = grip + 0.85 * bolt.diameterMm + 0.18 * bolt.diameterMm * 2
        if (bolt.lengthMm < needed) issues.push({ severity: 'error', message: `bolt too short: ${fmt(bolt.lengthMm)} mm for a ${fmt(grip)} mm grip plus nut and washers (${fmt(needed)} mm)` })
      }
    }
  }
  if (a.port.kind === 'face' && b.port.kind === 'face' && (c.behavior === 'fixed' || c.behavior === 'fastened' || c.behavior === 'slider')) {
    const tilt = angleBetween(a.normal, scale(b.normal, -1))
    if (tilt > 2 * DEG) issues.push({ severity: 'warning', message: `faces meet ${fmt(tilt / DEG)}° out of flat` })
    const gap = Math.abs(dot(sub(b.position, a.position), a.normal))
    if (gap > 1e-3) issues.push({ severity: 'warning', message: `faces ${fmt(gap * 1000)} mm apart` })
  }
  if (c.behavior === 'gear') issues.push(...gearMeshIssues(a, b))
  if (c.behavior === 'belt') issues.push(...beltIssues(a, b))
  return tag(issues)
}

/** Whether two belt grooves share a plane, stay parallel, and clear each other so a belt can track. */
export function beltIssues(a: WorldPort, b: WorldPort): Issue[] {
  const issues: Issue[] = []
  const tilt = axisAngle(a.normal, b.normal)
  if (tilt > 1 * DEG) issues.push({ severity: 'error', message: `belt runs off: pulleys ${fmt(tilt / DEG)}° out of parallel` })
  // The grooves must share a plane, and the sheaves must clear each other for the belt to wrap.
  const apart = sub(b.position, a.position)
  const offPlane = Math.abs(dot(apart, normalize(a.normal)))
  if (offPlane > 0.005) issues.push({ severity: 'error', message: `belt runs off: grooves ${fmt(offPlane * 1000)} mm out of plane` })
  const rims = (a.port.pitchRadiusM ?? 0) + (b.port.pitchRadiusM ?? 0)
  if (length(apart) < rims) issues.push({ severity: 'error', message: `belt cannot wrap: pulley rims overlap by ${fmt((rims - length(apart)) * 1000)} mm` })
  return issues
}

/**
 * Whether two spur gears really mesh: one module, parallel axes, centres one pitch radius each apart,
 * and faces that overlap along the axis. Any error here means the teeth do not engage at all.
 */
export function gearMeshIssues(a: WorldPort, b: WorldPort): Issue[] {
  const issues: Issue[] = []
  const ma = a.port.moduleMm, mb = b.port.moduleMm
  if (ma !== undefined && mb !== undefined && Math.abs(ma - mb) > 1e-6)
    issues.push({ severity: 'error', message: `gears will not mesh: module ${fmt(ma)} against ${fmt(mb)}` })
  const tilt = axisAngle(a.normal, b.normal)
  if (tilt > 0.5 * DEG) issues.push({ severity: 'error', message: `binding: gear axes ${fmt(tilt / DEG)}° out of parallel` })
  const axis = normalize(a.normal)
  const apart = sub(b.position, a.position)
  const want = (a.port.pitchRadiusM ?? 0) + (b.port.pitchRadiusM ?? 0)
  const have = length(reject(apart, axis))
  const tol = 0.1 * (ma ?? 1) * 1e-3
  if (have < want - tol) issues.push({ severity: 'error', message: `binding: gear centres ${fmt((want - have) * 1000)} mm too close` })
  else if (have > want + tol) issues.push({ severity: 'error', message: `teeth will skip: gear centres ${fmt((have - want) * 1000)} mm too far apart` })
  // Each port sits mid-face: the faces overlap where the axial offset is under half their widths' sum.
  const wa = a.port.faceWidthMm, wb = b.port.faceWidthMm
  if (wa !== undefined && wb !== undefined) {
    const offsetMm = Math.abs(dot(apart, axis)) * 1000
    const overlapMm = Math.min((wa + wb) / 2 - offsetMm, wa, wb)
    if (overlapMm <= 0) issues.push({ severity: 'error', message: `gears will not mesh: faces ${fmt(-overlapMm)} mm apart along the axis` })
    else if (overlapMm < Math.min(wa, wb) - 1e-6)
      issues.push({ severity: 'warning', message: `partial mesh: only ${fmt(overlapMm)} mm of face engaged` })
  }
  return issues
}

// ───────────────────────────── snapping ─────────────────────────────

/** The orientation change that takes the moving port's world normal onto `want`, smallest first. */
function aligned(current: Pose, localNormal: Vec3, want: Vec3): Pose['quaternion'] {
  const now = rotate(current.quaternion, localNormal)
  return quatNormalize(quatMul(quatFromTo(now, want), current.quaternion))
}

/** Place the node so its local point `localPoint` lands on `worldPoint` with orientation `q`. */
function placed(q: Pose['quaternion'], localPoint: Vec3, worldPoint: Vec3): Pose {
  return { position: sub(worldPoint, rotate(q, localPoint)), quaternion: q }
}

/**
 * Snap a moving component so its port meets a target port. `movingPort` is in the moving node's own
 * frame; `current` is that node's present pose; `target` is in the assembly frame.
 */
export function snapPose(kind: SnapKind, movingPort: WorldPort, current: Pose, target: WorldPort, opts: SnapOptions = {}): SnapResult {
  const issues: Issue[] = []
  const m = movingPort
  const nowNormal = rotate(current.quaternion, m.normal)
  const nowPoint = add(current.position, rotate(current.quaternion, m.position))
  const N = normalize(target.normal)
  const sameWay = dot(nowNormal, N) >= 0 ? N : scale(N, -1)
  switch (kind) {
    case 'concentric': {
      const axialKinds = ['shaft', 'bearing', 'bolt-hole', 'gear-tooth']
      if (!axialKinds.includes(m.port.kind) || !axialKinds.includes(target.port.kind))
        return fail(current, `concentric needs two round features, not ${m.port.kind} and ${target.port.kind}`)
      const pairOk = axialPair(m, target)
      if (pairOk) {
        const [s, h] = pairOk
        const bore = boreOf(h.port)
        if (s.port.diameterMm !== undefined && bore !== undefined) issues.push(...shaftFit(s.port.diameterMm, bore))
      }
      const q = aligned(current, m.normal, sameWay)
      const along = opts.axialOffsetM ?? dot(sub(nowPoint, target.position), N)
      return result(placed(q, m.position, add(target.position, scale(N, along))), issues)
    }
    case 'coaxial-bolts': {
      if (m.port.kind !== 'bolt-hole' || target.port.kind !== 'bolt-hole') return fail(current, 'coaxial-bolts needs two bolt holes')
      issues.push(...boltFit(undefined, m.port.boltDiameterMm, target.port.boltDiameterMm))
      // Stay on the side of the target the part is already on; faces flush, holes on one axis.
      const side = dot(sub(nowPoint, target.position), N) >= 0 ? 1 : -1
      const q = aligned(current, m.normal, sameWay)
      const seat = (p: Port) => p.seatM ?? (p.thicknessMm ?? 0) / 2000
      const point = add(target.position, scale(N, side * (seat(m.port) + seat(target.port))))
      return result(placed(q, m.position, point), issues)
    }
    case 'flush': {
      if (m.port.kind !== 'face' && m.port.kind !== 'mount') return fail(current, 'flush needs a face')
      const q = aligned(current, m.normal, scale(N, -1))
      const slid = sub(nowPoint, scale(N, dot(sub(nowPoint, target.position), N)))
      return result(placed(q, m.position, add(slid, scale(N, opts.gapM ?? 0))), issues)
    }
    case 'gear-mesh': {
      if (m.port.kind !== 'gear-tooth' || target.port.kind !== 'gear-tooth') return fail(current, 'gear-mesh needs two gears')
      if (m.port.moduleMm !== undefined && target.port.moduleMm !== undefined && Math.abs(m.port.moduleMm - target.port.moduleMm) > 1e-6)
        return fail(current, `gears will not mesh: module ${fmt(m.port.moduleMm)} against ${fmt(target.port.moduleMm)}`)
      const q = aligned(current, m.normal, sameWay)
      const centre = (m.port.pitchRadiusM ?? 0) + (target.port.pitchRadiusM ?? 0)
      let dir = reject(sub(nowPoint, target.position), N)
      if (length(dir) < 1e-9) dir = target.tangent
      return result(placed(q, m.position, add(target.position, scale(normalize(dir), centre))), issues)
    }
    case 'measured-offset': {
      const o = opts.offset ?? {}
      const T = normalize(target.tangent)
      const B = cross(N, T)
      const q = aligned(current, m.normal, scale(N, -1))
      const point = add(add(add(target.position, scale(N, o.normalM ?? 0)), scale(T, o.tangentM ?? 0)), scale(B, o.binormalM ?? 0))
      return result(placed(q, m.position, point), issues)
    }
  }
}

/** Round a pose's rotation about `axis` (through `pivot`) to the nearest multiple of `stepRad`. */
export function angleSnap(current: Pose, axis: Vec3, stepRad: number, pivot: Vec3 = current.position): Pose {
  const n = normalize(axis)
  const angle = twistAngle(current.quaternion, n)
  const delta = Math.round(angle / stepRad) * stepRad - angle
  const turn = quatFromAxisAngle(n, delta)
  return {
    position: add(pivot, rotate(turn, sub(current.position, pivot))),
    quaternion: quatNormalize(quatMul(turn, current.quaternion)),
  }
}

/** Snap a node of an assembly to another node's port, by reference. Returns the node's new pose. */
export function snapNode(asm: Assembly, moving: PortRef, target: PortRef, kind: SnapKind, opts: SnapOptions = {}): SnapResult {
  const mNode = asm.nodes.find((n) => n.id === moving.node)
  const tNode = asm.nodes.find((n) => n.id === target.node)
  if (!mNode || !tNode) return fail(identityPose(), `snapNode: no node ${!mNode ? moving.node : target.node}`)
  if (mNode === tNode) return fail(mNode.pose, 'snapNode: a component cannot snap to itself')
  const local = resolveNodePort({ ...mNode, pose: identityPose() } as ComponentNode, moving.port)
  const world = resolveNodePort(tNode, target.port)
  if (!local || !world) return fail(mNode.pose, `snapNode: no port ${!local ? moving.port : target.port}`)
  const lp = { port: local.port, ...portFrame(local.partPose, local.port) }
  const tp = { port: world.port, ...portFrame(world.partPose, world.port) }
  return snapPose(kind, lp, mNode.pose, tp, opts)
}

const fail = (pose: Pose, message: string): SnapResult => ({ ok: false, pose, issues: [{ severity: 'error', message }] })
const result = (pose: Pose, issues: Issue[]): SnapResult => ({ ok: !issues.some((i) => i.severity === 'error'), pose, issues })
