import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { hinge, loft, sheet, type Point } from './skin'
import type { ControlMotion } from './controls'
import { livery, skinUV } from './livery'
import { doorHardware, jamb, type Clamshell } from './door'
import { skinned } from './finish'
import { feather, insignia } from './tail'
import { anchors } from './lights'
import { rad } from '../flight'

const black = '#191b1c'
// Each stringer has a narrow crown and a shallow hollow on either side.
// The heel wraps around the cockpit floor before rising to the tail post.
// z, half-width, sill/upper longeron, lower longeron, spine height
const frames = [
  [-0.92, 0.403, 0.329, -0.369, 0.35],
  [jamb.front, jamb.x, 0.327, -0.383, 0.327],
  [jamb.back, jamb.x, 0.327, -0.382, 0.327],
  [0.84, 0.4, 0.346, -0.373, 1.017],
  [1.08, 0.386, 0.384, -0.364, 0.95],
  [1.36, 0.353, 0.428, -0.331, 0.868],
  [1.84, 0.309, 0.413, -0.259, 0.738],
  [2.24, 0.269, 0.392, -0.207, 0.632],
  [2.86, 0.211, 0.337, -0.134, 0.477],
  [3.5, 0.15, 0.262, -0.071, 0.335],
  [4.085, 0.079, 0.185, -0.006, 0.207],
  [4.195, 0.018, 0.155, 0.002, 0.16],
]
for (const frame of frames) {
  const [z, , sill, bottom, high] = frame
  frame[2] = T.MathUtils.lerp(
    sill,
    bottom + 0.62 * (high - bottom),
    T.MathUtils.smoothstep(z, 1.36, 2.48),
  )
}
const profile = [
  [0, -0.064],
  [0.54, -0.047],
  [0.83, -0.027],
  [0.92, -0.012],
  [0.96, 0],
  [0.979, 0.019],
  [0.987, 0.056],
  [0.992, 0.077],
  [1.004, 0.295],
  [1.011, 0.325],
  [1.013, 0.335],
  [1.011, 0.35],
  [1.008, 0.45],
  [1.012, 0.6],
  [1.02, 0.684],
  [1.021, 0.697],
  [1.019, 0.71],
  [1.002, 0.88],
  [1, 1],
]
// As the cabin narrows, the lower longerons move inboard, while
// the beltline stays full until the last two fuselage stations.
const afterbody = [
  0, 0.45, 0.638, 0.728, 0.782, 0.832, 0.858, 0.907, 0.987, 1.018, 1.022, 1.019, 1.012, 1.019,
  1.044, 1.046, 1.042, 1.005, 0.983,
]
export function skin(i: number, j: number, s: number): Point {
  const [z, w, top, bottom] = frames[i],
    [x, h] = profile[j]
  const aft = T.MathUtils.smoothstep(z, 1.08, 2.52)
  return [s * w * T.MathUtils.lerp(x, afterbody[j], aft), bottom + (top - bottom) * h, z]
}
// The shoulder and ridge behind the cabin: out from the spine, and down as a share of its drop.
const deck = [
  [0, 0],
  [0.036, 0.002],
  [0.091, 0.012],
  [0.278, 0.075],
  [0.473, 0.144],
  [0.505, 0.149],
  [0.529, 0.163],
  [0.677, 0.276],
  [0.803, 0.386],
  [0.828, 0.412],
  [0.855, 0.447],
  [0.932, 0.659],
  [0.984, 0.886],
  [1, 1],
]
function deckAt(i: number, j: number, s: number): Point {
  const [z, w, low, bottom, high] = frames[i],
    [x, h] = deck[j]
  const aft = T.MathUtils.smoothstep(z, 1.08, 2.8)
  const drop = T.MathUtils.lerp((high - low) * 0.31, (high - bottom) * 0.178, aft)
  return [s * w * x * (1 - 0.077 * aft * x ** 3), high - drop * h, z]
}
/** The turtledeck's own surface at `z` over the tray, `across` from one window rail (-1) to the other. */
export function turtledeck(z: number, across: number): [x: number, y: number] {
  let i = 3
  while (i < frames.length - 2 && frames[i + 1][0] < z) i++
  let j = 1
  while (j < deck.length - 1 && deck[j][0] < Math.abs(across)) j++
  const t = (z - frames[i][0]) / (frames[i + 1][0] - frames[i][0])
  const u = (Math.abs(across) - deck[j - 1][0]) / (deck[j][0] - deck[j - 1][0])
  const point = (k: number) => [0, 1].map((n) => T.MathUtils.lerp(deckAt(k, j - 1, Math.sign(across))[n], deckAt(k, j, Math.sign(across))[n], u))
  const a = point(i), b = point(i + 1)
  return [T.MathUtils.lerp(a[0], b[0], t), T.MathUtils.lerp(a[1], b[1], t)]
}
/** How that surface is shaded there, where its own few points share their light smoothly: what lies on it can take the same. */
export function turtledeckLight() {
  const cols = deck.length, light = loft(new T.Group(), new T.Material(), 3, cols, (i, j) => [...deckAt(i + 3, j, 1), 0, 0]).geometry.getAttribute('normal')
  const a = new T.Vector3(), b = new T.Vector3()
  return (z: number, across: number, out: T.Vector3) => {
    const i = z < frames[4][0] ? 0 : 1, t = T.MathUtils.clamp((z - frames[i + 3][0]) / (frames[i + 4][0] - frames[i + 3][0]), 0, 1)
    let j = 1
    while (j < cols - 1 && deck[j][0] < Math.abs(across)) j++
    const u = (Math.abs(across) - deck[j - 1][0]) / (deck[j][0] - deck[j - 1][0])
    const row = (k: number, to: T.Vector3) => to.fromBufferAttribute(light, k * cols + j - 1).lerp(b.fromBufferAttribute(light, k * cols + j), u)
    row(i, out).lerp(row(i + 1, a.clone()), t).normalize()
    if (across < 0) out.x *= -1
    return out
  }
}
// Half of the front frame, bottom centre round to the crown of the scuttle.
export const firewall = [
  ...profile.map((_, j) => skin(0, j, 1)),
  [0.31, 0.341],
  [0.17, 0.348],
  [0, 0.35],
].map(([x, y]) => [x, y])

// Where the outer windshield stands: across from post to post, up from sill to header.
export function windshield(across: number, up: number): Point {
  const bow = Math.sqrt(Math.max(0, 1 - Math.abs(across) ** 2.6))
  const z = T.MathUtils.lerp(-0.922, -0.566, up) - bow * (0.105 * (1 - up) ** 1.2 + 0.016 * Math.sin(Math.PI * up))
  const foot = 0.331 + 0.02 * (1 - across * across) - 0.006 * bow
  return [across * 0.399, T.MathUtils.lerp(foot, 1.018, up) + bow * 0.03 * Math.sin(Math.PI * up), z]
}

// A sheet of acrylic sprung into its frame: outward by `bow` in the middle, and facing out.
function pane(parent: T.Group, glass: T.Material, corners: Point[], reverse: boolean, bow = 0.004) {
  const [a, b, c, d] = corners.map((p) => new T.Vector3(...p))
  const out = b.clone().sub(a).cross(d.clone().sub(a)).normalize().multiplyScalar(reverse ? 1 : -1)
  const at = new T.Vector3(), top = new T.Vector3()
  loft(parent, glass, 7, 7, (i, j) => {
    const u = i / 6, v = j / 6
    at.lerpVectors(a, b, u).lerp(top.lerpVectors(d, c, u), v)
    at.addScaledVector(out, bow * Math.sin(Math.PI * u) ** 0.7 * Math.sin(Math.PI * v) ** 0.7)
    return [at.x, at.y, at.z, u, v]
  }, !reverse) // wound to face out, the way it bows
}

export function fuselage(body: T.Group, m: Finishes, doors: Clamshell) {
  const { doorLower } = doors
  const oil = canvas(256, 1024),
    rng = random(829)
  oil.fillStyle = '#fffcf6'
  oil.fillRect(0, 0, 256, 1024)
  for (let j = 0; j < 500; j++) {
    const y = rng() ** 2 * 990,
      x = 128 + (rng() - 0.5) * rng() * 235
    oil.fillStyle = j % 3 ? '#512f190e' : '#33210a14'
    oil.fillRect(x, y, 0.4 + rng() * 2, rng() ** 6 * 190 + 1)
  }
  const belly = skinned(m.linen.clone(), true)
  belly.map = texture(oil)
  for (const s of [-1, 1]) {
    loft(body, m.yellow, 2, profile.length, (i, j) => {
      const [x, y, z] = skin(0, j, s)
      return [i * x, y, z - 0.0005, i, j / profile.length]
    }, s > 0)
    const side = livery(m, s, frames)
    loft(body, belly, frames.length, 5, (i, j) => {
      const [x, y, z] = skin(i, j, s)
      return [x, y, z, 0.5 + x, 1 - (z + 0.92) / 5.12]
    }, s > 0)
    // The curved shoulder and ridge are part of the same loft as the
    // registration. Sharing normals across the longerons keeps the skylight
    // fairing from looking like a second, flat piece of sheet metal.
    const roof = (i: number, j: number) => deckAt(i, j, s)
    const shoulder = (i: number) => roof(i, deck.length - 1)
    const sill = (i: number) => skin(i, profile.length - 1, s)
    if (s < 0) loft(body, side, 6, profile.length - 4, (i, j) => skinUV(skin(i, j + 4, s)))
    else {
      loft(body, side, 2, profile.length - 4, (i, j) => skinUV(skin(i, j + 4, s)), true)
      loft(body, side, 4, profile.length - 4, (i, j) => skinUV(skin(i + 2, j + 4, s)), true)
      loft(body, side, 2, 4, (i, j) => skinUV(skin(i + 1, j + 4, s)), true)
      loft(doorLower, side, 2, profile.length - 7, (i, j) => skinUV(skin(i + 1, j + 7, s)), true)
    }
    loft(body, side, 3, deck.length, (i, j) => skinUV(roof(i + 3, j)), s < 0)
    const cheeks = [0.16, 0.49, 0.541, 0.562, 0.61, 0.82]
    const count = profile.length - 4
    loft(body, side, frames.length - 5, count + cheeks.length + deck.length, (row, j) => {
      const i = row + 5
      if (j < count) return skinUV(skin(i, j + 4, s))
      const k = j - count
      if (k >= cheeks.length) return skinUV(roof(i, deck.length - 1 - (k - cheeks.length)))
      const [x, y, z] = sill(i),
        [a, b] = shoulder(i),
        t = cheeks[k]
      const bow =
        [0.008, 0.019, 0.025, 0.026, 0.021, 0.015][k] * T.MathUtils.smoothstep(z, 1.36, 2.12)
      return skinUV([T.MathUtils.lerp(x, a, t) + bow * x, T.MathUtils.lerp(y, b, t), z])
    }, s > 0)
    for (let i = 3; i < 5; i++) {
      pane(body, m.glass, [sill(i), sill(i + 1), shoulder(i + 1), shoulder(i)], s < 0)
      rod(body, m.yellow, sill(i), sill(i + 1), 0.014)
      rod(body, m.yellow, shoulder(i), shoulder(i + 1), 0.014)
    }
    for (const i of [3, 5]) rod(body, m.yellow, sill(i), shoulder(i), 0.014)
    // The tubes round the glass are welded and faired at every corner.
    for (const i of [3, 4, 5])
      for (const at of [sill(i), shoulder(i)]) mesh(body, new T.SphereGeometry(0.0144, 12, 6), m.yellow, ...at)
    // Fabric fillet over the rear bulkhead, under the skylight.
    loft(body, m.yellow, 2, deck.length, (i, j) => {
      const [x, y, z] = roof(3, j)
      return [x, i ? y : 1.036, z, j / 9, i]
    })
    const x = s * 0.405
    rod(body, m.yellow, [x, 0.328, -0.92], [x, 0.327, jamb.front], 0.014)
    rod(s > 0 ? doorLower : body, m.yellow, [x, 0.327, jamb.front], [x, 0.327, jamb.back], 0.014)
    rod(body, m.yellow, [x, 0.327, 0.36], sill(3), 0.014)
    rod(body, m.yellow, [x, 0.329, -0.92], [x, 1.014, -0.563], 0.015)
    rod(body, m.yellow, [x, 0.326, 0.36], [x, 1.014, 0.36], 0.013)
    rod(body, m.yellow, [x, 1.014, -0.563], [x, 1.014, 0.84], 0.014)
    for (const y of [0.38, 0.94])
      rod(body, m.metal, [x, y, 0.36], [x + s * 0.015, y, 0.36], 0.004, 0.003, 6)
  }
  // The one-piece windshield bows out from its posts and stands on the boot
  // cowl in a curve. The side panes and skylight carry a trace of the same bow.
  loft(body, m.glass, 13, 25, (i, j) => {
    const [x, y, z] = windshield(j / 12 - 1, i / 12)
    return [x, y, z, j / 24, i / 12]
  })
  const foot = Array.from({ length: 25 }, (_, j) => new T.Vector3(...windshield(j / 12 - 1, 0)))
  const run = new T.CatmullRomCurve3(foot)
  mesh(body, new T.TubeGeometry(run, 40, 0.0075, 8), m.seal)
  for (let j = 1; j < 18; j++) {
    const p = run.getPoint(j / 18)
    rod(body, m.metal, [p.x, p.y - 0.004, p.z - 0.013], [p.x, p.y - 0.001, p.z - 0.013], 0.0042, 0.0032, 8)
  }
  for (const s of [-1, 1]) {
    const x = s * 0.4
    pane(s > 0 ? doors.doorUpper : body, m.glass,
      [[x, 0.334, -0.915], [x, 0.334, 0.355], [x, 1.01, 0.355], [x, 1.01, -0.563]], s < 0, 0.007)
    pane(body, m.glass, [[x, 0.334, 0.365], [x, 0.348, 0.835], [x, 1.01, 0.835], [x, 1.01, 0.365]], s < 0, 0.006)
  }
  pane(body, m.glass, [[-0.318, 1.04, -0.56], [0.318, 1.04, -0.56], [0.318, 1.04, 0.67], [-0.318, 1.04, 0.67]], false, 0.016)
  // Right clamshell door seam, piano hinge, grab handle and serrated step.
  for (const i of [1, 2]) {
    const z = frames[i][0]
    for (let j = 6; j < profile.length - 1; j++)
      rod(body, m.rim, skin(i, j, 1), skin(i, j + 1, 1), 0.0012, 0.0012, 5)
    rod(body, m.metal, [0.404, -0.328, z], [0.565, -0.51, z], 0.014)
  }
  doorHardware(body, doors, m)
  rod(body, m.yellow, [0.402, 0.12, 0.51], [0.459, 0.12, 0.51], 0.011)
  rod(body, m.yellow, [0.459, 0.12, 0.51], [0.459, 0.277, 0.51], 0.011)
  rod(body, m.yellow, [0.459, 0.277, 0.51], [0.402, 0.277, 0.51], 0.011)
  box(body, m.rim, 0.564, -0.51, -0.05, 0.112, 0.026, 0.88)
  for (let i = 0; i < 30; i++)
    box(body, m.metal, 0.564, -0.493, -0.46 + 0.028 * i, 0.106, 0.007, 0.011)
  // Insulated whip foot aft of the skylight and swept VOR dipoles.
  rod(body, m.rim, [0, 0.872, 1.27], [0, 0.915, 1.27], 0.043, 0.025, 16)
  rod(body, m.metal, [0, 0.913, 1.27], [0, 1.499, 1.48], 0.007, 0.002, 7)
  for (const s of [-1, 1]) {
    rod(body, m.rim, [0, 0.883, 4.08], [s * 0.064, 0.883, 4.08], 0.021)
    rod(body, m.metal, [s * 0.064, 0.883, 4.08], [s * 0.56, 0.889, 4.344], 0.006, 0.0025, 7)
  }
  for (const z of [2.77, 2.99]) rod(body, m.yellow, [-0.19, 0.018, z], [-0.313, 0.018, z], 0.012)
  rod(body, m.yellow, [-0.313, 0.018, 2.77], [-0.313, 0.018, 2.99], 0.012)
}

function emblem() {
  const c = canvas(768)
  c.scale(3, 3)
  c.fillStyle = black
  c.beginPath()
  c.arc(128, 128, 123, 0, Math.PI * 2)
  c.fill()
  c.globalCompositeOperation = 'destination-out'
  // Original three peaks, river and evening sun.
  c.fill(
    new Path2D(
      'M18 156 L79 81 L103 110 L156 50 L238 156 L159 95 L137 134 L130 115 L91 153 L75 130 Z M45 175 Q232 136 163 189 Q112 212 162 228 Q57 221 138 184 Q172 167 45 175',
    ),
  )
  c.beginPath()
  c.arc(79, 56, 16, 0, Math.PI * 2)
  c.fill()
  // Laid over the dope as a film of paint, so its edge is as fine as the picture and never steps.
  const map = texture(c)
  map.anisotropy = 8
  return new T.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6 })
}

export const rudderHorn = (side: number): Point => [side * 0.185, -0.036, 4.244]

export function empennage(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const rudder = group(root),
    stab = group(root),
    elevator = group(root)
  const wires: { anchor: T.Vector3; tip: T.Vector3; parent: T.Group; radius: number }[] = []
  function cable(parent: T.Group, start: Point, end: Point, radius = 0.0021) {
    wires.push({ parent, anchor: new T.Vector3(...start), tip: new T.Vector3(...end), radius })
  }
  feather(body, tape, 'fin')
  const vertical = feather(rudder, tape, 'rudder')
  insignia(rudder, vertical, emblem())
  for (const s of [-1, 1]) {
    feather(stab, tape, 'stabilizer', s)
    feather(elevator, tape, 'elevator', s)
    for (const at of [0.118, 1.134]) {
      const x = s * at
      // Clevis ears on the fixed spar, centre knuckle on the elevator.
      for (const d of [-0.023, 0.023]) {
        rod(stab, m.metal, [x + d, 0.135, 3.976], [x + d, 0.135, 4.027], 0.009, 0.011, 8)
        rod(
          stab,
          m.metal,
          [x + d - 0.006, 0.135, 4.027],
          [x + d + 0.006, 0.135, 4.027],
          0.012,
          0.012,
          10,
        )
      }
      rod(elevator, m.metal, [x, 0.135, 4.027], [x, 0.135, 4.087], 0.011, 0.009, 8)
      rod(elevator, m.metal, [x - 0.015, 0.135, 4.027], [x + 0.015, 0.135, 4.027], 0.012, 0.012, 10)
      rod(stab, m.rim, [x - 0.033, 0.135, 4.027], [x + 0.033, 0.135, 4.027], 0.006, 0.006, 6)
    }
    rod(body, m.metal, [0, 0.91, 4.16], [s * 0.043, 0.91, 4.16], 0.016, 0.012, 8)
    const x = s * (0.118 + 33.875 * 0.0254)
    rod(stab, m.metal, [x, 0.094, 3.978], [x, 0.176, 3.978], 0.014, 0.014, 8)
    for (const up of [-1, 1]) {
      const y = 0.135 + 0.04 * up
      box(stab, m.metal, x, 0.135 + 0.028 * up, 3.978, 0.053, 0.005, 0.073)
      rod(stab, m.rim, [x - 0.018, y, 3.978], [x + 0.018, y, 3.978], 0.006, 0.006, 6)
      const start: Point = up > 0 ? [s * 0.038, 0.91, 4.16] : [s * 0.018, -0.063, 4.196]
      cable(stab, start, [x, y, 3.978], 0.0027)
    }
    // Opposed elevator horns and the two ends of the rudder crossbar.
    const eye: Point = [s * 0.174, 0.135 + s * 0.173, 4.027]
    for (const z of [4.044, 4.137]) rod(elevator, m.metal, [eye[0], 0.135, z], eye, 0.012, 0.007)
    sphere(elevator, m.metal, ...eye, 0.012, 0.012, 0.012)
    const guide: Point = [s * 0.198, 0.135 + s * 0.192, 3.01]
    sphere(body, m.rim, ...guide, 0.011, 0.013, 0.032)
    cable(elevator, guide, eye)
    const horn = rudderHorn(s)
    for (const z of [4.241, 4.355]) rod(rudder, m.metal, [0, -0.036, z], horn, 0.012, 0.007)
    sphere(rudder, m.metal, ...horn, 0.013, 0.013, 0.013)
    cable(rudder, [s * 0.27, 0.005, 2.24], horn)
  }
  // Close the tapered fuselage at the post, ahead of the rudder sweep.
  rod(body, m.yellow, [0, -0.073, 4.185], [0, 0.18, 4.185], 0.02)
  for (const y of [0.17, 0.54, 0.91]) {
    const z = 4.22 - 0.01 * (y - 0.135)
    rod(body, m.yellow, [0, y, z - 0.053], [0, y, z], 0.015)
    rod(body, m.metal, [0, y - 0.025, z], [0, y + 0.025, z], 0.014)
    rod(rudder, m.metal, [0, y, z], [0, y, z + 0.051], 0.011)
  }
  rod(rudder, m.metal, [0, 1.226, 4.184], [0, 1.257, 4.184], 0.036)
  sphere(rudder, m.red, 0, 1.263, 4.184, 0.031, 0.026, 0.031)

  rod(rudder, m.metal, [0, 0.47, 4.64], [0, 0.47, 4.681], 0.031, 0.021, 12)
  sphere(rudder, m.metal, ...anchors.tail.toArray(), 0.019, 0.019, 0.016)

  // The jackscrew moves the leading edge about the rear spar. Elevator
  // deflection is relative to that incidence, on the same transverse axis.
  const rear: Point = [0, 0.135, 4.027]
  const incidence = hinge(stab, 'Stabilizer', rear, new T.Vector3(1, 0, 0))
  const pitch = hinge(elevator, 'Elevator', rear, new T.Vector3(1, 0, 0))
  const yaw = hinge(rudder, 'Rudder', [0, 0.135, 4.22], new T.Vector3(0, 1, -0.01))

  // All stays and cables share one draw. Keep the fixed fairleads in aircraft
  // space and follow each moving attachment without allocating per frame.
  // Own material clone so this InstancedMesh doesn't flip m.rim's instancing flag every frame.
  const cables = new T.InstancedMesh(new T.CylinderGeometry(1, 1, 1, 6), m.rim.clone(), wires.length * 2)
  cables.frustumCulled = false
  root.add(cables)
  for (const wire of wires) wire.tip.sub(wire.parent.position)
  const up = new T.Vector3(0, 1, 0),
    delta = new T.Vector3(),
    link = new T.Object3D()
  function rig() {
    for (let i = 0; i < wires.length; i++) {
      const { anchor, tip, parent, radius } = wires[i]
      delta.copy(tip).applyQuaternion(parent.quaternion).add(parent.position).sub(anchor)
      link.position.copy(anchor).addScaledVector(delta, 0.5)
      const length = delta.length()
      link.scale.set(radius, length, radius)
      link.quaternion.setFromUnitVectors(up, delta.normalize())
      link.updateMatrix()
      cables.setMatrixAt(i, link.matrix)
      // Swaged fork sleeve follows the cable, including at full deflection.
      link.position.copy(anchor).addScaledVector(delta, length - 0.044)
      link.scale.set(0.006, 0.074, 0.006)
      link.updateMatrix()
      cables.setMatrixAt(i + wires.length, link.matrix)
    }
    cables.instanceMatrix.needsUpdate = true
  }
  rig()
  let lastTrim = 0,
    lastPitch = 0,
    lastRudder = 0
  function pose(motion: ControlMotion) {
    if (
      Math.abs(motion.trim - lastTrim) <= 1e-5 &&
      Math.abs(motion.pitch - lastPitch) <= 1e-5 &&
      Math.abs(motion.rudder - lastRudder) <= 1e-5
    )
      return
    lastTrim = motion.trim
    lastPitch = motion.pitch
    lastRudder = motion.rudder
    const angle = -motion.trim * rad * (motion.trim > 0 ? 4 : 2.5)
    incidence(angle)
    pitch(angle - motion.pitch * rad * (motion.pitch > 0 ? 25 : 15))
    yaw(motion.rudder * rad * 25)
    rig()
  }
  return { rudder, pose }
}
