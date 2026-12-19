// The kneeboard strapped to the pilot's right thigh: the day's work orders and a load sheet in
// pencil. It rides with the airplane, so it is there whenever you're in the seat.
import * as T from 'three'
import type { LiveLoad } from './loadsheet'
import type { Career } from './model'
import { kneeboard as drawPad } from './paper'
import { sheet } from './office'
import { block, paint, release } from './props'
import { bake } from '../shapes'
import { lapPose, pilot } from '../cockpit/pilot'

export function kneeboard(root: T.Object3D, legs = true) {
  const g = new T.Group()
  g.name = 'career-kneeboard'
  root.add(g)
  const body = new T.Group()
  g.add(body)
  if (legs) pilot(body)
  // Masonite clipboard on the thigh, a steel clip and an elastic strap.
  const pad = new T.Group()
  lapPose(pad, 0)
  pad.translateZ(-0.021)
  g.add(pad)
  const matte = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.87 })
  const tint = (m: T.Mesh, hex: number) => {
    const c = new T.Color(hex)
    const n = m.geometry.attributes.position.count
    const buf = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      buf[i * 3] = c.r
      buf[i * 3 + 1] = c.g
      buf[i * 3 + 2] = c.b
    }
    m.geometry.setAttribute('color', new T.BufferAttribute(buf, 3))
    m.castShadow = false
    return m
  }
  const hardware = new T.Group()
  tint(block(hardware, matte, 0, 0, -0.004, 0.21, 0.3, 0.006), 0x6b4a2c)
  tint(block(hardware, matte, 0, -0.04, -0.012, 0.22, 0.035, 0.004), 0x222222)
  block(hardware, paint(0xb8b8b0, 0.3), 0, 0.135, 0.006, 0.11, 0.035, 0.014).castShadow = false
  bake(hardware, true)
  pad.add(hardware)
  const page = sheet(pad, 0.19, 0.273, 512, 736)
  page.mesh.position.set(0, -0.006, 0.0015)
  return {
    group: g,
    refresh(career: Career, fuelL: number, live?: LiveLoad) {
      page.draw((c) => drawPad(c, career, fuelL, live))
    },
    // The board leaves with the pilot when the seat is empty.
    seated(on: boolean) {
      body.visible = pad.visible = on
      body.matrixWorldAutoUpdate = pad.matrixWorldAutoUpdate = on
    },
    dispose() {
      release(g)
    },
  }
}
