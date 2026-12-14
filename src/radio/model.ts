import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bake, mesh } from '../shapes'
import { dye } from '../player/clothing'
import { arm } from '../player/hands'
import { display } from './display'

// Millimetres, face towards +Z. The radio borrows the pilot's material. Sample
// a plain patch between seams for the pebble grain on the injection moulding.
export type Finishes = { glove: T.MeshStandardMaterial; env: T.Texture }
export function transceiver(mats: Finishes) {
  const finish = mats.glove.clone()
  finish.fog = false
  finish.envMap = mats.env
  finish.envMapIntensity = 0.48
  const shell = new T.Group()
  const rubber = 0x34383b, graphite = 0x51575e, seam = 0x101316, alloy = 0x969897, amber = 0xff8529
  let vertices = 0
  function part(g: T.BufferGeometry, color: number, x: number, y: number, z: number) {
    // bake() expands indexed geometry in attachment order.
    vertices += g.index?.count ?? g.attributes.position.count
    const uv = g.attributes.uv, normal = g.attributes.normal
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, 0.04 + uv.getX(i) * 0.18, 0.72 + uv.getY(i) * 0.23)
    return dye(mesh(shell, g, finish, x, y, z), color, i => 0.94 + 0.2 * normal.getY(i))
  }
  function block(color: number, x: number, y: number, z: number, w: number, h: number, d: number, r = 0) {
    return part(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), color, x, y, z)
  }
  function round(color: number, x: number, y: number, z: number, radius: number, h: number, top = radius) {
    return part(new T.CylinderGeometry(top, radius, h, 16), color, x, y, z)
  }
  // Sill bracket and retaining ears precede the body in the draw range.
  block(alloy, 13, -106, -90, 24, 25, 124, 3).rotation.set(-0.42, -0.24, 0)
  block(graphite, 0, -45, -39, 55, 104, 10, 4)
  block(alloy, 0, -92, -10, 98, 6, 66, 2)
  for (const x of [-46, 46]) {
    block(graphite, x, -68, -8, 6, 48, 62, 2)
    block(rubber, x * 0.9, -70, 24, 15, 32, 6, 2)
    round(alloy, x * 0.9, -70, 27, 3, 2).rotation.x = Math.PI / 2
  }
  const bracket = vertices
  block(rubber, 0, 0, -3, 86, 172, 39, 7)
  block(seam, 0, 0, 12, 85, 170, 12, 5)
  block(graphite, 0, 1, 16, 84, 167, 13, 5)
  block(rubber, 0, -69, 0, 87, 37, 47, 6)
  block(seam, 0, -52, 0, 86, 2, 46)
  // Recessed lens, gasket, lamp collar, slotted case screws.
  block(rubber, 0, 44, 22, 81, 51, 7, 3)
  block(seam, 0, 44, 24.6, 76, 44, 2)
  round(seam, 32, 74, 22, 3.8, 3).rotation.x = Math.PI / 2
  for (const x of [-34, 34]) {
    round(alloy, x, -43, 22, 2.7, 2).rotation.x = Math.PI / 2
    block(seam, x, -43, 23.1, 4, 0.8, 0.3).rotation.z = x / 24
    block(rubber, x, -14, 22, 7, 44, 6, 2)
  }
  // Tapered acoustic slots, rubber function keys and emergency key.
  for (let i = -4; i <= 4; i++) {
    const w = 54 - i * i * 0.95
    block(seam, 0, -24 + i * 5, 22.6, w, 2.9, 0.6)
    block(0x606469, 0, -25.6 + i * 5, 22.7, w, 0.5, 0.6)
  }
  for (const x of [-27, -9, 9, 27]) {
    block(seam, x, 8, 23, 16, 11, 3, 1.5)
    block(x === 27 ? amber : rubber, x, 8, 25, 14, 9, 4, 2)
    block(x === 27 ? rubber : alloy, x, 8, 27.1, 6, 1, 0.3)
  }
  block(alloy, 9, 8, 27.1, 1, 5, 0.3)
  // PTT paddle, raised ribs and spring steel belt clip.
  block(seam, -43, 30, 0, 7, 55, 25, 3)
  block(0x565a5d, -46, 30, 0, 6, 44, 19, 3)
  for (let i = -3; i <= 3; i++) block(rubber, -49, 30 + i * 5, 0, 2, 2, 16)
  block(rubber, 0, 41, -26, 34, 27, 12, 3)
  round(alloy, 0, 43, -30, 5, 36).rotation.z = Math.PI / 2
  block(0x54585d, 0, 1, -33, 27, 91, 5, 2)
  block(rubber, 0, -42, -30, 27, 7, 11, 2)
  // Flexible whip with a stepped strain relief and two fluted rotary knobs.
  round(alloy, -29, 86, 0, 10, 5)
  round(rubber, -29, 99, 0, 9, 23, 7)
  for (let i = 0; i < 7; i++) round(seam, -29, 91 + i * 3, 0, 9.6 - i * 0.31, 1.6)
  round(rubber, -29, 165, 0, 6.8, 110, 4.4)
  part(new T.SphereGeometry(4.4, 12, 6), rubber, -29, 220, 0)
  for (const x of [0, 28]) {
    round(seam, x, 87, 0, 12, 5)
    round(x ? amber : alloy, x, 90, 0, 10, 2)
    round(rubber, x, 100, 0, 10.5, 18)
    for (let i = 0; i < 16; i++) {
      const a = Math.PI * i / 8
      block(graphite, x + 10.5 * Math.sin(a), 100, 10.5 * Math.cos(a), 1.8, 16, 1.5).rotation.y = a
    }
    block(0xe5ddba, x, 109, 6, 2, 1, 8)
  }

  const throughBody = vertices
  const hand = arm(finish, finish, -1)
  hand.flex({
    back: 59, wristBend: 0.56,
    bend: [[8, 73, 94], [9, 75, 96], [9, 72, 92], [7, 72, 90]],
    thumb: [[46, 27, 42], [29, 28, 38], [7, 29, 39]],
  })
  hand.root.position.set(0, -0.028, -0.007)
  hand.dress(new T.Vector3(-0.19, -0.32, 0.16))
  hand.assembly.scale.setScalar(1000)
  // The glove is mirrored. Restore front winding before baking its transform.
  hand.root.traverse(o => {
    if (!(o instanceof T.Mesh)) return
    const g = o.geometry
    const indices = g.index?.array ?? Array.from({ length: g.attributes.position.count }, (_, i) => i)
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i]
      indices[i] = indices[i + 1]
      indices[i + 1] = tmp
    }
    if (!g.index) g.setIndex(indices)
  })
  shell.add(hand.assembly)
  bake(shell, true)
  const casing = shell.children[0] as T.Mesh
  casing.name = 'VHF/UHF handheld'
  casing.castShadow = false
  const lcd = display()
  shell.add(lcd.panel)
  shell.name = 'Crew radio'
  shell.scale.setScalar(0.001)
  return {
    root: shell, paint: lcd.paint,
    mount(seated: boolean, mats: Finishes) {
      // The pilot owns these textures and replaces them on a hot swap.
      finish.map = mats.glove.map
      finish.roughnessMap = mats.glove.roughnessMap
      finish.normalMap = mats.glove.normalMap
      finish.envMap = mats.env
      casing.geometry.setDrawRange(seated ? 0 : bracket, seated ? throughBody : casing.geometry.attributes.position.count - bracket)
      if (seated) {
        shell.position.set(0.307, 0.505, -0.328)
        shell.rotation.set(-0.52, -0.9, 0, 'YXZ')
      }
    },
    dispose() {
      shell.removeFromParent()
      casing.geometry.dispose()
      finish.dispose()
      lcd.dispose()
    },
  }
}
