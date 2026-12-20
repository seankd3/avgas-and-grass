import * as T from 'three'
import { sightZ } from '../airframe/planform'
import { rad, type Plane } from '../flight'
import type { Readout } from '../systems'
import type { ControlMotion } from '../airframe/controls'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { canvas, floorboards, stringerHeights, texture, type Finishes } from './materials'
import type { CockpitControls } from './interaction'
import { placards, selectorAngles, type Placard } from './placards'
import { outfit } from './outfit'
import { instrumentPanel } from './panel'
import { hinge, sheet, type Point } from '../airframe/skin'

function footwell(root: T.Group, fixed: T.Group, m: Finishes) {
  const pedals: ((motion: ControlMotion) => void)[] = []
  box(fixed, m.pad, 0, -0.336, 0.103, 0.736, 0.034, 1.93)
  mesh(fixed, new T.PlaneGeometry(0.734, 1.924), floorboards(), 0, -0.3185, 0.103).rotation.x =
    -Math.PI / 2
  for (const x of [-0.328, 0, 0.328]) {
    box(fixed, m.rim, x, -0.318, 0.103, 0.005, 0.003, 1.924)
    for (let j = 0; j < 9; j++) {
      const z = -0.78 + 0.22 * j
      rod(fixed, m.metal, [x, -0.318, z], [x, -0.315, z], 0.005, 0.004, 6)
    }
  }
  box(fixed, m.pad, 0, -0.008, -0.883, 0.769, 0.657, 0.031)
  for (const s of [-1, 1]) {
    const x = s * 0.149
    box(fixed, m.rim, x, -0.315, -0.505, 0.187, 0.011, 0.566)
    for (let i = -4; i <= 4; i++) box(fixed, m.seal, x + i * 0.018, -0.308, -0.505, 0.009, 0.003, 0.512)
    // The foot bars swing on the forward shaft. Heel brakes have their
    // own pivots so they can be pressed with either rudder pedal forward.
    const pedal = group(root),
      brake = group(root)
    const name = s < 0 ? 'Left' : 'Right'
    for (const t of [-1, 1]) {
      const u = x + t * 0.062
      rod(pedal, m.metal, [u, -0.308, -0.54], [u, -0.15, -0.632], 0.01)
      rod(fixed, m.rim, [u - 0.016, -0.308, -0.54], [u + 0.016, -0.308, -0.54], 0.018)
    }
    rod(pedal, m.metal, [x - 0.077, -0.15, -0.632], [x + 0.077, -0.15, -0.632], 0.018)
    // Boot soles polish the centre ribs down to the alloy. Chipped
    // collars and the clevis pins travel on the pedal, clear of the brake.
    for (let i = -6; i <= 6; i++) {
      const u = x + i * 0.01, wear = Math.abs(i) / 6
      rod(pedal, i % 3 ? m.seal : m.frame, [u - 0.003, -0.15, -0.632],
        [u + 0.003, -0.15, -0.632], 0.0185 + wear * 0.002)
    }
    for (const side of [-1, 1]) {
      const end = (d: number) => [x + side * d, -0.15, -0.632]
      rod(pedal, m.frame, end(0.065), end(0.076), 0.021, 0.02)
      rod(pedal, m.metal, end(0.076), end(0.081), 0.011, 0.009, 6)
    }
    rod(brake, m.metal, [x, -0.308, -0.372], [x, -0.252, -0.456], 0.014)
    box(brake, m.metal, x, -0.252, -0.456, 0.093, 0.014, 0.075).rotation.x = 0.42
    for (let j = -2; j <= 2; j++)
      box(brake, m.seal, x, -0.244 - j * 0.006, -0.455 + j * 0.013, 0.083, 0.005, 0.006)
    const axis = new T.Vector3(1, 0, 0)
    const push = hinge(pedal, name + ' pedal', [x, -0.308, -0.54], axis)
    const press = hinge(brake, name + ' brake', [x, -0.308, -0.372], axis)
    pedals.push(({ rudder, leftBrake, rightBrake }) => {
      push(-s * rudder * 23 * rad)
      press(-18 * rad * (s < 0 ? leftBrake : rightBrake))
    })
    for (const y of [-0.179, -0.132])
      rod(fixed, m.rim, [s * 0.279, y, -0.87], [s * 0.279, y, -0.495], 0.011)
  }
  rod(fixed, m.rim, [-0.312, -0.302, -0.54], [0.312, -0.302, -0.54], 0.014)
  const stick = group(root)
  // A continuous accordion boot on the moving shaft. The fixed retaining
  // flange covers the opening around the first fold.
  rod(fixed, m.rim, [0, -0.319, -0.335], [0, -0.31, -0.335], 0.099, 0.097, 24)
  const folds = [new T.Vector2(0.094, -0.319)]
  for (let i = 0; i < 5; i++) {
    const r = 0.092 - i * 0.014, y = -0.315 + i * 0.018
    folds.push(new T.Vector2(r, y), new T.Vector2(r - 0.002, y + 0.004),
      new T.Vector2(r - 0.021, y + 0.014))
  }
  folds.push(new T.Vector2(0.021, -0.222), new T.Vector2(0.016, -0.215))
  mesh(stick, new T.LatheGeometry(folds, 20), m.seal, 0, 0, -0.335)
  rod(stick, m.rim, [0, -0.224, -0.335], [0, -0.22, -0.335], 0.022)
  // The grip sits above the lap chart. The shaft swings in the narrow
  // space between the pilot's knees.
  rod(stick, m.metal, [0, -0.223, -0.335], [0, 0.244, -0.359], 0.015)
  const grip = group(stick, 0, 0.092, 0)
  rod(grip, m.metal, [0, 0.146, -0.358], [0, 0.16, -0.358], 0.021)
  rod(grip, m.seal, [0, 0.16, -0.358], [0, 0.289, -0.327], 0.021, 0.024, 16)
  for (let j = 0; j < 5; j++)
    rod(
      grip,
      m.rim,
      [0, 0.17 + j * 0.022, -0.356 + j * 0.005],
      [0, 0.177 + j * 0.022, -0.354 + j * 0.005],
      0.023,
      0.023,
      16,
    )
  sphere(grip, m.metal, 0, 0.291, -0.327, 0.026, 0.022, 0.026)
  rod(grip, m.red, [0, 0.3, -0.329], [0, 0.317, -0.329], 0.01)
  for (let j = 0; j < 6; j++)
    rod(grip, m.seal, [0, 0.267 + j * 0.003, -0.332], [0, 0.269 + j * 0.003, -0.332], 0.025)
  const pitchStick = hinge(stick, 'Stick', [0, -0.315, -0.335], new T.Vector3(1, 0, 0))
  return (motion: ControlMotion) => {
    pitchStick(motion.pitch * (motion.pitch > 0 ? 14 : 9) * rad)
    stick.rotation.z = -motion.roll * 4.5 * rad
    for (const move of pedals) move(motion)
  }
}

function controls(
  parent: T.Group,
  fixed: T.Group,
  m: Finishes,
  interaction: CockpitControls,
  label: Placard,
) {
  const side = Math.PI / 2
  label(fixed, 'throttle', 0.316, 0.044, -0.343, 0.22, -0.249).rotation.y = side
  box(fixed, m.rim, -0.352, 0.22, -0.249, 0.016, 0.051, 0.326)
  // The ignition key lives on the panel (panel.ts), where the resting glove
  // and the knee cannot hide it. The data plate takes its old sidewall spot.
  box(fixed, m.rim, -0.358, 0.044, -0.379, 0.026, 0.164, 0.163)
  label(fixed, 'identity', 0.13, 0.053, -0.344, 0.05, -0.379).rotation.y = side
  for (const y of [0.028, 0.072])
    for (const z of [-0.437, -0.321]) rod(fixed, m.metal, [-0.345, y, z], [-0.342, y, z], 0.0022, 0.0016, 7)
  box(fixed, m.rim, -0.359, 0.164, -0.25, 0.032, 0.065, 0.332)
  box(fixed, m.seal, -0.341, 0.17, -0.25, 0.005, 0.018, 0.273)
  for (const z of [-0.401, -0.098])
    rod(fixed, m.metal, [-0.347, 0.168, z], [-0.335, 0.168, z], 0.006, 0.006, 6)
  const throttle = group(parent, -0.34, 0.17, -0.153)
  rod(throttle, m.metal, [0, 0, 0], [0.067, 0.137, 0], 0.009)
  sphere(throttle, m.seal, 0.069, 0.146, 0, 0.037, 0.037, 0.037)
  rod(throttle, m.metal, [0.103, 0.146, 0], [0.107, 0.146, 0], 0.012)
  throttle.name = 'Throttle'
  bake(throttle, true)

  // Pitch the fuel selector face toward the pilot, clear of the panel lip.
  const housing = group(fixed, -0.333, 0.048, -0.543)
  housing.rotation.z = 0.43
  box(housing, m.rim, -0.022, 0, 0, 0.042, 0.174, 0.18)
  label(housing, 'valve', 0.168, 0.16, 0.001, 0, 0).rotation.y = side
  for (const y of [-0.07, 0.07])
    for (const z of [-0.074, 0.074]) rod(housing, m.metal, [0, y, z], [0.004, y, z], 0.004, 0.003, 6)
  rod(housing, m.metal, [0, 0, 0], [0.013, 0, 0], 0.027, 0.022, 16)
  const bracket = group(parent)
  bracket.position.copy(housing.position)
  bracket.rotation.copy(housing.rotation)
  const selector = group(bracket, 0.025)
  box(selector, m.seal, 0, 0.014, 0, 0.026, 0.081, 0.024)
  box(selector, m.stitch, 0.014, 0.037, 0, 0.003, 0.029, 0.006)
  interaction.bind('fuelSelector', selector, [0, 0, 0], 0.043, (s) => {
    selector.rotation.x = selectorAngles[s.fuelSelector]
  })

  label(fixed, 'friction', 0.143, 0.036, -0.35, 0.103, -0.2).rotation.y = side
  box(fixed, m.pad, -0.36, 0.051, -0.2, 0.018, 0.152, 0.154)
  rod(fixed, m.metal, [-0.37, 0.044, -0.2], [-0.331, 0.044, -0.2], 0.014)
  const friction = group(parent, -0.351, 0.044, -0.2)
  rod(friction, m.seal, [0, 0, 0], [0.035, 0, 0], 0.031, 0.032, 24)
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8
    const y = Math.sin(a) * 0.031,
      z = Math.cos(a) * 0.031
    rod(friction, m.seal, [0.006, y, z], [0.034, y, z], 0.003)
  }
  box(friction, m.stitch, 0.036, 0.016, 0, 0.002, 0.027, 0.004)
  interaction.bind('throttleFriction', friction, [0.03, 0, 0], 0.033, (s) => {
    friction.rotation.x = (0.5 - s.throttleFriction) * 4.6
  })

  // Interior handle on the lower half of the starboard clamshell.
  rod(fixed, m.metal, [0.369, 0.242, -0.126], [0.316, 0.242, -0.126], 0.019)
  box(fixed, m.rim, 0.354, 0.211, -0.128, 0.028, 0.097, 0.13)
  label(fixed, 'latch', 0.12, 0.028, 0.339, 0.187, -0.128).rotation.y = -side
  label(fixed, 'door', 0.21, 0.042, 0.348, 0.268, 0.174).rotation.y = -side
  box(fixed, m.rim, 0.36, 0.104, 0.241, 0.014, 0.077, 0.196)
  label(fixed, 'limits', 0.19, 0.066, 0.352, 0.104, 0.241).rotation.y = -side
  const latch = group(parent, 0.313, 0.242, -0.126)
  rod(latch, m.metal, [0, 0, 0], [0, 0, 0.12], 0.011)
  rod(latch, m.seal, [0, 0, 0.056], [0, 0, 0.124], 0.015)
  interaction.bind('doorLatched', latch, [0, 0, 0.065], 0.047, (s) => {
    latch.rotation.x = s.doorLatched ? 0 : -0.92
  })
  const crank = group(parent, -0.224, 0.985, 0.094)
  rod(fixed, m.frame, [-0.32, 1.018, 0.094], [-0.219, 1.018, 0.094], 0.014)
  rod(fixed, m.rim, [-0.224, 1.026, 0.094], [-0.224, 0.99, 0.094], 0.034, 0.026, 20)
  rod(crank, m.metal, [0, 0.012, 0], [0, -0.021, 0], 0.012)
  rod(crank, m.metal, [0, -0.021, 0], [0.081, -0.021, 0], 0.009)
  rod(crank, m.seal, [0.081, -0.021, 0], [0.081, -0.068, 0], 0.012, 0.016, 16)
  for (const y of [-0.024, -0.065]) rod(crank, m.metal, [0.081, y, 0], [0.081, y - 0.004, 0], 0.016)
  rod(crank, m.rim, [0.081, -0.068, 0], [0.081, -0.072, 0], 0.009, 0.008, 6)
  interaction.bind('trim', crank, [0.036, -0.03, 0], 0.046)
  // Keep the ratchet next to the seat and dog-leg the grip inboard,
  // over the pilot's thigh and clear of the throttle quadrant.
  const lever = group(parent, -0.288, 0.124, 0.132)
  box(fixed, m.rim, -0.328, 0.105, 0.132, 0.071, 0.116, 0.145)
  rod(fixed, m.metal, [-0.35, 0.124, 0.132], [-0.27, 0.124, 0.132], 0.022, 0.022, 12)
  for (let i = 0; i < 4; i++) {
    const a = (30 + i * 12) * rad
    const y = 0.124 + 0.092 * Math.sin(a),
      z = 0.132 - 0.092 * Math.cos(a)
    rod(fixed, m.rim, [-0.31, 0.124, 0.132], [-0.31, y, z], 0.013)
    rod(fixed, m.metal, [-0.31, y, z], [-0.298, y, z], 0.006)
  }
  rod(lever, m.metal, [0, 0, 0], [0, 0, -0.185], 0.016, 0.011)
  rod(lever, m.metal, [0, 0, -0.185], [0.085, 0, -0.264], 0.011)
  rod(lever, m.seal, [0.085, 0, -0.254], [0.085, 0, -0.372], 0.019, 0.021, 16)
  for (const z of [-0.257, -0.364]) rod(lever, m.metal, [0.085, 0, z], [0.085, 0, z - 0.007], 0.022)
  rod(lever, m.metal, [0.085, 0, -0.371], [0.085, 0, -0.387], 0.01)
  box(fixed, m.rim, -0.358, 0.222, 0.078, 0.014, 0.045, 0.249)
  label(fixed, 'flaps', 0.241, 0.037, -0.35, 0.222, 0.078).rotation.y = side
  interaction.bind('flaps', lever, [0.085, 0, -0.316], 0.065)
  return (motion: ControlMotion) => {
    throttle.position.z = -0.136 - motion.throttle * 0.231
    crank.rotation.y = motion.trim * Math.PI * 6
    // Up (0) sits by the 0 mark and full flap (50) by the 50 mark on the placard.
    lever.rotation.x = (66 - motion.flapLever * 36) * rad
  }
}

// A folded strip chart tucked into the stitched map pocket in the lower door.
function mapPocket(fixed: T.Group, m: Finishes) {
  box(fixed, m.seat, 0.325, -0.08, -0.072, 0.039, 0.233, 0.415)
  rod(fixed, m.seat, [0.302, 0.03, -0.277], [0.302, 0.03, 0.132], 0.009)
  for (let j = 0; j < 28; j++) {
    const z = -0.276 + j * 0.0145
    for (const y of [0.016, -0.183]) box(fixed, m.stitch, 0.304, y, z, 0.002, 0.0016, 0.008)
  }
  for (const z of [-0.259, 0.115])
    for (const y of [0.008, -0.171]) rod(fixed, m.metal, [0.301, y, z], [0.308, y, z], 0.005)
  const c = canvas(512, 256)
  c.fillStyle = '#eee0ba'
  c.fillRect(0, 0, 512, 256)
  c.strokeStyle = '#93745366'
  for (let j = -4; j < 11; j++) {
    c.beginPath()
    c.moveTo(40 * j, 0)
    c.bezierCurveTo(40 * j + 35, 108, 40 * j + 184, -10, 40 * j + 114, 256)
    c.stroke()
  }
  c.lineWidth = 10
  c.strokeStyle = '#739ca0'
  c.stroke(new Path2D('M133 256 Q181 113 267 146 Q311 163 350 45 L398 -10'))
  c.strokeStyle = '#a8412c'
  c.lineWidth = 3
  c.setLineDash([12, 7])
  c.stroke(new Path2D('M92 145 L269 78 L435 97'))
  c.fillStyle = '#363c42'
  c.font = 'bold 28px monospace'
  c.fillText('SPRUCE CREEK', 16, 46)
  c.font = 'bold 17px monospace'
  c.fillText('OTTER BAR', 389, 62)
  for (let i = 0; i < 3; i++) {
    c.fillStyle = i === 1 ? '#735e3725' : '#fffdfa20'
    c.fillRect(i * 171, 0, 171, 256)
  }
  const paper = new T.MeshStandardMaterial({ map: texture(c), roughness: 0.93, side: T.DoubleSide, fog: false })
  const card = mesh(fixed, new T.PlaneGeometry(0.264, 0.149), paper, 0.334, 0.091, -0.077)
  card.rotation.y = -Math.PI / 2
  card.rotateZ(0.063)
  rod(fixed, m.yellow, [0.333, 0.029, 0.071], [0.333, 0.195, 0.103], 0.005, 0.005, 6)
  rod(fixed, m.metal, [0.333, 0.195, 0.103], [0.333, 0.208, 0.106], 0.005)
  rod(fixed, m.red, [0.333, 0.208, 0.106], [0.333, 0.217, 0.108], 0.005)
}

// Form the two gussets in the plane of the screen. Extruding the mirrored
// outlines gives both plates an inward face and a narrow rolled edge.
function headerGusset(fixed: T.Group, m: Finishes, s: number) {
  const plate = group(fixed, 0, 0.99, -0.552)
  plate.rotation.x = Math.atan2(0.028, 0.053)
  const outline = new T.Shape()
  outline.moveTo(s * 0.313, 0.016)
  outline.lineTo(s * 0.385, 0.016).quadraticCurveTo(s * 0.39, 0.016, s * 0.39, 0.011)
  outline.lineTo(s * 0.39, -0.038).quadraticCurveTo(s * 0.39, -0.044, s * 0.384, -0.044)
  outline.lineTo(s * 0.34, -0.044).quadraticCurveTo(s * 0.335, -0.044, s * 0.333, -0.039)
  outline.lineTo(s * 0.309, 0.01).quadraticCurveTo(s * 0.306, 0.016, s * 0.313, 0.016)
  const skin = new T.ExtrudeGeometry(outline, {
    curveSegments: 2, depth: 0.0016, bevelSegments: 1, bevelSize: 0.001, bevelThickness: 0.0008,
  })
  // Reuse the brace enamel at millimetre scale, with a different patch
  // of the finish on each side. ExtrudeGeometry uses metres for UVs.
  const { position, uv } = skin.attributes
  for (let i = 0; i < position.count; i++)
    uv.setXY(i, (s * position.getX(i) - 0.3) * 10, 0.5 + s * 0.18 + position.getY(i) * 2.5)
  mesh(plate, skin, m.frame)

  // Seat the hex heads square to the plate, with a bevel to pick up the sky.
  const washer = new T.LatheGeometry([
    new T.Vector2(0.007, 0.002), new T.Vector2(0.0066, 0.0032), new T.Vector2(0.004, 0.0034),
  ], 12).rotateX(Math.PI / 2)
  const head = new T.LatheGeometry([
    new T.Vector2(0.005, 0.0032), new T.Vector2(0.005, 0.006),
    new T.Vector2(0.0042, 0.0068), new T.Vector2(0, 0.0068),
  ], 6).rotateX(Math.PI / 2).toNonIndexed()
  head.computeVertexNormals()
  for (const dx of [0.338, 0.375]) {
    mesh(plate, washer, m.rim, s * dx)
    mesh(plate, head, m.metal, s * dx).rotation.z = s * dx * 11
  }
}

function glazing(fixed: T.Group, m: Finishes, label: Placard) {
  const header = (s: number): Point => [s * 0.397, 1.014, -0.563]
  const post = (s: number): Point => [s * 0.397, 0.329, -0.92]
  sheet(fixed, m.glass, post(-1), post(1), header(1), header(-1))
  rod(fixed, m.frame, header(-1), header(1), 0.014, 0.014, 16)
  rod(fixed, m.seal, [-0.397, 1, -0.572], [0.397, 1, -0.572], 0.006)
  box(fixed, m.rim, 0, 1.012, -0.55, 0.785, 0.013, 0.006)
  for (let i = -5; i <= 5; i++) {
    rod(fixed, m.metal, [i * 0.072, 1.012, -0.548], [i * 0.072, 1.012, -0.545], 0.0037, 0.0032)
    box(fixed, m.seal, i * 0.072, 1.012, -0.544, 0.005, 0.001, 0.001).rotation.z = i * 1.7
  }
  sheet(
    fixed,
    m.glass,
    [-0.318, 1.036, -0.563],
    [0.318, 1.036, -0.563],
    [0.318, 1.036, 0.672],
    [-0.318, 1.036, 0.672],
  )
  const window = group(fixed)
  box(fixed, m.yellow, 0, 1.026, -0.561, 0.796, 0.014, 0.033)
  for (const s of [-1, 1]) {
    const x = s * 0.397
    rod(fixed, m.frame, post(s), header(s), 0.016, 0.016, 16)
    rod(fixed, m.seal, [x - s * 0.015, 0.329, -0.916], [x - s * 0.015, 1.014, -0.56], 0.006)
    const a = new T.Vector3(...post(s)),
      b = new T.Vector3(...header(s))
    for (const f of [0.14, 0.91]) {
      const start = a.clone().lerp(b, f),
        end = a.clone().lerp(b, f + 0.051)
      rod(fixed, m.rim, start.toArray(), end.toArray(), 0.018, 0.018, 16)
      rod(fixed, m.metal, start.toArray(), start.clone().lerp(end, 0.08).toArray(), 0.019)
      rod(fixed, m.metal, end.toArray(), [x - s * 0.021, end.y, end.z + 0.012], 0.005, 0.005, 6)
    }
    // Welded V brace ends at the firewall behind the coaming.
    const top: Point = [s * 0.366, 1.012, -0.545],
      foot: Point = [s * 0.024, 0.43, -0.841]
    // Clock the enamel around each tube independently so the wear and
    // scratches don't form a mirrored pattern across the windscreen.
    const brace = rod(fixed, m.frame, foot, top, 0.0105, 0.0105, 14).rotateY(s * 1.28)
    const length = new T.Vector3(...foot).distanceTo(new T.Vector3(...top))
    // The tube fills each sleeve. Share its axis and omit hidden end caps.
    function band(material: T.Material, t: number, width: number, r0: number, r1: number) {
      const ring = new T.CylinderGeometry(r1, r0, width * length, 14, 1, true)
      mesh(brace, ring, material, 0, (t + width * 0.5 - 0.5) * length)
    }
    for (const t of [0.05, 0.935]) {
      band(m.rim, t, 0.032, 0.0125, 0.0125)
      // Burnished edges at the shoulders of the reinforcement sleeves.
      band(m.metal, t - 0.003, 0.003, 0.0105, 0.0125)
      band(m.metal, t + 0.032, 0.003, 0.0125, 0.0105)
    }
    sheet(fixed, m.glass, post(s), [x, 0.327, 0.36], [x, 1.014, 0.36], header(s))
    sheet(fixed, m.glass, [x, 0.327, 0.36], [x, 0.346, 0.84], [x, 1.014, 0.84], [x, 1.014, 0.36])
    rod(fixed, m.frame, [x, 0.327, 0.36], [x, 1.014, 0.36], 0.015)
    rod(fixed, m.yellow, [x, 0.346, 0.84], [x, 1.014, 0.84], 0.021)
    rod(fixed, m.frame, header(s), [x, 1.014, 0.84], 0.015)
    rod(fixed, m.frame, [s * 0.309, 1.016, -0.558], [s * 0.309, 1.016, 0.687], 0.012)
    box(fixed, m.fabric, s * 0.353, 1.034, 0.111, 0.089, 0.034, 1.34)
    box(fixed, m.yellow, s * 0.353, 1.056, 0.111, 0.089, 0.012, 1.34)
    for (let i = 0; i < 41; i++)
      box(fixed, m.stitch, s * 0.322, 1.014, -0.523 + i * 0.03, 0.002, 0.002, 0.017)
    box(fixed, m.fabric, s * 0.379, -0.016, -0.022, 0.023, 0.662, 1.763)
    // The two raised stringer seams run through the stock that hangDoors
    // divides at the jambs. The middle lengths fold down with the lining.
    for (const y of stringerHeights) {
      rod(fixed, m.fabric, [s * 0.37, y, -0.86], [s * 0.37, y, 0.84], 0.008, 0.008, 8)
      rod(fixed, m.stitch, [s * 0.364, y + 0.005, -0.86], [s * 0.364, y + 0.005, 0.84], 0.00085, 0.00085, 5)
    }
    box(fixed, m.seat, s * 0.36, 0.271, -0.02, 0.019, 0.066, 1.704)
    rod(fixed, m.stitch, [s * 0.349, 0.285, -0.82], [s * 0.349, 0.285, 0.81], 0.0015)
    box(fixed, m.frame, s * 0.376, 0.313, -0.022, 0.035, 0.032, 1.741)
    box(fixed, m.metal, s * 0.375, 0.331, -0.028, 0.022, 0.006, 1.731)
    for (let i = 0; i < 15; i++)
      rod(
        fixed,
        m.metal,
        [s * 0.353, 0.314, -0.81 + i * 0.11],
        [s * 0.36, 0.314, -0.81 + i * 0.11],
        0.004,
      )
    for (const z of [-0.458, 0.35])
      rod(fixed, m.frame, [s * 0.362, -0.296, z], [s * 0.362, 0.242, z], 0.012)
    // Scalloped 4130 gussets at the aft post. Keep the reinforcement
    // behind the pilot and outside the swinging window and fuel sight.
    for (const sign of [-1, 1]) {
      const y = sign > 0 ? 0.327 : 1.014
      const at = (h: number, z: number): Point => [s * 0.384, y + h * sign, 0.36 + z]
      const corner = at(0, 0), high = at(0.091, 0), toe = at(0, 0.112)
      const waist = at(0.032, 0.039)
      if (s !== sign) sheet(fixed, m.frame, corner, high, waist, toe)
      else sheet(fixed, m.frame, corner, toe, waist, high)
      for (const end of [high, toe]) rod(fixed, m.frame, corner, end, 0.003, 0.002, 7)
      for (const end of [high, toe]) rod(fixed, m.rim, waist, end, 0.0017, 0.0012, 6)
    }
    // Weld beads and triangular reinforcement at the header cluster.
    for (const t of [0.008, 0.014, 0.02]) {
      const u = new T.Vector3(...top).lerp(new T.Vector3(...foot), t)
      const v = new T.Vector3(...top).lerp(new T.Vector3(...foot), t + 0.004)
      rod(fixed, m.frame, u.toArray(), v.toArray(), 0.0124, 0.011, 14)
    }
    headerGusset(fixed, m, s)
    // Tank outlet fittings and protected glass fuel sight tube.
    const z = sightZ
    box(fixed, m.rim, s * 0.376, 0.903, z, 0.034, 0.206, 0.066)
    label(fixed, 'sight', 0.06, 0.18, s * 0.357, 0.903, z).rotation.y = (-s * Math.PI) / 2
    for (const y of [0.82, 0.986]) {
      rod(fixed, m.metal, [x, y, z], [s * 0.327, y, z], 0.011, 0.011, 6)
      rod(fixed, m.rim, [s * 0.327, y - 0.014, z], [s * 0.327, y + 0.014, z], 0.014, 0.014, 6)
    }
    for (const y of [0.814, 0.989]) {
      rod(fixed, m.metal, [s * 0.372, y, z + 0.024], [s * 0.354, y, z + 0.024], 0.004, 0.004, 6)
      rod(fixed, m.metal, [s * 0.372, y, z - 0.024], [s * 0.354, y, z - 0.024], 0.004, 0.004, 6)
    }
    rod(fixed, m.glass, [s * 0.327, 0.829, z], [s * 0.327, 0.978, z], 0.01)
    // src/systems/sight.ts draws the fuel standing in each tube.
    rod(fixed, m.stitch, [s * 0.32, 0.834, z + 0.003], [s * 0.32, 0.972, z + 0.003], 0.0009)
  }
  // Port sliding pane and starboard top-hinged sash, latched to the sill.
  rod(window, m.rim, [-0.384, 0.33, 0.092], [-0.384, 1.009, 0.092], 0.009)
  for (const z of [-0.333, 0.09]) {
    rod(window, m.metal, [-0.395, 0.351, z], [-0.346, 0.351, z], 0.009)
    rod(window, m.rim, [-0.346, 0.34, z], [-0.346, 0.398, z], 0.009)
  }
  rod(window, m.rim, [0.377, 0.347, -0.862], [0.377, 0.994, -0.529], 0.006)
  rod(window, m.rim, [0.377, 0.994, -0.529], [0.377, 0.994, 0.338], 0.006)
  rod(window, m.rim, [0.377, 0.994, 0.338], [0.377, 0.347, 0.338], 0.006)
  rod(window, m.rim, [0.377, 0.347, -0.862], [0.377, 0.347, 0.338], 0.006)
  for (const z of [-0.31, 0.205]) {
    rod(window, m.metal, [0.38, 0.349, z], [0.333, 0.349, z], 0.011)
    rod(window, m.rim, [0.333, 0.349, z], [0.333, 0.36, z + 0.087], 0.01)
  }
  rod(fixed, m.frame, [-0.392, 1.015, 0.665], [0.392, 1.015, 0.665], 0.016)
  box(fixed, m.yellow, 0, 1.025, 0.769, 0.796, 0.044, 0.21)
  box(fixed, m.fabric, 0, 0.386, 0.86, 0.768, 0.148, 0.035)
  box(fixed, m.pad, 0, -0.014, 0.979, 0.734, 0.682, 0.077)
  for (const s of [-1, 1])
    rod(fixed, m.frame, [s * 0.389, 1.009, 0.655], [-s * 0.386, 0.337, 0.823], 0.012)
}

export function cockpitInterior(
  root: T.Group,
  fixed: T.Group,
  m: Finishes,
  interaction: CockpitControls,
) {
  const label = placards()
  const instruments = instrumentPanel(root, fixed, m, interaction, label)
  outfit(fixed, root, m, label, interaction)
  const feetAndStick = footwell(root, fixed, m)
  glazing(fixed, m, label)
  mapPocket(fixed, m)
  const move = controls(root, fixed, m, interaction, label)
  return (p: Plane, motion: ControlMotion, systems: Readout) => {
    instruments(p, systems, motion.trim)
    feetAndStick(motion)
    move(motion)
    interaction.pose()
  }
}
