import * as T from 'three'
import { batchCasters } from './render/shadows'
import { bake, group } from './shapes'
import type { Plane } from './flight'
import type { Readout } from './systems'
import { ControlMotion } from './airframe/controls'
import { CockpitControls } from './cockpit/interaction'
import { cockpitInterior } from './cockpit/interior'
import { cabinLighting } from './cockpit/lighting'
import { cabinShade } from './cockpit/shade'
import { materials } from './cockpit/materials'
import { clamshell, hangDoors } from './airframe/door'
import { exteriorFinishes } from './airframe/finish'
import { wings, ribFinish } from './airframe/wing'
import { empennage, fuselage } from './airframe/fuselage'
import { engine } from './airframe/engine'
import { batchMovingParts } from './airframe/batch'
import { anchors } from './airframe/lights'
import { gear } from './airframe/gear'
import { floats } from './airframe/floats'
import { skis } from './airframe/skis'
import { damageView } from './airframe/damage'

export function aircraft(scene: T.Scene) {
  const root = group(scene),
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
  const tires = gear(body, root, m, tail.rudder)
  // Build floats and skis lazily on first equip instead of on Tundra-tire boot.
  let hulls: ReturnType<typeof floats> | undefined
  let planks: ReturnType<typeof skis> | undefined
  const ensureShadeAttr = (obj: T.Object3D) => {
    obj.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      if (o.material.transparent) o.receiveShadow = false
      if (o.material.transparent || o.geometry.attributes.position.count < 750) o.castShadow = false
      if (!o.geometry.attributes.shade && o.geometry.attributes.position) {
        o.geometry.setAttribute('shade', new T.BufferAttribute(new Uint8Array(o.geometry.attributes.position.count), 1, true))
      }
    })
  }
  const cockpitControls = new CockpitControls()
  const lining = group(body)
  const beforeInterior = root.children.length
  const instruments = cockpitInterior(root, lining, cabin, cockpitControls)
  for (let i = beforeInterior; i < root.children.length; i++) {
    root.children[i].userData.interior = true
  }
  hangDoors(lining, doors, cabin)
  bake(body, true)
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    // Keep tiny hardware out of the shadow pass. Glass has a baked environment reflection.
    if (o.material.transparent) o.receiveShadow = false
    if (o.material.transparent || o.geometry.attributes.position.count < 750) o.castShadow = false
  })
  batchCasters(body)
  // The damage view takes the skin as built, before the moving-parts batch copies it.
  const wreckage = damageView(root, body, m)
  cabinShade(root, body, (mesh) => updateBatches.reshape(mesh))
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
  // `turning`: the propeller shows its speed, as it does with the pilot out beside a running engine.
  function pose(p: Plane, systems: Readout, dt: number, flying: boolean, cockpit: boolean, turning = flying) {
    place(p)
    prop(dt, turning ? systems.rpm : 0, cockpit)
    // A paused view still refreshes gauges and hardware.
    if (dt > 0) {
      motion.update(p, dt, flying, cockpitControls.state.flaps)
      wingsPose(motion)
      tail.pose(motion)
    }
    tires(p, cockpit)
    if (p.floats && !hulls) {
      const before = root.children.length
      hulls = floats(root, m)
      for (let i = before; i < root.children.length; i++) ensureShadeAttr(root.children[i])
    }
    hulls?.(p)
    if (p.skis && !planks) {
      const before = root.children.length
      planks = skis(root, m)
      for (let i = before; i < root.children.length; i++) ensureShadeAttr(root.children[i])
    }
    planks?.(p)
    wreckage.update(p, dt)
    if (cockpit || !posedInterior) {
      instruments(p, motion, systems)
      posedInterior = true
    }
    updateBatches(cockpit)
  }
  return { illuminate: cabinLighting(root, cabin.glass), root, place, pose, cockpitControls, anchors, ...doors }
}
