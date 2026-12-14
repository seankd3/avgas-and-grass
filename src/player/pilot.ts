import * as T from 'three'
import type { CockpitControls, Contact } from '../cockpit/interaction'
import { pilot } from '../cockpit/pilot'
import { smooth } from '../land'
import { group } from '../shapes'
import { anchors } from './anchors'
import { arm } from './hands'
import type { Materials } from './models'

type Climb = { dir: 'in' | 'out'; t: number }

// Every point below is in the aircraft frame. The control pivots survive
// the hardware batching pass even when their original meshes do not.
export function flightSuit(aircraft: T.Object3D, controls: CockpitControls, m: Pick<Materials, 'fabric' | 'leather'>) {
  const body = group(aircraft)
  body.name = 'pilot'
  body.userData.pilot = true
  // Three stops recursive raycasts at false. Skip all clothing triangles
  // before the binocular picker tests the remaining cabin hardware.
  body.raycast = () => false
  body.visible = false
  const { lap, belt, legs } = pilot(body, m.fabric, m.leather)
  const stick = aircraft.getObjectByName('Stick')!, throttle = aircraft.getObjectByName('Throttle')!
  const limbs = legs.map(leg => {
    const name = leg.side < 0 ? 'Left' : 'Right'
    const pedal = aircraft.getObjectByName(name + ' pedal')!
    const brake = aircraft.getObjectByName(name + ' brake')!
    const hand = arm(m.leather, m.fabric, leg.side, true)
    body.add(hand.assembly)
    hand.root.name = name + ' glove'
    leg.shoe.name = name + ' boot'
    return { leg, pedal, brake, hand, elbow: new T.Vector3(), shoulder: new T.Vector3() }
  })
  const [left, right] = limbs
  const rearStrut = anchors.rods.find(rod => rod.a[0] > 0 && rod.b[2] > 0)!
  const brace = new T.Vector3(...rearStrut.a).lerp(new T.Vector3(...rearStrut.b), 0.211)
  const axis = new T.Vector3(...rearStrut.b).sub(brace).normalize()
  const across = axis.clone().cross(new T.Vector3(-0.4, 0.19, -0.1)).normalize()
  const braceRotation = new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(across, axis, across.clone().cross(axis)),
  )
  const eye = new T.Vector3(), tmp = new T.Vector3(), aim = new T.Vector3()
  const rotation = new T.Quaternion(), euler = new T.Euler()
  let reach: { target: Contact; time: number; hand?: typeof left.hand } | undefined
  controls.onReach = target => { reach = { target, time: 0 } }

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
      shoulder.set(side * 0.202, 0.586, 0.112)
      elbow.set(side * 0.263, 0.339, 0.067)
    }
    const r = right.hand.root, l = left.hand.root
    r.position.set(0, 0.635, -0.007).applyQuaternion(stick.quaternion).add(stick.position)
    r.rotation.set(0.04, 0.47, 0.38, 'YXZ')
    r.quaternion.premultiply(stick.quaternion)
    right.elbow.z += (r.position.z + 0.342) * 0.47
    l.position.set(0.069, 0.146, 0).add(throttle.position)
    l.rotation.set(-0.19, 0.14, -1.23, 'YXZ')
    left.elbow.z += (l.position.z + 0.25) * 0.77
    left.elbow.x = -0.29
    left.shoulder.set(-0.219, 0.564, 0.163)
  }

  function touch(dt: number) {
    if (!reach) return 0
    const { target } = reach
    reach.time += dt
    const amount = smooth(0, 0.23, reach.time) * (1 - smooth(0.32, 0.6, reach.time))
    if (reach.time >= 0.6) {
      reach = undefined
      return 0
    }
    aircraft.worldToLocal(target.part.localToWorld(aim.copy(target.center)))
    const l = left.hand.root.position, r = right.hand.root.position
    reach.hand ??= l.distanceToSquared(aim) < r.distanceToSquared(aim) ? left.hand : right.hand
    const limb = reach.hand === left.hand ? left : right
    const { root } = limb.hand
    const side = limb.leg.side
    // Follow the moving part to the end of the stroke. Approach from
    // inside the cabin so only the index contacts the panel.
    const overhead = aim.y > 0.8
    const wall = Math.abs(aim.x) > 0.26 && aim.z > -0.32
    const yaw = wall ? -side * 1.32 : -side * 0.14
    const pitch = overhead ? 1.64 : target.key === 'flaps' ? -1.26 : -0.06
    rotation.setFromEuler(euler.set(pitch, yaw, side * 0.35, 'YXZ'))
    tmp.set(side * 0.024, 0.035, -0.102).applyQuaternion(rotation)
    root.position.lerp(aim.sub(tmp), amount)
    root.position.y += 0.072 * Math.sin(Math.PI * amount)
    root.quaternion.slerp(rotation, amount)
    limb.elbow.z -= amount * 0.135
    limb.elbow.y += amount * (overhead ? 0.36 : 0.05)
    return amount
  }

  // Climbing in, the pilot faces the cabin with the left hand on
  // the aft post. The right hand finds the stick before the hip settles.
  function enter(t: number) {
    const turn = 1 - smooth(1.08, 1.98, t)
    const plant = smooth(0.36, 0.87, t)
    const stepUp = smooth(0.59, 1.14, t)
    body.visible = t > 0.36
    belt.visible = t > 2.39
    lap.position.lerp(tmp.set(eye.x + 0.13, eye.y - 0.59, eye.z), turn)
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
      aim.lerp(tmp.set(0.405, rear ? 0.46 : 0.41, rear ? anchors.door.back - 0.014 : anchors.door.front), plant)
      hand.root.position.lerp(aim, grip)
      rotation.setFromEuler(euler.set(0.16, 1.24, side * 0.27, 'YXZ'))
      hand.root.quaternion.slerp(rotation, grip)
      elbow.lerp(tmp.set(eye.x + 0.02, eye.y - 0.32, eye.z - side * 0.31), grip)
    }
  }

  // On exit the pilot faces outward. The leading foot clears the sill
  // first. The other stays planted until the hip turns.
  function leave(t: number) {
    const turn = smooth(0.32, 1.13, t), down = smooth(1.5, 2.17, t)
    const shift = smooth(0.48, 1.45, t)
    belt.visible = t < 0.32
    lap.position.lerp(tmp.set(eye.x - 0.11, eye.y - 0.54, eye.z), shift)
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
      if (first) aim.set(0.403, 0.335, anchors.door.back - 0.014)
      else aim.copy(brace)
      aim.lerp(tmp.set(eye.x + 0.16, eye.y - 0.78, eye.z + side * 0.3), release)
      hand.root.position.lerp(aim, plant)
      if (first) rotation.setFromEuler(euler.set(0.2, 0.9, 1.3, 'YXZ'))
      hand.root.quaternion.slerp(first ? rotation : braceRotation, plant)
      elbow.lerp(tmp.set(eye.x + (first ? -0.16 : 0.09), eye.y - 0.39 - 0.22 * release, eye.z + side * 0.29), plant)
    }
    body.visible = t < 2.19
  }

  return {
    pose(seated: boolean, climb: Climb | null, camera: T.Camera, dt: number) {
      body.visible = seated || !!climb
      if (!seated) reach = undefined
      if (!body.visible) return
      seatedPose()
      if (climb) {
        aircraft.worldToLocal(camera.getWorldPosition(eye))
        if (climb.dir === 'in') enter(climb.t)
        else leave(climb.t)
      }
      const point = touch(dt)
      for (const { leg, hand, elbow, shoulder } of limbs) {
        leg.pose()
        hand.dress(elbow, shoulder, hand === reach?.hand ? point : 0)
      }
    },
    dispose() {
      controls.onReach = undefined
      body.removeFromParent()
      body.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose() })
    },
  }
}
