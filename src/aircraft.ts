import * as T from 'three'
import { batchCasters } from './render/shadows'
import { bake, group } from './shapes'
import type { Plane } from './flight'
import type { Readout } from './systems'
import { ControlMotion } from './airframe/controls'
import { CockpitControls } from './cockpit/interaction'
import { cockpitInterior } from './cockpit/interior'
import { cabinLighting } from './cockpit/lighting'
import { materials } from './cockpit/materials'
import { clamshell, hangDoors } from './airframe/door'
import { exteriorFinishes, shadeJunctions } from './airframe/finish'
import { wings, ribFinish } from './airframe/wing'
import { empennage, fuselage } from './airframe/fuselage'
import { engine } from './airframe/engine'
import { batchMovingParts } from './airframe/batch'
import { anchors } from './airframe/lights'
import { getSceneWeather } from './tsl/atmosphere'
import { gear } from './airframe/gear'
import { damageView } from './airframe/damage'

export function aircraft(scene: T.Scene) {
  const root = new T.Group(),
    body = group(root),
    cabin = materials(),
    m = exteriorFinishes(cabin)
  root.userData.aircraft = true
  const tape = ribFinish(m)
  const motion = new ControlMotion()
  const wingsPose = wings(body, root, m, tape)
  const doors = clamshell(root)
  fuselage(body, m, doors)
  const tail = empennage(body, root, m, tape)
  const prop = engine(body, root, m)
  const tires = gear(body, root, m, tail.rudder, getSceneWeather(scene)?.undercarriage)
  const cockpitControls = new CockpitControls()
  const lining = group(body)
  const beforeInterior = root.children.length
  const instruments = cockpitInterior(root, lining, cabin, cockpitControls)
  for (let i = beforeInterior; i < root.children.length; i++) {
    root.children[i].userData.interior = true
  }
  hangDoors(lining, doors, cabin)
  bake(body, true)
  shadeJunctions(root, m.yellow)
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    // Keep tiny hardware out of the shadow pass. Glass has a baked environment reflection.
    if (o.material.transparent) o.receiveShadow = false
    if (o.material.transparent || o.geometry.attributes.position.count < 750) o.castShadow = false
  })
  batchCasters(body)
  // The damage view takes the skin as built, before the moving-parts batch copies it.
  const wreckage = damageView(root, body, m)
  const updateBatches = batchMovingParts(root, body)
  wreckage.batches = updateBatches
  function place(p: Plane) {
    // The flight model now places the airplane physically on its wheels, so no ground offset here.
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
  }
  let posedInterior = false
  // `systems` is this run's readout, passed every frame: the airplane model outlives a code swap
  // of main.ts, and a readout kept from an earlier run would freeze the prop and the gauges.
  function pose(
    p: Plane, systems: Readout, dt: number, flying: boolean, cockpit: boolean,
    positionRoot?: (root: T.Group) => void,
  ) {
    if (positionRoot) positionRoot(root)
    else place(p)
    prop(dt, flying ? systems.rpm : 0, cockpit)
    // A paused view still refreshes gauges and hardware.
    if (dt > 0) {
      motion.update(p, dt, flying, cockpitControls.state.flaps)
      wingsPose(motion)
      tail.pose(motion)
    }
    tires(p, cockpit)
    wreckage.update(p, dt)
    if (cockpit || !posedInterior) {
      instruments(p, motion, systems)
      posedInterior = true
    }
    updateBatches(cockpit)
  }
  // Scene observers (including sky reflections) need the final materials.
  // Three's childadded events do not bubble up from a nested group.
  const illuminate = cabinLighting(root, cabin.glass)
  scene.add(root)
  return { illuminate, root, place, pose, cockpitControls, anchors, ...doors }
}
