import R from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import * as E from '../engineering'

const sBaseRot = new Quaternion()
const sChildRot = new Quaternion()
const sDir = new Vector3()
const sPoint = new Vector3()
const sZero = new Vector3()
const sRelVel = new Vector3()
const sBaseVel = new Vector3()
const sImpulse = new Vector3()
const isRail = (t: E.PartType) => t === 'linear-rail' || t === 'hydraulic-slide'

// Fixed links form rigid islands. The first end of each moving joint
// leaves the jig along with everything bolted or welded to it.
export function chassis(world: R.World, c: E.CompiledAssembly) {
  const parent = new Map<string, string>()
  const group = (id: string): string => (parent.has(id) ? group(parent.get(id)!) : id)
  for (const link of c.connections) {
    if (link.behavior !== 'fixed' && link.behavior !== 'fastened') continue
    const a = group(link.a.part),
      b = group(link.b.part)
    if (a !== b) parent.set(a, b)
  }
  const moving = c.connections.filter((l) => l.behavior === 'hinge' || l.behavior === 'slider')
  const mount = new Map<string, string>()
  for (const l of moving) {
    const a = group(l.a.part),
      b = group(l.b.part)
    if (mount.has(a)) throw Error('Use one moving joint per branch · ' + l.a.part)
    mount.set(a, b)
    for (let id = b; mount.has(id); id = mount.get(id)!)
      if (id === a) throw Error('Moving joint locked by a closed loop · ' + l.a.part)
  }
  function body() {
    return world.createRigidBody(
      R.RigidBodyDesc.dynamic().setAngularDamping(0.15).setLinearDamping(0.01).setCanSleep(false),
    )
  }
  const root = body(),
    branches = new Map([...mount.keys()].map((id) => [id, body()]))
  const of = (id: string) => branches.get(group(id)) ?? root
  const bodies = [root, ...branches.values()]
  const lifts: {
    tick: (valve: number, dt: number) => void
    stroke: number
    pressure: number
    connected: boolean
  }[] = []
  const used = new Set<string>()
  for (const l of moving) {
    const base = of(l.b.part),
      child = of(l.a.part)
    const target = c.byPath.get(l.b.part)!,
      follower = c.byPath.get(l.a.part)!
    const port = E.worldPort(target, l.b.port),
      end = E.worldPort(follower, l.a.port)
    const anchor = new Vector3(...end.position)
    const hinge = l.behavior === 'hinge'
    const axis = new Vector3(...(hinge || port.port.kind !== 'face' ? port.normal : port.tangent))
    if (
      hinge &&
      (Math.abs(E.dot(port.normal, end.normal)) < 0.9999 ||
        new Vector3(...port.position).sub(anchor).cross(axis).length() > 0.00025)
    )
      throw Error('Hinge axes do not meet · ' + l.a.part)
    const data = hinge
      ? R.JointData.revolute(anchor, anchor, axis)
      : R.JointData.prismatic(anchor, anchor, axis)
    const joint = world.createImpulseJoint(data, base, child, true)
    joint.setContactsEnabled(false)
    if (hinge) continue
    const slide = joint as R.PrismaticImpulseJoint
    // Support sliders joined in either direction (carriage -> rail or rail -> carriage).
    const bIsRail = isRail(target.spec.type) && l.b.port === 'track'
    const aIsRail = !bIsRail && isRail(follower.spec.type) && l.a.port === 'track'
    if (!bIsRail && !aIsRail) continue
    const railPart = bIsRail ? target : follower
    const carrPart = bIsRail ? follower : target
    const railPort = bIsRail ? port : end
    const carrPort = bIsRail ? end : port
    const railPortId = bIsRail ? l.b.port : l.a.port
    const carrPortId = bIsRail ? l.a.port : l.b.port
    const rail = railPart.spec
    const railBody = bIsRail ? base : child
    const carrBody = bIsRail ? child : base
    const railAxis = new Vector3(...(railPort.port.kind !== 'face' ? railPort.normal : railPort.tangent))
    const carrAnchor = new Vector3(...carrPort.position)
    if (
      carrPart.spec.type === 'linear-carriage' &&
      (carrPortId !== 'track' ||
        E.dot(railPort.normal, carrPort.normal) > -0.9999 ||
        Math.abs(E.dot(railPort.tangent, carrPort.tangent)) < 0.9999 ||
        new Vector3(...railPort.position).sub(carrAnchor).cross(railAxis).length() > 0.00025)
    )
      throw Error('Realign the carriage with the track · ' + carrPart.path)
    const half = (Number(rail.params.lengthM) - Number(carrPart.spec.params.lengthMm ?? 0) / 1000) / 2
    const offset = carrAnchor
      .clone()
      .sub(new Vector3(...railPort.position))
      .dot(railAxis)
    if (Math.abs(offset) > half + 1e-6 || half <= 0) throw Error('Carriage outside rail · ' + carrPart.path)
    // Rapier prismatic limits are expressed as translation of `child` relative to `base` along `axis`.
    const sign = railAxis.dot(axis) >= 0 ? 1 : -1
    const lo = bIsRail ? -half - offset : offset - half
    const hi = bIsRail ? half - offset : offset + half
    if (sign > 0) slide.setLimits(lo, hi)
    else slide.setLimits(-hi, -lo)
    void railPortId
    if (rail.type !== 'hydraulic-slide') continue
    const hoses = c.connections.filter(
      (h) => h.behavior === 'hose' && [h.a.part, h.b.part].includes(railPart.path),
    )
    const pumps = hoses.map((h) => c.byPath.get(h.a.part === railPart.path ? h.b.part : h.a.part)!)
    const pump = pumps[0]
    if (pumps.length && (pumps.length > 1 || pump.spec.type !== 'hand-pump' || used.has(pump.path)))
      throw Error('Connect one hand pump per hydraulic slide')
    if (pump) used.add(pump.path)
    const area = Math.PI * (Number(rail.params.boreMm) / 2000) ** 2
    let fill = offset + half
    const lift = {
      connected: !!pump,
      stroke: 0,
      pressure: 0,
      tick(valve: number, dt: number) {
        sBaseRot.copy(railBody.rotation())
        sChildRot.copy(carrBody.rotation())
        sDir.copy(railAxis).applyQuaternion(sBaseRot)
        sPoint.copy(carrAnchor).applyQuaternion(sChildRot).add(carrBody.translation())
        sZero.copy(carrAnchor).applyQuaternion(sBaseRot).add(railBody.translation())
        this.stroke = sRelVel.subVectors(sPoint, sZero).dot(sDir) + offset + half
        if (!pump) return
        // A single acting jack can push, hold or bleed down under load.
        // The relief valve caps force and pump displacement caps extension speed.
        sRelVel.copy(carrBody.velocityAtPoint(sPoint)).sub(sBaseVel.copy(railBody.velocityAtPoint(sPoint)))
        const speed = sRelVel.dot(sDir)
        const flow = Number(pump.spec.params.flowLpm) / 60000
        const limit = Number(pump.spec.params.reliefMPa) * 1e6 * area
        const mass = 1 / (carrBody.invMass() + railBody.invMass())
        // Trapped fluid holds the load after the pump stops. Allow at most
        // 4 mm of compliance before the relief valve discharges excess oil.
        fill = E.clamp(Math.min(fill + (valve * flow * dt) / area, this.stroke + 0.004), 0, half * 2)
        const force = E.clamp(((((fill - this.stroke) * 0.35) / dt - speed) * mass * 0.85) / dt, 0, limit)
        this.pressure = force / area / 1e6
        sImpulse.copy(sDir).multiplyScalar(force * dt)
        carrBody.applyImpulseAtPoint(sImpulse, sPoint, true)
        railBody.applyImpulseAtPoint(sImpulse.negate(), sPoint, true)
      },
    }
    lifts.push(lift)
  }
  return { root, of, bodies, lifts }
}
