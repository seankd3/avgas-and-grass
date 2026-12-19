import * as T from 'three'
import { batchCasters, casterLayer } from './render/shadows'
import { bake, group } from './shapes'
import type { Plane } from './flight'
import type { Readout } from './systems'
import { ControlMotion } from './airframe/controls'
import { CockpitControls } from './cockpit/interaction'
import { cockpitInterior } from './cockpit/interior'
import { cabinLighting } from './cockpit/lighting'
import { materials } from './cockpit/materials'
import { clamshell, hangDoors } from './airframe/door'
import { exteriorFinishes } from './airframe/finish'
import { wings, ribFinish } from './airframe/wing'
import { empennage, fuselage } from './airframe/fuselage'
import { engine } from './airframe/engine'
import { batchMovingParts } from './airframe/batch'
import { anchors } from './airframe/lights'
import { gear } from './airframe/gear'
import { damageView } from './airframe/damage'

export function aircraft(scene: T.Scene) {
  const root = group(scene),
    body = group(root),
    cabin = materials(),
    m = exteriorFinishes(cabin)
  root.userData.aircraft = true
  const tape = ribFinish(m)
  const motion = new ControlMotion()
  const wingsBody = group(body),
    fuselageBody = group(body),
    tailBody = group(body),
    engineBody = group(body),
    gearBody = group(body),
    lining = group(body)
  const wingsPose = wings(wingsBody, root, m, tape)
  const doors = clamshell(root)
  fuselage(fuselageBody, m, doors)
  const tail = empennage(tailBody, root, m, tape)
  const prop = engine(engineBody, root, m)
  const tires = gear(gearBody, root, m, tail.rudder)
  const cockpitControls = new CockpitControls()
  const beforeInterior = root.children.length
  const instruments = cockpitInterior(root, lining, cabin, cockpitControls)
  for (let i = beforeInterior; i < root.children.length; i++) {
    root.children[i].userData.interior = true
  }
  hangDoors(lining, doors, cabin)
  // Bake each structural sub-region (and each wing) separately and hoist into
  // body so batchMovingParts keeps the same BatchedMesh draw calls while
  // perObjectFrustumCulled culls the tail, offscreen wing, and gear.
  // Static meshes that batchMovingParts skips (transparent, alphaTest, or
  // custom shadowSide) merge into one shared group so they never add draw calls.
  body.updateMatrixWorld(true)
  const sharedBody = group(body)
  const regions = [...wingsBody.children, fuselageBody, tailBody, engineBody, gearBody, lining]
  for (const part of regions) {
    const unbatchable: T.Mesh[] = []
    part.traverse((o) => {
      if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh || Array.isArray(o.material)) return
      const mat = o.material as T.Material
      if (mat.transparent || mat.alphaTest || mat.shadowSide !== null) unbatchable.push(o)
    })
    for (const o of unbatchable) sharedBody.attach(o)
  }
  for (const part of [...regions, sharedBody]) {
    bake(part as T.Group, true)
    const interiorPart = part === lining
    for (const child of [...part.children]) {
      if (interiorPart) child.userData.interior = true
      else child.renderOrder = 0.5
      child.matrixAutoUpdate = false
      body.add(child)
    }
    part.removeFromParent()
  }
  body.matrixAutoUpdate = false
  wingsBody.removeFromParent()
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    // Keep tiny hardware out of the shadow pass. Glass has a baked environment reflection.
    if (o.material.transparent) o.receiveShadow = false
    const triVerts = o.geometry.index?.count ?? o.geometry.attributes.position.count
    if (o.material.transparent || triVerts < 750) o.castShadow = false
  })
  batchCasters(body)
  // Collect the baked static opaque airframe meshes before batchMovingParts
  // detaches shared-material pieces, so cockpit Early-Z pre-masking covers the
  // full opaque cabin/cowling shell and tracks damageView dents/repairs.
  const occluderSources: T.Mesh[] = []
  for (const o of body.children) {
    if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh || o.layers.isEnabled(casterLayer)) continue
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    if (
      mats.every(
        (mat) =>
          mat &&
          mat.visible &&
          !mat.transparent &&
          mat.alphaTest <= 0 &&
          mat.opacity >= 0.99 &&
          mat.blending === T.NormalBlending &&
          mat.depthWrite !== false &&
          mat.colorWrite !== false &&
          !(mat as T.MeshPhysicalMaterial).transmission,
      )
    ) {
      occluderSources.push(o)
    }
  }
  // The damage view takes the skin as built, before the moving-parts batch copies it.
  const wreckage = damageView(root, body, m)
  const updateBatches = batchMovingParts(root, body)
  let occluderVersion = 0
  wreckage.batches = {
    reshape(mesh: T.Mesh) {
      updateBatches.reshape(mesh)
      occluderVersion++
    },
  }
  root.userData.cockpitOccluder = {
    get version() {
      return occluderVersion
    },
    build(): { front: Float32Array; double: Float32Array } {
      const pack = (sources: T.Mesh[]) => {
        let total = 0
        for (const src of sources) {
          const pos = src.geometry.getAttribute('position')
          if (!pos || pos.count < 3) continue
          total += (src.geometry.index ? src.geometry.index.count : pos.count) * 3
        }
        const out = new Float32Array(total)
        let off = 0
        for (const src of sources) {
          const g = src.geometry
          const pos = g.getAttribute('position')
          if (!pos || pos.count < 3) continue
          if (!g.index && pos.array instanceof Float32Array && pos.itemSize === 3) {
            out.set(pos.array, off)
            off += pos.array.length
          } else {
            const idx = g.index
            const count = idx ? idx.count : pos.count
            for (let i = 0; i < count; i++) {
              const vi = idx ? idx.getX(i) : i
              out[off++] = pos.getX(vi)
              out[off++] = pos.getY(vi)
              out[off++] = pos.getZ(vi)
            }
          }
        }
        return out
      }
      const front: T.Mesh[] = []
      const double: T.Mesh[] = []
      for (const src of occluderSources) {
        const mats = Array.isArray(src.material) ? src.material : [src.material]
        if (mats.some((mat) => mat.side === T.DoubleSide)) double.push(src)
        else front.push(src)
      }
      return { front: pack(front), double: pack(double) }
    },
  }
  function place(p: Plane) {
    // The flight model now places the airplane physically on its wheels, so no ground offset here.
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
  }
  let posedInterior = false
  // `systems` is this run's readout, passed every frame: the airplane model outlives a code swap
  // of main.ts, and a readout kept from an earlier run would freeze the prop and the gauges.
  function pose(p: Plane, systems: Readout, dt: number, flying: boolean, cockpit: boolean) {
    place(p)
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
  return { illuminate: cabinLighting(root, cabin.glass), root, place, pose, cockpitControls, anchors, ...doors }
}
