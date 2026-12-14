import * as T from 'three'
import { leadingZ, liftStruts } from '../airframe/planform'

// Rime where the pilot can see it. Ice builds where the air strikes, on forward faces: along the
// leading edge of each lift strut (in view through the side windows) for the airframe's ice, and
// as a cap over the pitot head under the left wing for the pitot's own. So when the airspeed
// needle sinks in cloud, a look out at the struts shows why.
const STRUT_EDGE = 0.036 // m ahead of the strut's centreline: its streamlined nose
const pitotHead = new T.Vector3(-2.32, 0.84, leadingZ - 0.142)

export function airframeIce(root: T.Object3D) {
  const material = new T.MeshStandardMaterial({ color: 0xe4eef4, roughness: 0.6, metalness: 0 })
  const group = new T.Group()
  group.name = 'Airframe ice'
  root.add(group)
  const geometries: T.BufferGeometry[] = []
  const strips = [-1, 1].flatMap((s) =>
    liftStruts(s).map(({ anchor, end }) => {
      const a = new T.Vector3(...anchor),
        b = new T.Vector3(...end)
      const geometry = new T.CylinderGeometry(1, 1, a.distanceTo(b) * 0.94, 8)
      geometries.push(geometry)
      const strip = new T.Mesh(geometry, material)
      strip.position.copy(a).lerp(b, 0.5)
      strip.position.z -= STRUT_EDGE
      strip.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.sub(a).normalize())
      group.add(strip)
      return strip
    }),
  )
  const capGeometry = new T.SphereGeometry(1, 10, 8)
  geometries.push(capGeometry)
  const cap = new T.Mesh(capGeometry, material)
  group.add(cap)
  /** `airframe`: the weather's airframe ice, 0..1. `pitot`: the pitot's, 0..1 (blocked past 0.5). */
  function update(airframe: number, pitot: number) {
    const thick = 0.002 + 0.012 * airframe
    for (const strip of strips) {
      strip.visible = airframe > 0.02
      strip.scale.set(thick, 1, thick)
    }
    const r = 0.007 + 0.016 * pitot
    cap.visible = pitot > 0.02
    cap.scale.set(r, r, r * 1.4)
    cap.position.set(pitotHead.x, pitotHead.y, pitotHead.z - r * 0.6)
  }
  update(0, 0)
  function dispose() {
    group.removeFromParent()
    for (const g of geometries) g.dispose()
    material.dispose()
  }
  return { update, dispose }
}
