// The kneeboard strapped to the pilot's right thigh: the day's work orders and a load sheet in
// pencil. It rides with the airplane, so it is there whenever you're in the seat.
import * as T from 'three'
import type { LiveLoad } from './loadsheet'
import type { Career } from './model'
import { kneeboard as drawPad } from './paper'
import { sheet } from './office'
import { block, paint, release } from './props'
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
  block(pad, paint(0x6b4a2c, 0.85), 0, 0, -0.004, 0.21, 0.3, 0.006).castShadow = false
  block(pad, paint(0xb8b8b0, 0.3), 0, 0.135, 0.006, 0.11, 0.035, 0.014).castShadow = false
  block(pad, paint(0x222222, 0.9), 0, -0.04, -0.012, 0.22, 0.035, 0.004).castShadow = false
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
    },
    dispose() {
      release(g)
    },
  }
}
