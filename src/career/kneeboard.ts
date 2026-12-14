// The kneeboard strapped to the pilot's right thigh: the day's work orders and a load sheet in
// pencil. It rides with the airplane, so it is there whenever you're in the seat.
import * as T from 'three'
import type { Career } from './model'
import { kneeboard as drawPad } from './paper'
import { sheet } from './office'
import { block, paint, release } from './props'

// Root-frame points: right hip, knee and ankle on the pedal bar (x right, y up, -z forward).
const hip = new T.Vector3(0.1, 0.09, 0.03),
  knee = new T.Vector3(0.13, 0.18, -0.36),
  ankle = new T.Vector3(0.149, -0.1, -0.66)

function limb(parent: T.Object3D, m: T.Material, a: T.Vector3, b: T.Vector3, r: number) {
  const len = a.distanceTo(b)
  const o = new T.Mesh(new T.CapsuleGeometry(r, len, 6, 14), m)
  o.position.copy(a).lerp(b, 0.5)
  o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize())
  parent.add(o)
  return o
}

export function kneeboard(root: T.Object3D, legs = true) {
  const g = new T.Group()
  g.name = 'career-kneeboard'
  root.add(g)
  const body = new T.Group()
  g.add(body)
  if (legs) {
    const denim = paint(0x2f3b4e, 0.95),
      boot = paint(0x3b2a1a, 0.85)
    for (const s of [-1, 1]) {
      const m = (v: T.Vector3) => new T.Vector3(v.x * s, v.y, v.z)
      limb(body, denim, m(hip), m(knee), 0.072)
      limb(body, denim, m(knee), m(ankle), 0.055)
      block(body, boot, ankle.x * s, ankle.y - 0.03, ankle.z - 0.06, 0.1, 0.09, 0.26)
    }
  }
  // Masonite clipboard on the thigh, a steel clip and an elastic strap.
  const pad = new T.Group()
  pad.position.copy(hip).lerp(knee, 0.55).add(new T.Vector3(0.005, 0.082, 0))
  pad.rotation.set(-Math.PI / 2 + Math.atan2(knee.y - hip.y, hip.z - knee.z), 0, 0)
  g.add(pad)
  block(pad, paint(0x6b4a2c, 0.85), 0, 0, -0.004, 0.21, 0.3, 0.006)
  block(pad, paint(0xb8b8b0, 0.3), 0, 0.135, 0.006, 0.11, 0.035, 0.014)
  block(pad, paint(0x222222, 0.9), 0, -0.04, -0.012, 0.22, 0.035, 0.004)
  const page = sheet(pad, 0.19, 0.273, 512, 736)
  page.mesh.position.set(0, -0.006, 0.0015)
  return {
    group: g,
    refresh(career: Career, fuelL: number) {
      page.draw((c) => drawPad(c, career, fuelL))
    },
    // The legs only belong there while someone is in the seat.
    seated(on: boolean) {
      body.visible = on
    },
    dispose() {
      release(g)
    },
  }
}
