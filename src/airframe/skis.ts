import * as T from 'three'
import { bake, box, group, mesh, rod } from '../shapes'
import type { Plane } from '../flight'
import type { Finishes } from '../cockpit/materials'
import { altitude, clamp, smooth } from '../land'
import { compile } from '../sim/parts/compile'
import { skis as spec } from '../sim/parts/n72ak'
import { DEG, IN } from '../sim/parts/units'
import { loft, sheet, type Point } from './skin'

type Plank = { length: number; flat: number; width: number; ahead: number; height: number; curl: number }

// One ski about its pivot: an enamelled plank with turned-up sides, bent up at the toe and a touch at
// the heel, steel runners along the bottom and stiffening ribs on top. Its bottom lies `height` under
// the pivot, which is where the flight model has the ground.
function plank(parent: T.Group, m: Finishes, { length, flat, width, ahead, height, curl }: Plank) {
  const heel = (length - flat) * 0.22, toe = length - flat - heel, thick = 0.012
  const rows = 25
  const along = (i: number) => {
    const t = i / (rows - 1)
    return ahead - length * t ** 1.35 // closer stations round the toe
  }
  const bottom = (s: number) => {
    const front = clamp((s - ahead + toe) / toe), back = clamp((ahead - length + heel - s) / heel)
    return -height + curl * front ** 2.2 + 0.1 * curl * back ** 2
  }
  // The toe rounds off in plan.
  const half = (s: number) => {
    const u = clamp((s - ahead + 0.45 * width) / (0.45 * width))
    return Math.max(0.004, (width / 2) * Math.sqrt(1 - (0.94 * u) ** 2))
  }
  const lip = 0.05 * width
  const section = (i: number): Point[] => {
    const s = along(i), y = bottom(s), w = half(s)
    return [[-w, y + lip + thick, -s], [-w, y + thick * 0.4, -s], [-w + lip, y, -s], [w - lip, y, -s], [w, y + thick * 0.4, -s], [w, y + lip + thick, -s],
      [w - 0.6 * lip, y + thick, -s], [-w + 0.6 * lip, y + thick, -s], [-w, y + lip + thick, -s]]
  }
  for (let panel = 0; panel < 8; panel++)
    loft(parent, panel > 0 && panel < 4 ? m.metal : m.yellow, rows, 2, (i, j) => [...section(i)[panel + j], i / rows, j], false)
  const [a, b, c, d, e, f, g, h] = section(rows - 1)
  sheet(parent, m.yellow, a, b, c, h)
  sheet(parent, m.yellow, h, c, d, g)
  sheet(parent, m.yellow, g, d, e, f)
  // A strip following the plank `up` over its bottom, for runners and ribs.
  const strip = (x: number, from: number, to: number, up: number, w: number, tall: number, paint: T.Material) => {
    const ring = (i: number): Point[] => {
      const s = from + ((to - from) * i) / 14, y = bottom(s) + up
      return [[x - w, y, -s], [x + w, y, -s], [x + w, y + tall, -s], [x - w, y + tall, -s], [x - w, y, -s]]
    }
    for (let side = 0; side < 4; side++) loft(parent, paint, 15, 2, (i, j) => [...ring(i)[side + j], i / 14, j], from < to)
    for (const i of [0, 14]) {
      const [p, q, r, s] = ring(i)
      if (i ? from > to : from < to) sheet(parent, paint, p, s, r, q)
      else sheet(parent, paint, p, q, r, s)
    }
  }
  for (const x of width > 0.25 ? [-0.3, 0, 0.3] : [0]) strip(x * width, ahead - 0.45 * toe, ahead - length + heel, -0.007, 0.006, 0.009, m.rim)
  for (const x of [-0.24, 0.24]) strip(x * width, ahead - 0.6 * toe, ahead - length + 0.6 * heel, thick - 0.001, 0.014, 0.016, m.yellow)
  return { bottom, thick }
}

const up = new T.Vector3(0, 1, 0)
/** A line between two moving ends, drawn once a metre long. The first `cord` of it is bungee. */
function line(root: T.Group, m: Finishes, cord = 0) {
  const part = group(root)
  rod(part, m.metal, [0, 0, 0], [0, 1, 0], 0.0032, 0.0032, 6)
  if (cord) {
    rod(part, m.seal, [0, 0.12, 0], [0, 0.12 + cord, 0], 0.011, 0.011, 8)
    for (const y of [0.12, 0.12 + cord]) rod(part, m.metal, [0, y - 0.012, 0], [0, y + 0.012, 0], 0.014, 0.014, 8)
  }
  bake(part, true)
  const span = new T.Vector3()
  return (from: T.Vector3, to: T.Vector3) => {
    part.position.copy(from)
    span.copy(to).sub(from)
    part.scale.y = span.length()
    part.quaternion.setFromUnitVectors(up, span.normalize())
  }
}

// The skis, pivoting on the axles the wheels came off (src/airframe/gear.ts poses those). In flight a
// bungee and a cable to the front of each gear vee hold the toe up against a check cable aft. On the
// ground the planks lie flat along it whatever the airplane's attitude, and the bungees stretch.
export function skis(root: T.Group, m: Finishes) {
  const gear = group(root)
  gear.name = 'Skis'
  const { tail, tailwheelRadius } = compile('Skis').gear
  const length = spec.length * IN, ahead = spec.ahead * IN, height = spec.height * IN
  const pair = ([[-1, 'Left axle'], [1, 'Right axle']] as const).map(([side, name]) => {
    const ski = group(gear), axle = root.getObjectByName(name)!
    const { bottom, thick } = plank(ski, m, { length, flat: spec.flat * IN, width: spec.width * IN, ahead, height, curl: 0.17 })
    // The pedestal: two plates in an A over a sole plate, tubes between them and the axle's bushing.
    const sole = -height + thick + 0.012
    box(ski, m.rim, 0, sole + 0.004, 0, 0.17, 0.008, 0.4)
    for (const x of [-0.055, 0.055]) {
      const plate = new T.Shape([new T.Vector2(-0.17, sole), new T.Vector2(0.17, sole), new T.Vector2(0.045, 0.035), new T.Vector2(-0.045, 0.035)])
      const hole = new T.Path().absarc(0, sole + 0.075, 0.034, 0, Math.PI * 2, true)
      plate.holes.push(hole)
      mesh(ski, new T.ExtrudeGeometry(plate, { depth: 0.005, bevelEnabled: false, curveSegments: 12 }).rotateY(Math.PI / 2), m.yellow, x - 0.0025, 0, 0)
      for (const z of [-0.14, 0.14]) rod(ski, m.metal, [x * 1.35, sole + 0.006, z], [x * 1.35, sole + 0.018, z], 0.009, 0.009, 6)
    }
    for (const z of [-0.115, 0.115]) rod(ski, m.metal, [-0.055, sole + 0.05, z], [0.055, sole + 0.05, z], 0.011, 0.011, 8)
    rod(ski, m.rim, [-0.075, 0, 0], [0.075, 0, 0], 0.03, 0.03, 18)
    // The axle's washer, castle nut and pin.
    rod(ski, m.metal, [side * 0.075, 0, 0], [side * 0.081, 0, 0], 0.032, 0.032, 18)
    rod(ski, m.metal, [side * 0.081, 0, 0], [side * 0.1, 0, 0], 0.021, 0.021, 6)
    // The eyes the lines hook to: on the toe and near the heel.
    const eyes = [ahead * 0.72, ahead - length * 0.95].map((s) => {
      const y = bottom(s) + thick
      box(ski, m.rim, 0, y + 0.004, -s, 0.05, 0.008, 0.06)
      mesh(ski, new T.TorusGeometry(0.014, 0.004, 6, 14).rotateY(Math.PI / 2), m.metal, 0, y + 0.018, -s)
      return new T.Vector3(0, y + 0.03, -s)
    })
    bake(ski, true)
    const body = [new T.Vector3(side * 0.36, -0.362, -0.827), new T.Vector3(side * 0.36, -0.362, 0.144)]
    return { side, ski, axle, eyes, body, bungee: line(gear, m, 0.34), limit: line(gear, m), check: line(gear, m) }
  })
  // The tail ski is clamped round the tailwheel, whose tread shows through a slot in it.
  const t = spec.tail, spring = root.getObjectByName('Tail spring')!
  const small = group(gear)
  plank(small, m, { length: t.length * IN, flat: t.flat * IN, width: t.width * IN, ahead: 0.55 * t.length * IN, height: tailwheelRadius + 0.004, curl: 0.075 })
  for (const x of [-0.062, 0.062]) {
    box(small, m.rim, x, -tailwheelRadius + 0.012, 0, 0.022, 0.006, 0.16)
    for (const z of [-0.05, 0.05]) rod(small, m.metal, [x, -tailwheelRadius + 0.01, z], [x, 0, 0], 0.007, 0.007, 8)
  }
  rod(small, m.metal, [-0.074, 0, 0], [0.074, 0, 0], 0.01, 0.01, 10)
  bake(small, true)
  const foot = new T.Vector3(0, tail[1] - spring.position.y, -tail[0] - spring.position.z)
  const ends = [new T.Vector3(), new T.Vector3()], world = new T.Vector3()
  // The slope along the ground under a point, rad nose up. Only drawn, so a metre either way will do.
  const slope = (p: Plane, at: T.Vector3) => {
    const sin = Math.sin(p.heading), cos = Math.cos(p.heading)
    root.localToWorld(world.copy(at))
    return Math.atan2(altitude(world.x + sin, world.z - cos) - altitude(world.x - sin, world.z + cos), 2)
  }
  return (p: Plane) => {
    gear.visible = p.skis && !p.floats
    if (!gear.visible) return
    root.updateWorldMatrix(true, false)
    const rest = p.gearRest, hung = spec.rigged * DEG
    const lean = (i: number, at: T.Vector3) => {
      const on = p.ground ? smooth(0, 0.3 * rest[i], p.gearCompression[i]) : 0
      return on ? hung + (clamp(slope(p, at) - p.pitch, -0.45, 0.25) - hung) * on : hung
    }
    pair.forEach(({ ski, axle, eyes, body, bungee, limit, check }, i) => {
      ski.position.copy(axle.position)
      ski.rotation.set(lean(i, ski.position), 0, axle.rotation.z)
      ski.updateMatrix()
      const [toe, heel] = eyes.map((eye, k) => ends[k].copy(eye).applyMatrix4(ski.matrix))
      bungee(toe, body[0])
      body[0].y += 0.03
      limit(toe, body[0])
      body[0].y -= 0.03
      check(heel, body[1])
    })
    small.position.copy(foot).applyQuaternion(spring.quaternion).add(spring.position)
    small.rotation.x = lean(2, small.position)
  }
}
