import R from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import * as E from '../engineering'
import { chassis } from './chassis'
import { ground, type Field } from './ground'
import type { Course } from './design'
import { hullPoints } from './sawn'

export type Input = { power: boolean; steer: number; pitch: number; brake: boolean; valve?: number }
export const step = 1 / 120
const up = new Vector3(0, 1, 0)
const axisX = new Vector3(1, 0, 0)
const axisZ = new Vector3(0, 0, 1)
const v = (a: E.Vec3) => new Vector3(...a)
const clamp = (x: number) => E.clamp(x, -1, 1)
function size(s: E.Shape): E.Vec3 {
  return s.kind === 'box' ? s.size : [s.length, s.radius * 2, s.radius * 2]
}
// Scratch temporaries reused across 120 Hz physics ticks to avoid per-step allocations.
const sRot = new Quaternion()
const sOrigin = new Vector3()
const sPoint = new Vector3()
const sVel = new Vector3()
const sNormal = new Vector3()
const sAxle = new Vector3()
const sForward = new Vector3()
const sSide = new Vector3()
const sGrip = new Vector3()
const sDir = new Vector3()
const sSpanLocal = new Vector3()
const sSpan = new Vector3()
const sAt = new Vector3()
const sFlow = new Vector3()
const sLiftN = new Vector3()
const sForce = new Vector3()
const sAlong = new Vector3()
const sDrag = new Vector3()

export class Trial {
  world = new R.World({ x: 0, y: -E.STANDARD_GRAVITY, z: 0 })
  readonly rig
  readonly body
  readonly terrain: ReturnType<typeof ground> | undefined
  distance = 0
  private readonly points
  private readonly bodyTires = new Map<R.RigidBody, number>()
  private readonly rootCgX: number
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
          // Cuts move the balance point, not the stock's own frame, which its shape is drawn in.
          const cut = !!p.spec.cuts && p.spec.com.some((v) => v !== 0)
          const plate = p.spec.type === 'sheet-plate'
          const hull = p.spec.cuts && hullPoints(p.spec)
          const center = cut || plate || hull ? p.pose.position : p.com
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
            (hull && R.ColliderDesc.convexHull(hull)) || (spec.shape.kind === 'box'
              ? R.ColliderDesc.cuboid(x / 2, y / 2, z / 2)
              : R.ColliderDesc.cylinder(x / 2, y / 2))
          const cq = q.clone()
          if (spec.shape.kind === 'cylinder' && !hull)
            cq.multiply(new Quaternion().setFromAxisAngle(axisZ, Math.PI / 2))
          desc
            .setTranslation(...center)
            .setRotation(cq)
            .setSensor(tire || disc)
          if (cut || plate || hull) {
            // Plates are cut through their faces and beams across their depth, so one axis stays
            // principal (Y or Z): diagonalise the plane of the cuts and turn about that axis.
            const [xx, xy, xz, , yy, , , , zz] = spec.inertia
            const [other, off, about] = plate ? [zz, xz, up] : [yy, -xy, axisZ]
            const mean = (xx + other) / 2,
              spread = Math.hypot((xx - other) / 2, off)
            const axes = new Quaternion().setFromAxisAngle(about, -Math.atan2(2 * off, xx - other) / 2)
            desc.setMassProperties(
              p.massKg,
              v(spec.com),
              plate ? { x: mean + spread, y: yy, z: mean - spread } : { x: mean + spread, y: mean - spread, z: zz },
              axes,
            )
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
          // Open hollow tubing displaces only its solid wall volume, not enclosed air.
          const displacedVolume = spec.type === 'square-tube' && spec.section ? spec.section.areaM2 * x : x * y * z
          const aeroPlate = plate && y <= 0.01
          return { p, pos, axis, normal, group, sign, tire, disc, aeroPlate, x, y, z, displacedVolume, samples }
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
      }
      this.rootCgX = this.body.localCom().x
      for (const pt of this.points) {
        if (!pt.tire) continue
        const b = this.rig.of(pt.p.path)
        this.bodyTires.set(b, (this.bodyTires.get(b) ?? 0) + 1)
      }
      for (const b of this.rig.bodies) {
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
    const rho = E.airDensity(env.ambientTempC ?? 15)
    for (const { p, pos, normal, axis, group, sign, x, y, z, displacedVolume, samples, tire, disc, aeroPlate } of this.points) {
      const b = this.rig.of(p.path)
      sRot.copy(b.rotation())
      sOrigin.copy(b.translation())
      sPoint.copy(pos).applyQuaternion(sRot).add(sOrigin)
      sVel.copy(b.velocityAtPoint(sPoint))
      const road = tire ? (this.terrain?.sample(sPoint.x, sPoint.z).bed ?? (site === 'water' ? -20 : 0)) : 0
      if (tire && sPoint.y - road < y / 2) {
        const contact = this.terrain?.sample
        if (contact) {
          sNormal
            .set(
              contact(sPoint.x - 0.25, sPoint.z).bed - contact(sPoint.x + 0.25, sPoint.z).bed,
              0.5,
              contact(sPoint.x, sPoint.z - 0.25).bed - contact(sPoint.x, sPoint.z + 0.25).bed,
            )
            .normalize()
        } else sNormal.copy(up)
        sAxle.copy(axis)
        if (b === this.body && pos.x > this.rootCgX) sAxle.applyAxisAngle(up, -input.steer * 0.32)
        sAxle.applyQuaternion(sRot)
        sForward.crossVectors(sAxle, sNormal).normalize()
        sSide.crossVectors(sNormal, sForward)
        const load = b.mass() / (this.bodyTires.get(b) ?? 1)
        const support = load * Math.max(0, (y / 2 - sPoint.y + road) * 1100 - sVel.dot(sNormal) * 40)
        const r = y / 2,
          I = group.inertia,
          id = group.id
        const speed = sVel.dot(sForward)
        if (input.brake) {
          const brakeDecel = (load * E.STANDARD_GRAVITY * r * 1.2 * step) / I
          const w0 = m.state.omega[id]
          m.state.omega[id] = Math.abs(w0) <= brakeDecel ? 0 : w0 - Math.sign(w0) * brakeDecel
        }
        // Equal and opposite wheel/ground impulse, limited by normal force.
        const slip = sign * m.state.omega[id] * r - speed
        const drive = slip / (step * (1 / load + (r * r) / I))
        sGrip
          .copy(sForward)
          .multiplyScalar(drive - load * 0.14 * clamp(speed))
          .addScaledVector(sSide, -sVel.dot(sSide) * load * 22)
        sGrip.clampLength(0, 0.84 * support)
        m.state.omega[id] -= (sign * step * r * sGrip.dot(sForward)) / I
        sPoint.y = road
        b.addForceAtPoint(sGrip.addScaledVector(sNormal, support), sPoint, true)
      }
      if (disc) {
        const w = m.state.omega[group.id] * sign
        sDir.copy(axis)
        if (Math.abs(sDir.y) > 0.8) {
          sDir.applyAxisAngle(axisZ, -0.12 * input.pitch)
          sDir.applyAxisAngle(axisX, 0.12 * input.steer)
        } else if (site === 'water') sDir.applyAxisAngle(up, input.steer * 0.35)
        sDir.applyQuaternion(sRot)
        // Reversible fan approximation. Disc loading takes energy out of the shaft.
        const n = Math.abs(w) / (2 * Math.PI)
        const advance = E.clamp(1 - (Math.sign(w) * sVel.dot(sDir)) / (0.9 * n * y + 0.01), 0, 1.2)
        const thrust = 0.105 * rho * n * n * y ** 4 * advance * Math.sign(w)
        const torque = 0.011 * rho * n * n * y ** 5
        m.state.omega[group.id] *= Math.max(0, 1 - (step * torque) / (Math.abs(w) * group.inertia + 1e-9))
        b.addForceAtPoint(sDir.multiplyScalar(thrust), sPoint, true)
      }
      if (aeroPlate) {
        const aft = pos.x < m.compiled.cg[0] - 0.2
        const horizontal = Math.abs(normal.y) > 0.6
        const deflection = aft ? (horizontal ? input.pitch : input.steer) * 0.18 : 0
        // Resolve each half-wing separately so roll changes its local incidence.
        sSpanLocal.crossVectors(axis, normal).normalize()
        sSpan.copy(sSpanLocal).applyQuaternion(sRot)
        for (const side of [-1, 1]) {
          sAt.copy(sPoint).addScaledVector(sSpan, side * z * 0.25)
          sFlow.copy(b.velocityAtPoint(sAt))
          const angle = !aft && horizontal && z > x * 2 ? -0.07 * side * input.steer : deflection
          sLiftN
            .copy(normal)
            .applyAxisAngle(horizontal ? axisZ : up, angle)
            .applyQuaternion(sRot)
          const speed = sFlow.length()
          const alpha = -sFlow.dot(sLiftN) / (speed + 0.001)
          const lift = (4.8 * alpha) / (1 + 8 * alpha * alpha)
          const pressure = 0.25 * rho * speed * speed * x * z
          sForce
            .copy(sLiftN)
            .multiplyScalar(pressure * lift)
            .addScaledVector(sFlow, (-pressure * (0.018 + 0.05 * lift * lift)) / (speed + 0.001))
          b.addForceAtPoint(sForce, sAt, true)
        }
      }
      for (const local of samples) {
        sAt.copy(local).applyQuaternion(sRot).add(sOrigin)
        const waterline = this.terrain?.sample(sAt.x, sAt.z)
        if (waterline && waterline.top <= waterline.bed) continue
        const wet = E.clamp(0.5 + ((waterline?.top ?? 0) - sAt.y) / y, 0, 1)
        if (!wet) continue
        sFlow.copy(b.velocityAtPoint(sAt))
        sAlong.copy(axis).applyQuaternion(sRot)
        const volume = (wet * displacedVolume) / 4
        sDrag.copy(sFlow).addScaledVector(sAlong, -0.94 * sAlong.dot(sFlow))
        sDrag.multiplyScalar(-volume * Math.min(4500, 1100 * sFlow.length() + 520))
        b.addForceAtPoint(sDrag.addScaledVector(up, volume * 9810), sAt, true)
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
