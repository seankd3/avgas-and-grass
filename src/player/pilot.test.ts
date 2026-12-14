import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import { Xbox } from '../gamepad'
import { group } from '../shapes'
import { climbTime, inKeys, outKeys, sample, seat } from './climb'
import { finish } from './clothing'
import { flightSuit } from './pilot'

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
  const materials = { leather: finish(false), fabric: finish(true) }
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
    const tip = new T.Vector3(-0.024, 0.035, -0.102).applyQuaternion(left.quaternion).add(left.position)
    expect(tip.distanceTo(toggle.position)).toBeLessThan(1e-5)
    expect(part('Right glove').position.equals(right)).toBe(true)
    update(0.4)
    expect(left.position.equals(start)).toBe(true)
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
    const box = new T.Box3(), local = new T.Vector3()
    let clearance = Infinity
    for (const dir of ['in', 'out'] as const) {
      for (let t = 0; t < climbTime[dir]; t += 0.05) {
        camera.position.set(...sample(dir === 'out' ? exit : entry, t).p)
        rig.pose(false, { dir, t }, camera, 0.05)
        if (Math.abs(t - 1.3) < 0.02) expect(body.visible).toBe(true)
        plane.updateMatrixWorld()
        body.traverseVisible(o => {
          if (!(o instanceof T.Mesh)) return
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
          box.copy(o.geometry.boundingBox!)
          o.worldToLocal(camera.getWorldPosition(local))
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
