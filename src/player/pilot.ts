import * as T from 'three'
import type { CockpitControls, Contact } from '../cockpit/interaction'
import { pilot } from '../cockpit/pilot'
import { smooth } from '../land'
import { group } from '../shapes'
import { anchors } from './anchors'
import type { Grasp } from './glove'
import { arm } from './hands'
import type { Materials } from './models'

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
  body.matrixWorldAutoUpdate = false
  const { lap, belt, legs } = pilot(body, m.fabric, m.leather)
  const stick = aircraft.getObjectByName('Stick')!, throttle = aircraft.getObjectByName('Throttle')!
  const limbs = legs.map(leg => {
    const name = leg.side < 0 ? 'Left' : 'Right'
    const pedal = aircraft.getObjectByName(name + ' pedal')!
    const brake = aircraft.getObjectByName(name + ' brake')!
    const hand = arm(m.glove, m.fabric, leg.side, true)
    body.add(hand.assembly)
    hand.root.name = name + ' glove'
    leg.shoe.name = name + ' boot'
    const rest: Grasp = leg.side < 0 ? 'ball' : 'stick'
    return { leg, pedal, brake, hand, rest, elbow: new T.Vector3(), shoulder: new T.Vector3() }
  })
  const [left, right] = limbs
  // Batch the 12 rigid fabric/leather limb meshes into 2 BatchedMeshes while
  // keeping their Group pivots intact for pose/test inspection (-10 draws in cockpit).
  type LimbBatchItem = {
    batch: T.BatchedMesh
    id: number
    owner: T.Object3D
    extra: T.Matrix4 | null
    lastVisible: boolean | undefined
    lastMatrix: Float32Array
    hasMatrix: boolean
  }
  const limbBatches: T.BatchedMesh[] = []
  const limbItems: LimbBatchItem[] = []
  {
    const byMat = new Map<T.Material, T.Mesh[]>()
    body.traverse((o) => {
      if (
        !(o instanceof T.Mesh) ||
        o instanceof T.SkinnedMesh ||
        o instanceof T.BatchedMesh ||
        (o.geometry.attributes.position as T.BufferAttribute).usage === T.DynamicDrawUsage ||
        Array.isArray(o.material)
      )
        return
      let list = byMat.get(o.material)
      if (!list) {
        list = []
        byMat.set(o.material, list)
      }
      list.push(o)
    })
    const identity = new T.Matrix4()
    for (const [mat, set] of byMat) {
      if (set.length < 2) continue
      const anyIndexed = set.some((o) => o.geometry.index !== null)
      const vertCount = set.reduce((sum, o) => sum + o.geometry.attributes.position.count, 0)
      const idxCount = anyIndexed
        ? set.reduce((sum, o) => sum + (o.geometry.index?.count ?? o.geometry.attributes.position.count), 0)
        : 0
      const batch = new T.BatchedMesh(set.length, vertCount, idxCount, mat.clone())
      batch.userData.pilot = true
      batch.castShadow = false
      batch.receiveShadow = true
      batch.frustumCulled = false
      batch.perObjectFrustumCulled = true
      batch.sortObjects = false
      batch.renderOrder = 0
      // Skip redundant _indirectTexture uploads when the visible limb set is unchanged.
      type InternalBatch = T.BatchedMesh & {
        _multiDrawCount: number
        _indirectTexture?: T.DataTexture | null
      }
      const b = batch as InternalBatch
      let lastCount = -1
      const lastIds = new Uint32Array(set.length)
      const origBeforeRender = batch.onBeforeRender
      batch.onBeforeRender = function (this: T.BatchedMesh, ...args) {
        const tex = b._indirectTexture
        const prevVersion = tex ? tex.version : 0
        origBeforeRender.apply(this, args)
        if (!tex || prevVersion === 0) {
          const count = b._multiDrawCount
          const data = b._indirectTexture?.image?.data as ArrayLike<number> | undefined
          if (data) {
            lastCount = count
            for (let k = 0; k < count; k++) lastIds[k] = data[k]
          }
          return
        }
        const count = b._multiDrawCount
        const data = tex.image.data as ArrayLike<number>
        let same = count === lastCount
        if (same) {
          for (let k = 0; k < count; k++) {
            if (data[k] !== lastIds[k]) {
              same = false
              break
            }
          }
        }
        if (same) tex.version = prevVersion
        else {
          lastCount = count
          for (let k = 0; k < count; k++) lastIds[k] = data[k]
        }
      }
      for (const src of set) {
        const owner = src.parent!
        src.updateMatrix()
        const extra = src.matrix.equals(identity) ? null : src.matrix.clone()
        const gid = batch.addGeometry(src.geometry)
        const id = batch.addInstance(gid)
        src.removeFromParent()
        src.geometry.dispose()
        limbItems.push({
          batch,
          id,
          owner,
          extra,
          lastVisible: undefined,
          lastMatrix: new Float32Array(16),
          hasMatrix: false,
        })
      }
      body.add(batch)
      limbBatches.push(batch)
    }
  }
  const syncMat = new T.Matrix4()
  function syncLimbBatches() {
    for (let i = 0; i < limbItems.length; i++) {
      const item = limbItems[i]
      let visible = true
      for (let n: T.Object3D | null = item.owner; n && n !== body; n = n.parent) {
        if (!n.visible) {
          visible = false
          break
        }
      }
      if (item.lastVisible !== visible) {
        item.batch.setVisibleAt(item.id, visible)
        item.lastVisible = visible
      }
      if (!visible) continue
      item.owner.updateMatrix()
      syncMat.copy(item.owner.matrix)
      for (let n = item.owner.parent; n && n !== body; n = n.parent) {
        n.updateMatrix()
        syncMat.premultiply(n.matrix)
      }
      if (item.extra) syncMat.multiply(item.extra)
      const e = syncMat.elements
      const last = item.lastMatrix
      let same = item.hasMatrix
      if (same) {
        for (let k = 0; k < 16; k++) {
          if (e[k] !== last[k]) {
            same = false
            break
          }
        }
      }
      if (!same) {
        item.batch.setMatrixAt(item.id, syncMat)
        last.set(e)
        item.hasMatrix = true
      }
    }
  }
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
    r.rotation.set(Math.atan2(0.031, 0.129), 0.63, 0)
    r.quaternion.premultiply(stick.quaternion)
    right.elbow.z += (r.position.z + 0.342) * 0.47
    l.position.set(0.069, 0.146, 0).add(throttle.position)
    l.rotation.set(-0.21, -0.24 + smooth(-0.14, -0.36, l.position.z) * 0.38, -1.34, 'YXZ')
    left.elbow.z += (l.position.z + 0.25) * 0.77
    left.elbow.x = -0.29
    left.shoulder.set(-0.219, 0.564, 0.163)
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
      if (first) aim.set(anchors.door.x - 0.003, 0.444, anchors.door.back)
      else aim.copy(brace)
      aim.lerp(tmp.set(eye.x + 0.16, eye.y - 0.78, eye.z + side * 0.3), release)
      hand.root.position.lerp(aim, plant)
      transfer(first ? right : left, first ? 'post' : 'strut', plant, 1 - release)
      if (first) rotation.setFromEuler(euler.set(0, -2.43, 0, 'YXZ'))
      hand.root.quaternion.slerp(first ? rotation : braceRotation, plant)
      elbow.lerp(tmp.set(eye.x + (first ? -0.16 : 0.22), eye.y - 0.39 - 0.22 * release, eye.z + side * (first ? 0.29 : 0.46)), plant)
    }
    body.visible = t < 2.19
  }

  return {
    pose(seated: boolean, climb: Climb | null, camera: T.Camera, dt: number) {
      body.visible = seated || !!climb
      body.matrixWorldAutoUpdate = body.visible
      if (!seated) reach = next = undefined
      if (!body.visible) return
      seatedPose()
      if (climb) {
        aircraft.worldToLocal(camera.getWorldPosition(eye))
        if (climb.dir === 'in') enter(climb.t)
        else leave(climb.t)
      }
      const point = touch(dt)
      for (const { leg, hand, elbow, shoulder, rest } of limbs) {
        if (!climb && (!point || hand !== reach?.hand)) hand.flex(rest)
        leg.pose()
        hand.dress(elbow, shoulder)
      }
      syncLimbBatches()
    },
    dispose() {
      controls.onReach = undefined
      body.removeFromParent()
      for (const batch of limbBatches) {
        ;(batch.material as T.Material).dispose()
        batch.dispose()
      }
      body.traverse(o => {
        if (o instanceof T.Mesh && !(o instanceof T.BatchedMesh)) o.geometry.dispose()
      })
    },
  }
}
