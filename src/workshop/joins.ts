import * as E from '../engineering'

export function join(
  a: E.Assembly,
  from: E.PortRef,
  to: E.PortRef,
  behavior: E.Behavior,
  align: boolean,
  bolt?: E.PartSpec,
  awg = 12,
) {
  const A = E.resolvePort(a, from)!,
    B = E.resolvePort(a, to)!
  const kinds = [A.port.kind, B.port.kind]
  if (align && !['wire', 'signal', 'belt', 'cable', 'hose'].includes(behavior)) {
    const kind =
      behavior === 'gear'
        ? 'gear-mesh'
        : kinds.every((k) => k === 'bolt-hole')
          ? 'coaxial-bolts'
          : kinds.includes('shaft') || kinds.includes('bearing')
            ? 'concentric'
            : 'flush'
    const result = E.snapNode(a, from, to, kind, { axialOffsetM: 0 })
    if (!result.ok) throw Error(result.issues.map((i) => i.message).join(' · '))
    a = E.setPose(a, from.node, result.pose)
    // A flush face may be anywhere in the mating plane. A rail needs
    // its centreline and direction to coincide with the carriage too.
    if (behavior === 'slider' && A.partPort === 'track' && B.partPort === 'track') {
      const snapped = E.resolvePort(a, from)!
      const ma = E.portFrame(snapped.partPose, snapped.port)
      const mb = E.portFrame(B.partPose, B.port)
      const twist = Math.atan2(
        E.dot(mb.normal, E.cross(ma.tangent, mb.tangent)),
        E.dot(ma.tangent, mb.tangent),
      )
      const q = E.quatFromAxisAngle(mb.normal, twist)
      const delta = E.sub(result.pose.position, ma.position)
      a = E.setPose(
        a,
        from.node,
        E.pose(E.add(mb.position, E.rotate(q, delta)), E.quatMul(q, result.pose.quaternion)),
      )
    }
  }
  const gap = E.distance(E.portFrame(A.partPose, A.port).position, E.portFrame(B.partPose, B.port).position)
  return E.connect(a, {
    a: from,
    b: to,
    behavior,
    fastener: bolt ? { bolt, count: 1 } : undefined,
    wire: behavior === 'wire' ? { awg, lengthM: Math.max(0.05, gap * 1.12) } : undefined,
    belt: behavior === 'belt' ? { pretensionN: 80, frictionCoeff: 0.45, wrapRad: Math.PI } : undefined,
  })
}

// Temporarily hold the chosen part in the vise. The drawing is never changed.
export function pullTest(c: E.CompiledAssembly, clamp: string, target: string, force: E.Vec3, env: E.Env) {
  const issue = c.issues.find((i) => i.severity === 'error')
  if (issue) throw Error(issue.message)
  if (!force.every(Number.isFinite)) throw Error('Enter a finite load')
  const parts = c.parts.map((p) => (p.path === clamp ? { ...p, spec: { ...p.spec, anchor: true } } : p))
  const report = E.evaluateLoads(
    { ...c, parts, byPath: new Map(parts.map((p) => [p.path, p])) },
    { ...env, tempC: env.ambientTempC, pointLoads: [{ part: target, forceN: force }] },
  )
  if (report.unsupported.includes(target)) return 'No load path to clamp'
  const factor = report.minSafetyFactor
  return [
    'Safety factor   ' + (Number.isFinite(factor) ? factor.toFixed(2) : '—'),
    ...report.joints.map((j) => j.status + '   ' + j.shearN.toFixed(1) + ' N shear'),
    ...report.failures.map((f) => f.where + ' · ' + f.cause),
  ].join('\n')
}
