import * as T from 'three'
import { batchCasters } from './render/shadows'
import { bake, group } from './shapes'
import type { Plane } from './flight'
import { ControlMotion } from './airframe/controls'
import { CockpitControls } from './cockpit/interaction'
import { cockpitInterior } from './cockpit/interior'
import { materials } from './cockpit/materials'
import { wings, ribFinish } from './airframe/wing'
import { empennage, fuselage } from './airframe/fuselage'
import { engine } from './airframe/engine'
import { gear } from './airframe/gear'

export function aircraft(scene: T.Scene) {
  const root = group(scene),
    body = group(root),
    m = materials()
  const tape = ribFinish(m)
  const motion = new ControlMotion()
  const wingsPose = wings(body, root, m, tape)
  fuselage(body, m)
  const tailPose = empennage(body, root, m, tape)
  const prop = engine(body, root, m)
  const tires = gear(body, root, m)
  const cockpitControls = new CockpitControls()
  const instruments = cockpitInterior(root, body, m, cockpitControls)
  bake(body, true)
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    // Keep tiny hardware out of the shadow pass. Glass has a baked environment reflection.
    if (o.material.transparent) o.receiveShadow = false
    if (o.material.transparent || o.geometry.attributes.position.count < 750) o.castShadow = false
  })
  batchCasters(body)
  function place(p: Plane) {
    // The flight model now places the airplane physically on its wheels, so no ground offset here.
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
  }
  function pose(p: Plane, dt: number, flying: boolean, cockpit: boolean) {
    place(p)
    tires(p, cockpit)
    prop(dt, flying, cockpit, p.throttle)
    // A paused view still refreshes gauges and hardware.
    if (dt > 0) {
      motion.update(p, dt, flying, cockpitControls.state.flaps)
      wingsPose(motion)
      tailPose(motion)
    }
    instruments(p, flying, motion)
  }
  return { root, place, pose, cockpitControls }
}
