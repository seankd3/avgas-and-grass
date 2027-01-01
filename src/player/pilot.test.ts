import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import { Xbox } from '../gamepad'
import { group } from '../shapes'
import { climbTime, inKeys, outKeys, sample, seat } from './climb'
import { finish } from './clothing'
import { anchors } from './anchors'
import { glove } from './glove'
import { flightSuit } from './pilot'
import { contacts, expectContact } from './contact-test'

function fixture() {
  const plane = new T.Group()
  plane.position.set(12400, 72, -15000)
  plane.rotation.set(0.17, 1.25, -0.31)
  const camera = new T.PerspectiveCamera()
  plane.add(camera)
  camera.position.set(...seat.p)
  const stick = group(plane, 0, -0.315, -0.335)
  stick.name = 'Stick'
  const throttle = group(plane, -0.34, 0.17, -0.136)
  throttle.name = 'Throttle'
  for (const side of [-1, 1]) {
    const name = side < 0 ? 'Left' : 'Right'
    group(plane, side * 0.149, -0.308, -0.54).name = name + ' pedal'
    group(plane, side * 0.149, -0.308, -0.372).name = name + ' brake'
  }
  const controls = new CockpitControls()
  const materials = { leather: finish(false), fabric: finish(true), glove: new T.MeshStandardMaterial() }
  const rig = flightSuit(plane, controls, materials)
  const part = (name: string) => plane.getObjectByName(name)!
  const update = (dt = 0) => rig.pose(true, null, camera, dt)
  update()
  return { rig, plane, camera, stick, throttle, part, update, controls }
}

describe('first-person pilot', () => {
  it('follows the drawn pivots, including independent heel pressure', () => {
    const { part, update, throttle, stick } = fixture()
    const left = part('Left boot'), right = part('Right boot')
    const heel = left.position.clone(), shoe = right.quaternion.clone()
    part('Left brake').rotation.x = -0.31
    update()
    expect(left.position.y).toBeLessThan(heel.y - 0.02)
    expect(right.quaternion.equals(shoe)).toBe(true)
    part('Right pedal').rotation.x = -0.4
    stick.rotation.set(-0.15, 0, -0.078)
    throttle.position.z -= 0.231
    update()
    expect(right.quaternion.angleTo(shoe)).toBeGreaterThan(0.1)
    expect(part('Left glove').position.z).toBeCloseTo(throttle.position.z)
    const grip = new T.Vector3(0, 0.635, -0.007).applyQuaternion(stick.quaternion).add(stick.position)
    expect(part('Right glove').position.distanceTo(grip)).toBeLessThan(1e-6)
    const shaft = group(stick, 0, 0.567, -0.023)
    shaft.rotation.x = Math.atan2(0.031, 0.129)
    expectContact(contacts(part('Right glove'), shaft, p => Math.hypot(p.x, p.z) - (0.021 + p.y * 0.003 / 0.133)))
    const knob = group(throttle, 0.069, 0.146, 0)
    expectContact(contacts(part('Left glove'), knob, p => p.length() - 0.037))
  })

  it('reaches every control and climbs in and out with arms of one length', () => {
    const { plane, part, update, camera, controls, rig, throttle } = fixture()
    const joints = () => ['Left', 'Right'].map((name) => {
      const sleeve = part(name + ' glove').parent!.children[1] as T.SkinnedMesh
      const [shoulder, elbow] = sleeve.userData.joints as T.Vector3[]
      const last = sleeve.skeleton.bones.length - 1
      const bone = (k: number) => new T.Matrix4().fromArray(sleeve.skeleton.boneMatrices!, 16 * k)
      const [upper, fore] = [bone(last - 1), bone(last)]
      return { fore, upper, shoulder: shoulder.clone().applyMatrix4(upper), end: elbow.clone().applyMatrix4(upper), start: elbow.clone().applyMatrix4(fore) }
    })
    let furthest = 0
    const check = (what: string) => {
      for (const { fore, upper, start, end } of joints()) {
        // A bone only turns, so what it carries is neither stretched nor squeezed.
        for (const move of [fore, upper]) {
          expect(move.determinant(), what).toBeGreaterThan(0.95)
          expect(move.determinant(), what).toBeLessThan(1.05)
        }
        // The upper sleeve still ends where the forearm starts.
        expect(end.distanceTo(start), what).toBeLessThan(1e-4)
      }
    }
    check('at rest')
    const shoulders = joints().map(({ shoulder }) => shoulder)
    throttle.position.z = -0.367
    update()
    check('throttle forward')
    throttle.position.z = -0.136
    // Where these really are in the cabin (cockpit/interior.ts, panel.ts), and one far corner.
    const at = { master: [-0.195, 0.35, -0.53], ENT: [-0.289, 0.586, -0.365], fuelSelector: [-0.31, 0.05, -0.54],
      trim: [-0.19, 0.955, 0.094], throttleFriction: [-0.32, 0.044, -0.2], doorLatched: [0.313, 0.242, -0.06],
      headset: [0.31, 0.78, 0.525], primer: [0.3, 0.4, -0.53] }
    for (const [key, [x, y, z]] of Object.entries(at)) {
      controls.onReach!({ key, part: group(plane, x, y, z), center: new T.Vector3() } as never)
      for (let t = 0; t < 0.6; t += 0.05) {
        update(0.05)
        check(key)
        joints().forEach(({ shoulder }, i) => (furthest = Math.max(furthest, shoulder.distanceTo(shoulders[i]))))
      }
      update(0.4)
    }
    expect(furthest).toBeLessThan(0.32) // a lean across the cabin at most
    const exit = outKeys(seat, -1.46, 1.66),
      entry = inKeys(exit.at(-1)!, -1.46, 1.66)
    for (const dir of ['in', 'out'] as const)
      for (let t = 0; t < climbTime[dir]; t += 0.05) {
        camera.position.set(...sample(dir === 'out' ? exit : entry, t).p)
        rig.pose(false, { dir, t }, camera, 0.05)
        check(dir + ' ' + t.toFixed(2))
      }
  })

  it('never pinches a sleeve or a trouser leg shut, however far the arm is wrung', () => {
    const { rig, camera, part, plane, controls } = fixture()
    const limbs: T.SkinnedMesh[] = []
    part('pilot').traverse(o => { if (o instanceof T.SkinnedMesh) limbs.push(o) })
    expect(limbs).toHaveLength(4)
    // The mean radius of every ring of cloth about its middle.
    function rings(limb: T.SkinnedMesh) {
      const { index, attributes: { position } } = limb.geometry, around = index!.getX(2) - index!.getX(0)
      return Array.from({ length: position.count / around }, (_, r) => {
        const ring = Array.from({ length: around - 1 }, (_, j) => limb.getVertexPosition(r * around + j, new T.Vector3()))
        const middle = ring.reduce((sum, v) => sum.add(v), new T.Vector3()).divideScalar(ring.length)
        return ring.reduce((sum, v) => sum + v.distanceTo(middle), 0) / ring.length
      })
    }
    const cut = limbs.map(rings)
    let least = 1
    const check = () => limbs.forEach((limb, k) => rings(limb).forEach((r, i) => { least = Math.min(least, r / cut[k][i]) }))
    for (const [x, y, z] of [[0.31, 0.78, 0.525], [-0.19, 0.955, 0.094], [0.3, 0.4, -0.53]]) {
      controls.onReach!({ key: 'primer', part: group(plane, x, y, z), center: new T.Vector3() } as never)
      for (let t = 0; t < 0.6; t += 0.1) {
        rig.pose(true, null, camera, 0.1)
        check()
      }
      rig.pose(true, null, camera, 0.4)
    }
    const exit = outKeys(seat, -1.46, 1.66), entry = inKeys(exit.at(-1)!, -1.46, 1.66)
    for (const dir of ['in', 'out'] as const) for (let t = 0; t < climbTime[dir]; t += 0.1) {
      camera.position.set(...sample(dir === 'out' ? exit : entry, t).p)
      rig.pose(false, { dir, t }, camera, 0.1)
      check()
    }
    expect(least).toBeGreaterThan(0.7)
  })

  it('keeps the neck behind the eyes whichever way they look', () => {
    const { rig, camera, part, plane } = fixture()
    const collar = part('pilot').getObjectByName('Coat')!, way = new T.Vector3()
    for (const side of [-1, 1]) for (const yaw of [1.6, 2.3, 2.75]) {
      camera.rotation.set(0, side * yaw, 0, 'YXZ')
      rig.pose(true, null, camera, 0)
      part('pilot').updateMatrixWorld(true)
      // The neck is the top of the coat before it is bent.
      const neck = collar.localToWorld(new T.Vector3(0, 0.55, 0.143))
      way.set(-Math.sin(side * yaw), 0, -Math.cos(yaw)).transformDirection(plane.matrixWorld)
      expect(neck.sub(camera.getWorldPosition(new T.Vector3())).dot(way)).toBeLessThan(0)
    }
    camera.rotation.set(0, 0, 0)
    rig.pose(true, null, camera, 0)
    expect(collar.quaternion.angleTo(new T.Quaternion())).toBeLessThan(1e-6)
  })

  it('keeps a short A tap visible after release and tracks a moving switch in aircraft space', () => {
    const { plane, part, update, camera, controls } = fixture()
    part('Throttle').position.z = -0.367
    update()
    const toggle = group(plane, -0.195, 0.35, -0.53)
    controls.bind('master', toggle, [0, 0, 0], 0.02)
    camera.lookAt(toggle.getWorldPosition(new T.Vector3()))
    controls.look(camera)
    const pad = new Xbox()
    function click(pressed: boolean) {
      pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [], buttons: [{ pressed, touched: pressed, value: +pressed }] }])
      controls.update(true, pad, 0.01)
      expect(pad.brake).toBe(false)
    }
    const left = part('Left glove'), right = part('Right glove').position.clone()
    const start = left.position.clone()
    click(true)
    click(false)
    expect(controls.state.master).toBe(false)
    toggle.position.z += 0.035
    update(0.25)
    const [index, middle, ring, little, thumb] = contacts(left, toggle, p => p.length() - 0.005)
    expectContact([index, thumb])
    expect(Math.min(middle, ring, little)).toBeGreaterThan(0.01)
    expect(part('Right glove').position.equals(right)).toBe(true)
    update(0.4)
    expect(left.position.equals(start)).toBe(true)
  })

  it('stays wrapped around a held flap lever through its stroke and a rapid second press', () => {
    const { plane, camera, controls, update, part } = fixture()
    const lever = group(plane, -0.288, 0.124, 0.132)
    lever.rotation.x = 1.15
    controls.bind('flaps', lever, [0.085, 0, -0.316], 0.065)
    const grip = group(lever, 0.085, 0, -0.316)
    camera.lookAt(grip.getWorldPosition(new T.Vector3()))
    controls.look(camera)
    expect(controls.press('key')).toBe(true)
    const left = part('Left glove')
    for (const angle of [1.15, 0.94, 0.73, 0.52]) {
      lever.rotation.x = angle
      update(0.25)
      expectContact(contacts(left, grip, p => Math.hypot(p.x, p.y) - 0.02))
    }
    controls.release('key')
    update(0.18)
    const before = left.position.clone()
    controls.press('key')
    update(0)
    expect(left.position.distanceTo(before)).toBeLessThan(1e-6)
  })

  it('withdraws smoothly when a different control is pressed mid-reach', () => {
    const { plane, controls, update, part } = fixture()
    const toggle = group(plane, -0.19, 0.35, -0.53)
    const button = group(plane, -0.29, 0.58, -0.36)
    const center = new T.Vector3()
    const left = part('Left glove')
    controls.onReach!({ key: 'master', part: toggle, center })
    update(0.17)
    const before = left.position.clone()
    controls.onReach!({ key: 'ENT', part: button, center })
    update(0)
    expect(left.position.distanceTo(before)).toBeLessThan(1e-6)
    update(0.25)
    update(0.25)
    const [index, ...others] = contacts(left, button, p => p.length())
    expect(index).toBeLessThan(0.003)
    expect(Math.min(...others)).toBeGreaterThan(0.018)
  })

  it('plants both hands on fixed hardware through the climb', () => {
    const { plane, camera, rig, part } = fixture()
    const { x, back, front, sill } = anchors.door
    const post = group(plane, x - 0.003, 0, back)
    const strut = anchors.rods.find(r => r.a[0] > 0 && r.b[2] > 0)!
    const rod = group(plane, ...strut.a)
    rod.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...strut.b).sub(rod.position).normalize())
    const postDistance = (p: T.Vector3) => Math.hypot(p.x, p.z) - 0.017
    const left = part('Left glove'), right = part('Right glove')
    rig.pose(false, { dir: 'in', t: 0.9 }, camera, 0)
    expectContact(contacts(left, post, postDistance))
    expect(right.position.z).toBeLessThan(front - 0.05)
    const rail = group(plane, 0.405, sill, front - 0.075)
    expectContact(contacts(right, rail, p => Math.min(
      Math.hypot(p.x, p.y) - 0.014,
      Math.max(Math.abs(p.x + 0.03) - 0.011, Math.abs(p.y - 0.004) - 0.003),
      Math.max(Math.abs(p.x + 0.029) - 0.0175, Math.abs(p.y + 0.014) - 0.016),
    )))
    rig.pose(false, { dir: 'out', t: 0.85 }, camera, 0)
    expectContact(contacts(right, post, postDistance))
    rig.pose(false, { dir: 'out', t: 1.4 }, camera, 0)
    expectContact(contacts(left, rod, p => Math.hypot(p.x, p.z / 1.92) - 0.0222))
  })

  it('fits the rectangular can handle around its central web and skips unchanged poses', () => {
    const { palm, flex } = glove(new T.MeshStandardMaterial())
    const can = new T.Group()
    can.add(palm)
    flex('handle')
    const mesh = palm.getObjectByName('Articulated leather') as T.Mesh
    const pos = mesh.geometry.attributes.position as T.BufferAttribute
    const version = pos.version
    flex('handle')
    expect(pos.version).toBe(version)
    expectContact(contacts(palm, can, p => Math.min(
      Math.max(Math.abs(p.x) - 0.006, Math.abs(p.z) - 0.011),
      Math.max(Math.abs(p.z) - 0.006, Math.abs(p.y) - 0.008, p.x + 0.005),
    )))
  })

  it('keeps the near plane clear on both climbs and releases the whole rig on a hot swap', () => {
    const { rig, part, camera, controls, plane } = fixture()
    const body = part('pilot')
    let meshes = 0, triangles = 0, disposed = 0
    body.traverse(o => {
      if (!(o instanceof T.Mesh)) return
      meshes++
      triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
      expect(o.userData.pilot).toBe(true)
      expect(o.castShadow).toBe(false)
      o.geometry.addEventListener('dispose', () => disposed++)
    })
    plane.updateMatrixWorld()
    const glove = part('Right glove').localToWorld(new T.Vector3(0.036, 0, 0.018))
    const eye = camera.getWorldPosition(new T.Vector3())
    const picker = new T.Raycaster(eye, glove.sub(eye).normalize())
    expect(picker.intersectObject(part('Right glove')).length).toBeGreaterThan(0)
    expect(picker.intersectObject(body)).toHaveLength(0)
    expect(meshes).toBeLessThan(40)
    expect(triangles).toBeLessThan(60000)
    const exit = outKeys(seat, -1.46, 1.66)
    const entry = inKeys(exit.at(-1)!, -1.46, 1.66)
    const box = new T.Box3(), local = new T.Vector3(), vertex = new T.Vector3()
    let clearance = Infinity
    for (const dir of ['in', 'out'] as const) {
      for (let t = 0; t < climbTime[dir]; t += 0.05) {
        camera.position.set(...sample(dir === 'out' ? exit : entry, t).p)
        rig.pose(false, { dir, t }, camera, 0.05)
        if (Math.abs(t - 1.3) < 0.02) expect(body.visible).toBe(true)
        plane.updateMatrixWorld()
        body.traverseVisible(o => {
          if (!(o instanceof T.Mesh)) return
          o.worldToLocal(camera.getWorldPosition(local))
          if (o instanceof T.SkinnedMesh) {
            // One box round a bent arm holds the eye as well, so ask the cloth itself.
            for (let i = 0; i < o.geometry.attributes.position.count; i += 7)
              clearance = Math.min(clearance, o.getVertexPosition(i, vertex).distanceTo(local))
            return
          }
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
          box.copy(o.geometry.boundingBox!)
          clearance = Math.min(clearance, box.distanceToPoint(local) * Math.min(1, o.scale.z))
        })
      }
    }
    expect(clearance).toBeGreaterThan(0.045)
    rig.pose(false, null, camera, 0.05)
    expect(body.visible).toBe(false)
    rig.dispose()
    expect(disposed).toBe(meshes)
    expect(controls.onReach).toBeUndefined()
    expect(body.parent).toBeNull()
  })
})

it('keeps the gloves behind the face of the inclined panel throughout stick travel', () => {
  const { plane, part, stick, throttle, update } = fixture()
  const panel = group(plane, 0, 0.449, -0.565)
  panel.rotation.x = -0.39
  const local = new T.Matrix4(), p = new T.Vector3()
  let gap = Infinity
  for (const roll of [-1, 0, 1]) for (const pitch of [-9, 0, 14]) {
    stick.quaternion.setFromAxisAngle(new T.Vector3(1, 0, 0), T.MathUtils.degToRad(pitch))
    stick.rotation.z = T.MathUtils.degToRad(roll * 4.5)
    throttle.position.z = -0.367
    update()
    plane.updateMatrixWorld()
    for (const name of ['Right glove', 'Left glove'])
      part(name).traverse(o => {
        if (!(o instanceof T.Mesh)) return
        local.copy(panel.matrixWorld).invert().multiply(o.matrixWorld)
        const position = o.geometry.attributes.position
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i).applyMatrix4(local)
          if (p.y >= -0.214 && p.y <= 0.066) gap = Math.min(gap, p.z)
        }
      })
  }
  expect(gap).toBeGreaterThan(0.005)
})
