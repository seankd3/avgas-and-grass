import * as T from 'three'
import { sightZ } from '../airframe/planform'
import { TANK } from './fuel'

// The glass sight tubes at each wing root (modelled in src/cockpit/interior.ts) show
// the fuel standing in that tank. Blue 100LL, from the bottom fitting up.
const bottom = 0.832,
  span = 0.143,
  z = sightZ

export function fuelSights(root: T.Object3D) {
  const material = new T.MeshStandardMaterial({
    color: 0x2f6fd6,
    emissive: 0x0c2450,
    roughness: 0.2,
    transparent: true,
    opacity: 0.85,
    fog: false,
  })
  const geometry = new T.CylinderGeometry(0.0062, 0.0062, 1, 10)
  geometry.translate(0, 0.5, 0)
  const columns = [-1, 1].map((s) => {
    const column = new T.Mesh(geometry, material)
    column.name = (s < 0 ? 'Left' : 'Right') + ' fuel sight'
    column.position.set(s * 0.327, bottom, z)
    root.add(column)
    return column
  })
  function update(left: number, right: number) {
    for (const [i, litres] of [left, right].entries()) {
      const level = Math.min(1, Math.max(0, litres / TANK))
      columns[i].scale.y = 0.002 + span * level
      columns[i].visible = level > 0.005
    }
  }
  function dispose() {
    for (const c of columns) c.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { update, dispose }
}
