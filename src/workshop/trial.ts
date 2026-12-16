import R from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import * as E from '../engineering'
import { chassis } from './chassis'
import { ground, type Field } from './ground'
import type { Course } from './design'

export type Input = { power: boolean; steer: number; pitch: number; brake: boolean; valve?: number }
export const step = 1 / 120
const up = new Vector3(0, 1, 0)
const v = (a: E.Vec3) => new Vector3(...a)
const clamp = (x: number) => E.clamp(x, -1, 1)
export function size(s: E.Shape): E.Vec3 {
  return s.kind === 'box' ? s.size : [s.length, s.radius * 2, s.radius * 2]
}

export class Trial {
  world = new R.World({ x: 0, y: -E.STANDARD_GRAVITY, z: 0 })
  readonly rig
  readonly body
  readonly terrain: ReturnType<typeof ground> | undefined
  distance = 0
  private readonly points
  private readonly tires
  private readonly initial
  constructor(
    readonly machine: E.MachineRuntime,
    readonly site: Exclude<Course, 'bench'>,
    readonly field?: Field,
  ) {
    this.world.timestep = step
    const { compiled, model } = machine
    const problem = compiled.issues.find((i) => i.severity === 'error')?.message ?? model.issues[0]
    if (problem) {
      this.world.free()
      throw Error('Repair before testing · ' + problem)
    }
    try {
      this.rig = chassis(this.world, compiled)
      this.body = this.rig.root
      this.terrain = field && ground(this.world, field)
      if (!field)
        this.world.createCollider(
          R.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, site === 'water' ? -21 : -1, 0),
        )
      this.terrain?.update(0, 0)
      let lowest = Infinity
      this.points = compiled.parts
        .filter((p) => p.massKg > 0)
        .map((p) => {
          const plate = p.spec.type === 'sheet-plate'
          const center = plate ? p.pose.position : p.com
          const pos = v(center),
            q = new Quaternion(...p.pose.quaternion)
          const spec = p.spec,
            [x, y, z] = size(spec.shape)
          const axis = new Vector3(1, 0, 0).applyQuaternion(q),
            normal = up.clone().applyQuaternion(q)
          const span = new Vector3(0, 0, 1).applyQuaternion(q)
          const tire = spec.type === 'tire',
            disc = spec.type === 'wind-rotor'
          const desc =
            spec.shape.kind === 'box'
              ? R.ColliderDesc.cuboid(x / 2, y / 2, z / 2)
              : R.ColliderDesc.cylinder(x / 2, y / 2)
          const cq = q.clone()
          if (spec.shape.kind === 'cylinder')
            cq.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2))
          desc
            .setTranslation(...center)
            .setRotation(cq)
            .setSensor(tire || disc)
          if (plate) {
            // Drill cuts change the mass frame, not the stock envelope. Through
            // holes leave Y principal, so diagonalise just the XZ plane.
            const [xx, , xz, , yy, , , , zz] = spec.inertia
            const mean = (xx + zz) / 2,
              spread = Math.hypot((xx - zz) / 2, xz)
            const axes = new Quaternion().setFromAxisAngle(up, -Math.atan2(2 * xz, xx - zz) / 2)
            desc.setMassProperties(p.massKg, v(spec.com), { x: mean + spread, y: yy, z: mean - spread }, axes)
          } else desc.setMass(p.massKg)
          this.world.createCollider(desc, this.rig.of(p.path))
          lowest = Math.min(
            lowest,
            pos.y - (Math.abs(axis.y) * x + Math.abs(normal.y) * y + Math.abs(span.y) * z) / 2,
          )
          const group = model.groups[model.groupOf.get(p.path) ?? -1]
          const sign = group?.members.find((m) => m.part === p.path)?.sign ?? 1
          const samples = []
          if ((field || site === 'water') && spec.shape.kind === 'box') {
            for (const i of [-1, 1])
              for (const k of [-1, 1])
                samples.push(
                  pos
                    .clone()
                    .addScaledVector(axis, i * x * 0.32)
                    .addScaledVector(span, k * z * 0.32),
                )
          }
          return { p, pos, axis, normal, group, sign, tire, disc, x, y, z, samples }
        })
      if (!Number.isFinite(lowest)) throw Error('Add parts with mass to test')
      for (const h of compiled.hardware)
        this.world.createCollider(
          R.ColliderDesc.ball(0.005)
            .setTranslation(...h.at)
            .setSensor(true)
            .setMass(h.massKg),
          this.rig.of(compiled.connections.find((c) => c.id === h.connection)!.a.part),
        )
      const surface = this.terrain?.sample(0, 0)
      const height = (site === 'water' ? surface?.top : surface?.bed) ?? 0
      for (const b of this.rig.bodies) {
        b.recomputeMassPropertiesFromColliders()
        if (!b.mass()) throw Error('Each moving branch needs mass')
        b.setTranslation(
          {
            x: field ? -compiled.cg[2] : 0,
            y: height + (site === 'air' ? 85 : 0.01) - lowest,
            z: field ? compiled.cg[0] : 0,
          },
          true,
        )
        if (field) b.setRotation(new Quaternion().setFromAxisAngle(up, Math.PI / 2), true)
        if (site === 'air') b.setLinvel(field ? { x: 0, y: 0, z: -21 } : { x: 21, y: 0, z: 0 }, true)
      }
      this.tires = this.points.filter((p) => p.tire).length
      this.initial = this.body.worldCom()
    } catch (error) {
      this.world.free()
      throw error
    }
  }

  tick(input: Input, env: Partial<E.Env> = {}) {
    const { machine: m, site } = this
    for (const e of m.model.elements) if (e.spec.kind === 'switch') m.setSwitch(e.part, input.power)
    m.step(step, env)
    const center = this.body.worldCom()
    this.terrain?.update(center.x, center.z)
    for (const body of this.rig.bodies) {
      body.resetForces(true)
      body.resetTorques(true)
    }
    for (const lift of this.rig.lifts) lift.tick(input.valve ?? 0, step)
    const mass = m.compiled.massKg
    const rho = E.airDensity(env.ambientTempC ?? 15)
    for (const { p, pos, normal, axis, group, sign, x, y, z, samples, tire, disc } of this.points) {
      const b = this.rig.of(p.path)
      const rot = new Quaternion().copy(b.rotation()),
        origin = new Vector3().copy(b.translation())
      const point = pos.clone().applyQuaternion(rot).add(origin)
      const vel = new Vector3().copy(b.velocityAtPoint(point))
      const road = tire ? (this.terrain?.sample(point.x, point.z).bed ?? (site === 'water' ? -20 : 0)) : 0
      if (tire && point.y - road < y / 2) {
        const contact = this.terrain?.sample
        const N = contact
          ? new Vector3(
              contact(point.x - 0.25, point.z).bed - contact(point.x + 0.25, point.z).bed,
              0.5,
              contact(point.x, point.z - 0.25).bed - contact(point.x, point.z + 0.25).bed,
            ).normalize()
          : up
        const axle = axis.clone()
        if (pos.x > m.compiled.cg[0]) axle.applyAxisAngle(up, -input.steer * 0.32)
        axle.applyQuaternion(rot)
        const forward = axle.cross(N).normalize(),
          side = N.clone().cross(forward)
        const load = mass / this.tires
        const support = load * Math.max(0, (y / 2 - point.y + road) * 1100 - vel.dot(N) * 40)
        const r = y / 2,
          I = group.inertia,
          id = group.id
        const speed = vel.dot(forward)
        if (input.brake) m.state.omega[id] *= 0.5
        // Equal and opposite wheel/ground impulse, limited by normal force.
        const slip = sign * m.state.omega[id] * r - speed
        const drive = slip / (step * (1 / load + (r * r) / I))
        const grip = forward
          .clone()
          .multiplyScalar(drive - load * 0.14 * clamp(speed))
          .addScaledVector(side, -vel.dot(side) * load * 22)
        grip.clampLength(0, 0.84 * support)
        const rolling = forward
        m.state.omega[id] -= (sign * step * r * grip.dot(rolling)) / I
        point.y = road
        b.addForceAtPoint(grip.addScaledVector(N, support), point, true)
      }
      if (disc) {
        const w = m.state.omega[group.id] * sign
        const direction = axis.clone()
        if (Math.abs(direction.y) > 0.8) {
          direction.applyAxisAngle(new Vector3(0, 0, 1), -0.12 * input.pitch)
          direction.applyAxisAngle(new Vector3(1, 0, 0), 0.12 * input.steer)
        } else if (site === 'water') direction.applyAxisAngle(up, input.steer * 0.35)
        direction.applyQuaternion(rot)
        // Reversible fan approximation. Disc loading takes energy out of the shaft.
        const n = Math.abs(w) / (2 * Math.PI)
        const advance = E.clamp(1 - (Math.sign(w) * vel.dot(direction)) / (0.9 * n * y + 0.01), 0, 1.2)
        const thrust = 0.105 * rho * n * n * y ** 4 * advance * Math.sign(w)
        const torque = 0.011 * rho * n * n * y ** 5
        m.state.omega[group.id] *= Math.max(0, 1 - (step * torque) / (Math.abs(w) * group.inertia + 1e-9))
        b.addForceAtPoint(direction.multiplyScalar(thrust), point, true)
      }
      if (p.spec.type === 'sheet-plate') {
        const aft = pos.x < m.compiled.cg[0] - 0.2
        const deflection = aft ? (Math.abs(normal.y) > 0.6 ? input.pitch : input.steer) * 0.18 : 0
        // Resolve each half-wing separately so roll changes its local incidence.
        const horizontal = Math.abs(normal.y) > 0.6
        const span = new Vector3().crossVectors(axis, normal).applyQuaternion(rot)
        for (const side of [-1, 1]) {
          const at = point.clone().addScaledVector(span, side * z * 0.25)
          const flow = new Vector3().copy(b.velocityAtPoint(at))
          const angle = !aft && horizontal && z > x * 2 ? -0.07 * side * input.steer : deflection
          const N = normal
            .clone()
            .applyAxisAngle(horizontal ? new Vector3(0, 0, 1) : up, angle)
            .applyQuaternion(rot)
          const speed = flow.length()
          const alpha = -flow.dot(N) / (speed + 0.001)
          const lift = (4.8 * alpha) / (1 + 8 * alpha * alpha)
          const pressure = 0.25 * rho * speed * speed * x * z
          const force = N.multiplyScalar(pressure * lift).addScaledVector(
            flow,
            (-pressure * (0.018 + 0.05 * lift * lift)) / (speed + 0.001),
          )
          b.addForceAtPoint(force, at, true)
        }
      }
      for (const local of samples) {
        const at = local.clone().applyQuaternion(rot).add(origin)
        const waterline = this.terrain?.sample(at.x, at.z)
        if (waterline && waterline.top <= waterline.bed) continue
        const wet = E.clamp(0.5 + ((waterline?.top ?? 0) - at.y) / y, 0, 1)
        if (!wet) continue
        const water = new Vector3().copy(b.velocityAtPoint(at))
        const along = axis.clone().applyQuaternion(rot)
        const volume = (wet * x * y * z) / 4
        const drag = water.clone().addScaledVector(along, -0.94 * along.dot(water))
        drag.multiplyScalar(-volume * Math.min(4500, 1100 * water.length() + 520))
        b.addForceAtPoint(drag.addScaledVector(up, volume * 9810), at, true)
      }
    }
    this.world.step()
    const at = this.body.worldCom()
    this.distance = Math.hypot(at.x - this.initial.x, at.z - this.initial.z)
    if (
      !Number.isFinite(this.distance) ||
      Math.abs(at.y) > 5000 ||
      this.distance > (this.field ? 30000 : 4900)
    )
      throw Error('Outside the test range')
  }
  dispose() {
    this.world.free()
  }
}
