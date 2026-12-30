// The kneeboard strapped to the pilot's left thigh: the day's work orders and a load sheet in
// pencil. It rides with the airplane, so it is there whenever you're in the seat.
import * as T from 'three'
import type { LiveLoad } from './loadsheet'
import type { Career } from './model'
import { kneeboard as drawPad } from './paper'
import { sheet } from './office'
import { block, paint, release } from './props'
import { lapPose, pilot } from '../cockpit/pilot'
import { rod } from '../shapes'

export function kneeboard(root: T.Object3D, legs = true) {
  const g = new T.Group()
  g.name = 'career-kneeboard'
  root.add(g)
  const body = new T.Group()
  g.add(body)
  if (legs) pilot(body)
  // Masonite clipboard on the thigh, a steel clip and an elastic strap.
  const pad = new T.Group()
  lapPose(pad, 0, -1)
  pad.translateZ(-0.009)
  g.add(pad)
  block(pad, paint(0x6b4a2c, 0.85), 0, 0, -0.004, 0.21, 0.3, 0.006).castShadow = false
  // The spring clip: a bent plate, its rolled lip on the paper and the hinge pin behind.
  const steel = paint(0xb8b8b0, 0.34)
  const plate = new T.Group()
  plate.position.set(0, 0.139, 0.0062)
  block(plate, steel, 0, 0, 0, 0.104, 0.021, 0.0016).rotation.x = 0.26
  rod(plate, steel, [-0.052, -0.0105, -0.0036], [0.052, -0.0105, -0.0036], 0.0017)
  rod(plate, steel, [-0.055, 0.009, 0.001], [0.055, 0.009, 0.001], 0.0032)
  for (const x of [-0.035, 0.035]) rod(plate, steel, [x, 0.0135, -0.007], [x, 0.0135, -0.005], 0.0036)
  pad.add(plate)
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
