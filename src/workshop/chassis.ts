import R from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import * as E from '../engineering'
import { clamp } from '../math'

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
  const isRailTrack = (end: E.FlatEnd) => isRail(c.byPath.get(end.part)!.spec.type) && end.port === 'track'
  const moving = c.connections
    .filter((l) => l.behavior === 'hinge' || l.behavior === 'slider')
    .map((l) =>
      l.behavior === 'slider' && isRailTrack(l.a) && !isRailTrack(l.b) ? { ...l, a: l.b, b: l.a } : l,
    )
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
    const rail = target.spec
    if (!isRail(rail.type) || l.b.port !== 'track') continue
    if (
      follower.spec.type === 'linear-carriage' &&
      (l.a.port !== 'track' ||
        E.dot(port.normal, end.normal) > -0.9999 ||
        Math.abs(E.dot(port.tangent, end.tangent)) < 0.9999 ||
        new Vector3(...port.position).sub(anchor).cross(axis).length() > 0.00025)
    )
      throw Error('Realign the carriage with the track · ' + l.a.part)
    const half = (Number(rail.params.lengthM) - Number(follower.spec.params.lengthMm ?? 0) / 1000) / 2
    const offset = anchor
      .clone()
      .sub(new Vector3(...port.position))
      .dot(axis)
    if (Math.abs(offset) > half + 1e-6 || half <= 0) throw Error('Carriage outside rail · ' + l.a.part)
    slide.setLimits(-half - offset, half - offset)
    if (rail.type !== 'hydraulic-slide') continue
    const hoses = c.connections.filter(
      (h) => h.behavior === 'hose' && [h.a.part, h.b.part].includes(target.path),
    )
    const pumps = hoses.map((h) => c.byPath.get(h.a.part === target.path ? h.b.part : h.a.part)!)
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
        sBaseRot.copy(base.rotation())
        sChildRot.copy(child.rotation())
        sDir.copy(axis).applyQuaternion(sBaseRot)
        sPoint.copy(anchor).applyQuaternion(sChildRot).add(child.translation())
        sZero.copy(anchor).applyQuaternion(sBaseRot).add(base.translation())
        this.stroke = sRelVel.subVectors(sPoint, sZero).dot(sDir) + offset + half
        if (!pump) return
        // A single acting jack can push, hold or bleed down under load.
        // The relief valve caps force and pump displacement caps extension speed.
        sRelVel.copy(child.velocityAtPoint(sPoint)).sub(sBaseVel.copy(base.velocityAtPoint(sPoint)))
        const speed = sRelVel.dot(sDir)
        const flow = Number(pump.spec.params.flowLpm) / 60000
        const limit = Number(pump.spec.params.reliefMPa) * 1e6 * area
        const mass = 1 / (child.invMass() + base.invMass())
        // Trapped fluid holds the load after the pump stops. Allow at most
        // 4 mm of compliance before the relief valve discharges excess oil.
        fill = clamp(Math.min(fill + (valve * flow * dt) / area, this.stroke + 0.004), 0, half * 2)
        const force = clamp(((((fill - this.stroke) * 0.35) / dt - speed) * mass * 0.85) / dt, 0, limit)
        this.pressure = force / area / 1e6
        sImpulse.copy(sDir).multiplyScalar(force * dt)
        child.applyImpulseAtPoint(sImpulse, sPoint, true)
        base.applyImpulseAtPoint(sImpulse.negate(), sPoint, true)
      },
    }
    lifts.push(lift)
  }
  return { root, of, bodies, lifts }
}
