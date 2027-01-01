import * as T from 'three'
import type { CockpitControls, Contact } from '../cockpit/interaction'
import { pilot } from '../cockpit/pilot'
import { smooth } from '../land'
import { group } from '../shapes'
import { anchors } from './anchors'
import { bolt } from './clothing'
import type { Grasp } from './glove'
import { arm } from './hands'
import type { Materials } from './models'

/** Climbing out, when this body leaves the view, and climbing in, when it comes into it, s. */
export const gone = 2.19, come = 0.36

type Climb = { dir: 'in' | 'out'; t: number }

// Every point below is in the aircraft frame. The control pivots survive
// the hardware batching pass even when their original meshes do not.
export function flightSuit(aircraft: T.Object3D, controls: CockpitControls, m: Pick<Materials, 'fabric' | 'leather' | 'glove'>) {
  const body = group(aircraft)
  body.name = 'pilot'
  body.userData.pilot = true
  // Three stops recursive raycasts at false. Skip all clothing triangles
  // before the binocular picker tests the remaining cabin hardware.
  body.raycast = () => false
  body.visible = false
  const cloth = bolt(m.fabric)
  const { lap, belt, legs, moved, bow } = pilot(body, m.fabric, m.leather, cloth)
  const stick = aircraft.getObjectByName('Stick')!, throttle = aircraft.getObjectByName('Throttle')!
  const limbs = legs.map(leg => {
    const name = leg.side < 0 ? 'Left' : 'Right'
    const pedal = aircraft.getObjectByName(name + ' pedal')!
    const brake = aircraft.getObjectByName(name + ' brake')!
    const hand = arm(m.glove, m.fabric, leg.side, cloth)
    body.add(hand.assembly)
    hand.root.name = name + ' glove'
    leg.shoe.name = name + ' boot'
    const rest: Grasp = leg.side < 0 ? 'ball' : 'stick'
    return { leg, pedal, brake, hand, rest, elbow: new T.Vector3(), shoulder: new T.Vector3() }
  })
  const [left, right] = limbs
  const rearStrut = anchors.rods.find(rod => rod.a[0] > 0 && rod.b[2] > 0)!
  const brace = new T.Vector3(...rearStrut.a).lerp(new T.Vector3(...rearStrut.b), 0.211)
  const axis = new T.Vector3(...rearStrut.b).sub(brace).normalize()
  // Same frame as rod() in wing.ts. The broad axis of its oval is local Z.
  const braceRotation = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis)
    .multiply(new T.Quaternion(1, 0, 0, 0))
  const railRotation = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, Math.PI / 2, 0))
  const eye = new T.Vector3(), tmp = new T.Vector3(), aim = new T.Vector3()
  const rotation = new T.Quaternion(), euler = new T.Euler()
  let reach: { target: Contact; time: number; hand?: typeof left.hand } | undefined
  let next: Contact | undefined
  controls.onReach = target => {
    next = undefined
    // Re-pressing a switch during withdrawal reverses the same eased arc.
    if (reach?.target === target) {
      if (reach.time > 0.32) reach.time = (0.6 - reach.time) * 0.23 / 0.28
    } else if (reach) {
      // Finish withdrawing before sending either hand to a different control.
      next = target
      reach.time = Math.max(reach.time, 0.6 - Math.min(1, reach.time / 0.23) * 0.28)
    } else reach = { target, time: 0 }
  }

  // Nobody sees down his own collar. As the head turns the body bends to stay behind it: to the far side of a
  // side window, and forward to look back, out over the shoulders
  // and clear of the flap lever.
  const bent = new T.Matrix4()
  function follow(camera: T.Camera, climb: Climb | null) {
    camera.getWorldDirection(tmp).applyQuaternion(aircraft.getWorldQuaternion(rotation).invert()).setY(0).normalize()
    // Climbing in, the seat swings under the eyes before they have come round to the front.
    if (climb?.dir === 'in') return bow(eye.x - 0.2 * tmp.x, eye.z - 0.2 * tmp.z, smooth(0.9, 1.2, climb.t) * (1 - smooth(1.9, 2.5, climb.t)))
    const [x, , z] = anchors.seat.eye, much = smooth(0.8, 1.6, Math.abs(Math.atan2(tmp.x, -tmp.z)))
    return bow(x - 0.12 * tmp.x + 0.05 * Math.max(0, tmp.z), z - 0.1 * tmp.z, much * (climb ? 1 - smooth(0, 0.5, climb.t) : 1))
  }

  function seatedPose() {
    lap.position.set(0, 0.114, 0)
    lap.rotation.y = 0
    belt.visible = true
    for (const { leg, brake, pedal, shoulder, elbow } of limbs) {
      const { shoe, side } = leg
      // Let the ball slide along the sole as the bar arcs forward. Pivot
      // about the moving heel pad, including when only one brake is down.
      const heel = shoe.position.set(-side * 0.024, 0.066, -0.083).applyQuaternion(brake.quaternion).add(brake.position)
      const bar = tmp.set(-side * 0.024, 0.158, -0.092).applyQuaternion(pedal.quaternion).add(pedal.position)
      const travel = bar.z + 0.632
      heel.z += travel * 0.45
      const dy = bar.y - heel.y, dz = heel.z - bar.z
      shoe.rotation.set(Math.atan2(dy, dz) + Math.asin(0.019 / Math.hypot(dy, dz)), 0, 0)
      leg.sit(travel)
      shoulder.set(side * 0.196, 0.515, 0.13)
      elbow.set(side * 0.263, 0.339, 0.067)
    }
    const r = right.hand.root, l = left.hand.root
    r.position.set(0, 0.635, -0.007).applyQuaternion(stick.quaternion).add(stick.position)
    r.rotation.set(Math.atan2(0.031, 0.129), 0.63, 0)
    r.quaternion.premultiply(stick.quaternion)
    right.elbow.z += (r.position.z + 0.342) * 0.47
    l.position.set(0.069, 0.146, 0).add(throttle.position)
    l.rotation.set(-0.21, -0.24 + smooth(-0.14, -0.36, l.position.z) * 0.38, -1.34, 'YXZ')
    left.elbow.z += (l.position.z + 0.25) * 0.77
    left.elbow.x = -0.29
    left.shoulder.set(-0.196, 0.513, 0.146)
  }

  // Open the hand in transit, then curl the joints as the palm settles.
  function transfer(limb: typeof left, target: Grasp, amount: number, hold = 1) {
    if (amount < 0.5) limb.hand.flex(limb.rest, 'open', smooth(0, 0.5, amount))
    else limb.hand.flex('open', target, smooth(0.5, 1, amount) * hold)
  }

  function touch(dt: number) {
    if (!reach) return 0
    const { target } = reach
    reach.time += dt
    if (controls.heldContact === target) reach.time = Math.min(reach.time, 0.23)
    const amount = smooth(0, 0.23, reach.time) * (1 - smooth(0.32, 0.6, reach.time))
    if (reach.time >= 0.6) {
      reach = next && { target: next, time: 0 }
      next = undefined
      return 0
    }
    aircraft.worldToLocal(target.part.localToWorld(aim.copy(target.center)))
    const l = left.hand.root.position, r = right.hand.root.position
    reach.hand ??= l.distanceToSquared(aim) < r.distanceToSquared(aim) ? left.hand : right.hand
    const limb = reach.hand === left.hand ? left : right
    const { root } = limb.hand
    const side = limb.leg.side
    // Track the centre of the rubber grip or the gap between opposed pads.
    const overhead = aim.y > 0.8
    const wall = Math.abs(aim.x) > 0.26 && aim.z > -0.32
    const yaw = wall ? -side * 1.32 : -side * 0.14
    if (target.key === 'flaps') {
      rotation.setFromEuler(euler.set(target.part.rotation.x - Math.PI / 2, -0.52, 0, 'XYZ'))
      tmp.set(0, 0, 0)
      transfer(limb, 'lever', amount)
    } else {
      rotation.setFromEuler(euler.set(overhead ? 1.64 : -0.19, yaw, side * 0.35, 'YXZ'))
      if (!(target.key in controls.state) && target.key !== 'trim') {
        tmp.set(side * 0.024, 0.034, -0.09).applyQuaternion(rotation)
        transfer(limb, 'point', amount)
      } else {
        tmp.set(side * 0.001, 0.035, -0.06).applyQuaternion(rotation)
        transfer(limb, 'pinch', amount)
      }
    }
    root.position.lerp(aim.sub(tmp), amount)
    root.position.y += 0.072 * Math.sin(Math.PI * amount)
    root.quaternion.slerp(rotation, amount)
    if (target.key === 'flaps') limb.elbow.lerp(tmp.set(-0.325, 0.26, 0.225), amount)
    else {
      limb.elbow.z -= amount * 0.135
      limb.elbow.y += amount * (overhead ? 0.36 : 0.05)
    }
    return amount
  }

  // Climbing in, the pilot faces the cabin with the left hand on
  // the aft post. The right hand finds the stick before the hip settles.
  function enter(t: number) {
    const turn = 1 - smooth(1.08, 1.98, t)
    const plant = smooth(0.36, 0.87, t)
    const stepUp = smooth(0.59, 1.14, t)
    body.visible = t > come
    belt.visible = t > 2.39
    lap.position.lerp(tmp.set(eye.x + 0.13, eye.y - 0.64, eye.z), turn)
    lap.rotation.y = turn * Math.PI / 2
    for (const { leg, hand, elbow, shoulder } of limbs) {
      const { side, hip, knee, shoe } = leg
      const rear = side < 0
      const step = 1 - smooth(rear ? 1.37 : 1.08, rear ? 2.1 : 1.83, t)
      hip.lerp(tmp.set(lap.position.x, lap.position.y, lap.position.z - side * 0.11), turn)
      knee.lerp(tmp.set(eye.x - 0.31, eye.y - 0.55, eye.z - side * 0.125), step)
      knee.y += 0.1 * Math.sin(Math.PI * step)
      shoe.position.lerp(tmp.set(eye.x - 0.28, -1.36 + stepUp * 1.06, eye.z - side * 0.14), step)
      shoe.position.y += 0.17 * Math.sin(Math.PI * step)
      shoe.rotation.y = step * 1.43
      shoe.rotation.x *= 1 - step
      shoulder.lerp(tmp.set(eye.x + 0.17, eye.y - 0.2, eye.z - side * 0.2), turn)
      const grip = 1 - smooth(rear ? 1.32 : 0.94, rear ? 2.18 : 1.54, t)
      aim.set(eye.x - 0.21, eye.y - 0.72, eye.z - side * 0.3)
      // The front vertical jamb ends below the sill. Take the fixed rail
      // just ahead of the split, clear of the opening lower panel.
      const { x, back, front, sill } = anchors.door
      aim.lerp(rear ? tmp.set(x - 0.003, 0.46, back) : tmp.set(x - 0.014, sill, front - 0.075), plant)
      transfer(rear ? left : right, rear ? 'post' : 'sill', grip, plant)
      hand.root.position.lerp(aim, grip)
      rotation.setFromEuler(euler.set(0, 1.78, 0, 'YXZ'))
      hand.root.quaternion.slerp(rear ? rotation : railRotation, grip)
      elbow.lerp(tmp.set(eye.x + 0.02, eye.y - 0.32, eye.z - side * 0.31), grip)
    }
  }

  // On exit the pilot faces outward. The leading foot clears the sill
  // first. The other stays planted until the hip turns.
  function leave(t: number) {
    const turn = smooth(0.32, 1.13, t), down = smooth(1.5, 2.17, t)
    const shift = smooth(0.48, 1.45, t)
    belt.visible = t < 0.32
    lap.position.lerp(tmp.set(eye.x - 0.11, eye.y - 0.61, eye.z), shift)
    lap.rotation.y = -turn * Math.PI / 2
    for (const { leg, hand, elbow, shoulder } of limbs) {
      const { side, hip, knee, shoe } = leg
      const first = side === 1
      const step = smooth(first ? 0.31 : 0.64, first ? 1.27 : 1.65, t)
      const lift = Math.sin(Math.PI * step)
      hip.lerp(tmp.set(lap.position.x, lap.position.y, lap.position.z + side * 0.11), turn)
      knee.lerp(tmp.set(eye.x + 0.32 - 0.29 * down, eye.y - 0.57 - down * 0.52, eye.z + side * 0.12), step)
      knee.y += lift * 0.122
      shoe.position.lerp(tmp.set(eye.x + (first ? 0.54 : 0.18) - 0.38 * down,
        -0.406 - 0.96 * down, eye.z + side * 0.116), step)
      shoe.position.y += lift * 0.237
      shoe.rotation.y = -step * 1.48
      shoe.rotation.x *= 1 - step
      shoulder.lerp(tmp.set(eye.x - 0.15, eye.y - 0.19, eye.z + side * 0.2), turn)

      // The trailing hand holds the jamb. The other braces against the
      // aft lift strut as the pilot ducks and transfers weight to the step.
      const plant = first ? smooth(0.05, 0.57, t) : smooth(0.46, 1.32, t)
      const release = smooth(first ? 1.25 : 1.69, first ? 1.8 : 2.18, t)
      if (first) aim.set(anchors.door.x - 0.003, 0.444, anchors.door.back)
      else aim.copy(brace)
      aim.lerp(tmp.set(eye.x + 0.16, eye.y - 0.78, eye.z + side * 0.3), release)
      hand.root.position.lerp(aim, plant)
      transfer(first ? right : left, first ? 'post' : 'strut', plant, 1 - release)
      if (first) rotation.setFromEuler(euler.set(0, -2.43, 0, 'YXZ'))
      hand.root.quaternion.slerp(first ? rotation : braceRotation, plant)
      elbow.lerp(tmp.set(eye.x + (first ? -0.16 : 0.22), eye.y - 0.39 - 0.22 * release, eye.z + side * (first ? 0.29 : 0.46)), plant)
    }
    body.visible = t < gone
  }

  // Cut the coat to the pilot at the controls.
  seatedPose()
  for (const { leg, hand, elbow, shoulder } of limbs) {
    leg.pose()
    hand.dress(elbow, shoulder, moved())
  }

  return {
    pose(seated: boolean, climb: Climb | null, camera: T.Camera, dt: number) {
      body.visible = seated || !!climb
      if (!seated) reach = next = undefined
      if (!body.visible) return
      seatedPose()
      if (climb) {
        aircraft.worldToLocal(camera.getWorldPosition(eye))
        if (climb.dir === 'in') enter(climb.t)
        else leave(climb.t)
      }
      const point = touch(dt)
      const coat = follow(camera, climb)
      bent.copy(moved()).invert().premultiply(coat)
      for (const { leg, hand, elbow, shoulder, rest } of limbs) {
        if (!climb && (!point || hand !== reach?.hand)) hand.flex(rest)
        leg.pose()
        hand.dress(elbow, shoulder.applyMatrix4(bent), coat)
      }
    },
    dispose() {
      controls.onReach = undefined
      body.removeFromParent()
      body.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose() })
      cloth.dispose()
    },
  }
}
