import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { blend, clamp, smooth } from '../land'
import type { Coat } from '../wildlife/coat'
import { unpack } from '../wildlife/pack'
import { comb } from '../wildlife/sculpt'
import * as anatomy from './anatomy'
import type { Companion } from './behavior'
import { undercoat } from './coat'
import { Paw } from './gait'
import { joints } from './sculpture'
import packed from './skin.json'

const down = new T.Vector3(0, -1, 0)
const sides = [-1, 1]
const lengths = [0.17, 0.16, 0.095]
const delta = new T.Vector3()
/** Lays a bone of the leg from one joint to the next. */
function segment(bone: T.Bone, from: T.Vector3, to: T.Vector3, length: number) {
  bone.position.copy(from)
  delta.subVectors(to, from)
  bone.scale.y = delta.length() / length
  bone.quaternion.setFromUnitVectors(down, delta.normalize())
}

/** The trunk and legs, ready to join the rest, each point held by up to four bones. */
function hide() {
  const [{ mesh }] = unpack(Uint8Array.from(atob(packed.skin), (c) => c.charCodeAt(0))), { position, normal, color, surface, joints, weights, index, skin } = comb(mesh, 8800)
  // Hairs about the soles are trodden flat.
  for (let i = 1; i < position.length; i += 3) position[i] = Math.max(0, position[i])
  const g = new T.BufferGeometry(), n = position.length / 3, pick = (from: ArrayLike<number>, each: number, f: (v: number) => number) => Float32Array.from({ length: n * each }, (_, i) => f(from[Math.floor(i / each) * 4 + (i % each)]))
  g.setAttribute('position', new T.BufferAttribute(position, 3))
  g.setAttribute('normal', new T.BufferAttribute(pick(normal, 3, (v) => v / 127), 3))
  // Colours come as their square root, with how much of the sky reaches each point.
  g.setAttribute('color', new T.BufferAttribute(Float32Array.from({ length: n * 3 }, (_, i) => (color[Math.floor(i / 3) * 4 + (i % 3)] / 255) ** 2 * (0.45 + 0.55 * color[Math.floor(i / 3) * 4 + 3] / 255)), 3))
  g.setAttribute('surface', new T.BufferAttribute(Uint8Array.from({ length: n * 2 }, (_, i) => surface[(i >> 1) * 4 + (i & 1)]), 2, true))
  g.setAttribute('skinIndex', new T.BufferAttribute(Uint16Array.from(joints), 4))
  g.setAttribute('skinWeight', new T.BufferAttribute(pick(weights, 4, (v) => v / 255), 4))
  g.setIndex(new T.BufferAttribute(Uint16Array.from(index), 1))
  g.userData.skin = skin
  return g
}
export type Ride = { bank: number; load: number; door: boolean; perk: number }

export function dogModel() {
  // Bone matrices stay in dog space. The near cockpit pass can rebase the
  // aircraft without rebasing individual bones or losing precision on foot.
  const bones: T.Bone[] = [], parts: T.BufferGeometry[] = []
  const rig = new T.Group()
  function link(count: number) {
    const first = bones.length
    for (let i = 0; i < count; i++) {
      const bone = new T.Bone()
      bones.push(bone)
      rig.add(bone)
    }
    return first
  }
  function joint(part: Coat, links = 1) {
    const g = part.geometry(), pos = g.attributes.position
    const index = new T.BufferAttribute(new Uint16Array(pos.count * 4), 4)
    const weight = new T.BufferAttribute(new Float32Array(pos.count * 4), 4)
    const first = link(links)
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(pos.getZ(i) / 0.43) * (links - 1), k = Math.floor(t)
      index.setXY(i, first + k, first + Math.min(links - 1, k + 1))
      weight.setXY(i, 1 - (t - k), t - k)
    }
    g.setAttribute('skinIndex', index).setAttribute('skinWeight', weight)
    parts.push(g)
    return bones[first]
  }
  // The trunk and legs are one skin, sculpted standing (sculpture.ts). Their bones come in its order.
  parts.push(hide())
  const body = bones[link(1)], neck = joint(anatomy.ruff()), head = joint(anatomy.skull())
  const jaw = joint(anatomy.jaw()), ears = sides.map(() => joint(anatomy.ear()))
  head.add(jaw, ...ears)
  jaw.position.set(0, -0.052, 0.053)
  ears.forEach((ear, i) => ear.position.set(sides[i] * 0.057, 0.064, -0.013))
  const legs = [false, true].flatMap(front => sides.map(side => {
    const first = link(4), [upper, lower, ankle, paw] = bones.slice(first)
    return { front, side, upper, lower, ankle, paw, planted: false, step: new Paw() }
  }))
  const tail = bones.length
  joint(anatomy.brush(), 9)
  const coat = undercoat()
  const mesh = new T.SkinnedMesh(mergeGeometries(parts), coat.material)
  for (const part of parts) part.dispose()
  mesh.name = 'Alaskan bush dog'
  mesh.bindMode = T.DetachedBindMode
  const inverses = bones.map((_, i) => new T.Matrix4().makeTranslation(0, 0, -Math.max(0, i - tail) * 0.43 / 8))
  // Where the sculpted ones stood.
  body.position.set(0, 0.432, -0.2)
  for (const { front, side, upper, lower, ankle, paw } of legs) {
    const [hip, knee, hock, sole] = joints[front ? 1 : 0].map(([x, y, z]) => new T.Vector3(x * side, y, z))
    segment(upper, hip, knee, lengths[0])
    segment(lower, knee, hock, lengths[1])
    segment(ankle, hock, sole, lengths[2])
    paw.position.copy(sole)
  }
  bones.forEach((bone, i) => {
    if (i && !legs.some(({ upper, lower, ankle, paw }) => bone === upper || bone === lower || bone === ankle || bone === paw)) return
    bone.updateMatrix()
    inverses[i].copy(bone.matrix).invert()
  })
  mesh.bind(new T.Skeleton(bones, inverses), new T.Matrix4())
  mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.4, 0), 1.15)
  mesh.castShadow = mesh.receiveShadow = true

  const hip = new T.Vector3(), knee = new T.Vector3(), hock = new T.Vector3()
  const tip = new T.Vector3(), muzzle = new T.Vector3()

  const home = new T.Matrix4()
  let sit = 0, curl = 0, nosed = 0, gaze = 0, gape = 0, disposed = false
  function pose(b: Companion, ride: Ride, snow: number, dt: number) {
    const aboard = b.mode === 'aboard', alert = b.mode === 'alert', pastime = b.mode === 'exploring' ? b.pastime : undefined
    const sits = aboard || (b.mode === 'resting' && b.stay) || pastime === 'sit', lies = (b.mode === 'resting' && !b.stay) || pastime === 'lie'
    if (aboard) {
      mesh.position.set(0, 0, 0.479)
      mesh.rotation.set(0, Math.PI / 2, 0)
    }
    mesh.updateWorldMatrix(true, false)
    home.copy(mesh.matrixWorld).invert()
    const t = b.time, gait = clamp(b.speed / 1.4), lope = smooth(3.6, 6, b.speed)
    const shake = b.mode === 'shaking' ? Math.sin(b.age * Math.PI / 1.25) : 0
    const settle = aboard || !dt ? 1 : 1 - Math.exp(-dt * 6)
    sit = blend(sit, sits ? 1 : 0, settle)
    curl = blend(curl, lies ? 1 : 0, settle)
    nosed = blend(nosed, pastime === 'sniff' ? 1 : pastime === 'wander' ? 0.45 : 0, aboard || !dt ? 1 : 1 - Math.exp(-dt * 4))
    const breath = Math.sin(t * 2.6), lean = aboard ? clamp(ride.bank, -1, 1) * 0.043 : 0
    const bounce = gait * (0.012 + 0.023 * lope) * Math.cos(b.stride * (2 - lope))
    const pitch = -sit * 1.31 + (alert ? 0.07 : 0) + 0.16 * nosed
    const roll = aboard ? 0.12 : 0.33 * shake * Math.sin(t * 38)
    const base = aboard ? 0.068 : 0
    const seat = aboard ? 0.15 : 0.13
    body.position.set(0, base + blend(0.432 + bounce, seat, sit) - curl * 0.274, -0.2 + 0.095 * sit)
    body.rotation.set(pitch, 0, roll, 'ZXY')
    body.scale.set(1 + breath * 0.012, 1 + breath * 0.017, 1 - 0.125 * sit)
    neck.position.set(0, 0.016, 0.377 * body.scale.z).applyQuaternion(body.quaternion).add(body.position)
    neck.rotation.set(blend(0.67, 0.13, sit) + 0.77 * curl + (alert ? 0.29 : 0) + 1.25 * nosed, -curl * 1.1, lean + roll, 'YXZ')
    head.position.set(0, 0.205, 0.012).applyQuaternion(neck.quaternion).add(neck.position)
    const look = aboard ? (ride.door ? 0.56 : 0.18 + 0.47 * Math.sin(t * 0.47)) :
      alert ? 0 : pastime === 'look' || pastime === 'sit' ? 0.55 * Math.sin(t * 0.7) + 0.2 * Math.sin(t * 1.9) : 0.24 * Math.sin(t * 1.3) * (1 - curl) - curl * 2
    gaze = blend(gaze, look, settle)
    gape = blend(gape, alert || lies || b.mode === 'resting' || pastime === 'sniff' ? 0.012 : 0.105 + 0.095 * gait, settle)
    const sniff = nosed * (1.02 + 0.05 * Math.sin(8 * t))
    head.rotation.set(sniff + 0.019 * breath + 0.15 * curl + (aboard ? 0.07 * clamp(ride.load, -1, 1) : 0),
      gaze, lean + shake * 0.67 * Math.sin(t * 38 + 1.1), 'YXZ')
    jaw.rotation.x = gape * (1 + 0.39 * Math.sin(t * 11))
    const perk = alert || b.mode === 'finding' ? 1 : aboard ? ride.perk : gait
    for (let i = 0; i < 2; i++) {
      const s = sides[i]
      ears[i].rotation.set(-0.3 + 0.29 * perk - 0.67 * curl,
        s * (0.31 + (1 - perk) * 0.36 * Math.sin(3.1 * t + i * 4)), -s * (0.32 - perk * 0.18))
    }

    for (const leg of legs) {
      const { front, side, upper, lower, ankle, paw, step } = leg
      const phase = b.stride + (front ? 0 : Math.PI) + (side > 0 ? Math.PI - lope * 2.54 : 0)
      hip.set(side * (aboard ? 0.067 : front ? 0.077 : 0.081), -0.011, front ? 0.37 * body.scale.z : 0)
        .applyQuaternion(body.quaternion).add(body.position)
      const z = blend(front ? 0.183 : -0.238, front ? 0.106 : -0.013, sit)
      const x = side * (front ? 0.078 : 0.087), rest = z + curl * (front ? 0.11 : 0.141)
      if (aboard) step.place(x, rest, mesh.matrixWorld)
      else step.step(dt, b.speed, phase / (2 * Math.PI), x, rest, mesh.matrixWorld, home)
      paw.position.set(step.x, base + 0.029 + step.lift * (0.078 + 0.045 * lope), step.z)
      paw.rotation.x = 0.4 * step.lift
      leg.planted = step.down && gait > 0 && !aboard
      hock.copy(paw.position)
      hock.y += 0.087 - 0.045 * curl - (front ? 0 : sit * 0.071)
      hock.z -= (front ? 0.012 : 0.047) + (front ? 0 : 0.055 * sit)
      // The elbow folds back, the stifle forward. Solve between the planted
      // foot and shoulder instead of swinging a straight leg through the soil.
      knee.lerpVectors(hip, hock, 0.52)
      const fold = Math.sqrt(Math.max(0.001, 0.18 ** 2 - hip.distanceToSquared(hock) * 0.25))
      knee.z += (front ? -0.7 : 1) * fold
      if (!front) {
        knee.y += sit * 0.042
        knee.z -= curl * 0.075
      }
      segment(upper, hip, knee, lengths[0])
      segment(lower, knee, hock, lengths[1])
      segment(ankle, hock, paw.position, lengths[2])
    }

    tip.set(0, 0.032, -0.083).applyQuaternion(body.quaternion).add(body.position)
    const tuck = Math.max(sit, curl)
    for (let i = 0; i <= 8; i++) {
      const link = bones[tail + i], f = i / 8
      const wag = b.mode === 'finding' ? 0.58 * Math.sin(t * 12 - f * 1.6) :
        (alert ? 0.055 : 0.42) * Math.sin(t * 5.3 - f * 1.6)
      const a = blend(0.21 + 3.62 * f + (alert ? 0.49 : 0), 0.14 + 0.25 * f, tuck)
      const turn = blend(Math.PI + wag, 0.58 - 1.36 * f, tuck)
      link.position.copy(tip)
      link.rotation.set(-a, turn, 0, 'YXZ')
      tip.add(delta.set(0, 0, 0.43 / 8).applyQuaternion(link.quaternion))
    }
    rig.updateMatrixWorld()
    muzzle.set(0, -0.02, 0.216).applyMatrix4(head.matrixWorld)
    coat.exposure.set(b.wetness, aboard ? 0 : snow)
  }

  return {
    mesh, pose, legs, muzzle,
    reset() {
      sit = 1
      curl = nosed = 0
      for (const leg of legs) leg.step.x = NaN
    },
    dispose() {
      if (disposed) return
      disposed = true
      mesh.removeFromParent()
      mesh.skeleton.dispose()
      mesh.geometry.dispose()
      coat.dispose()
    },
  }
}
