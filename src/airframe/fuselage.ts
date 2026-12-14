import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { hinge, loft, sheet, type Point } from './skin'
import type { ControlMotion } from './controls'
import { rad } from '../flight'

const black = '#191b1c'
function livery(m: Finishes, s: number) {
  const c = canvas(1024, 320),
    rng = random(784)
  c.fillStyle = '#fffdfa'
  c.fillRect(0, 0, 1024, 320)
  c.translate(180, 225)
  c.scale(190, -190)
  // A continuous hand-painted flash across the door and aft longerons.
  c.fillStyle = black
  c.fill(
    new Path2D(
      'M -.94 .185 L 1.98 .07 L 1.64 .18 L 4.36 .078 L 1.16 .247 L 1.49 .157 L -.94 .303 Z',
    ),
  )
  c.strokeStyle = black
  c.lineWidth = 0.009
  c.stroke(new Path2D('M -.94 .157 L 2.16 .043 L 1.82 .147'))
  c.save()
  c.translate(2.43, 0.26)
  c.scale(-s, -1)
  c.rotate(s * 0.06)
  c.scale(0.002, 0.002)
  c.font = 'italic 900 98px sans-serif'
  c.textAlign = 'center'
  c.fillText('N72AK', 0, 0, 535)
  c.restore()
  // Dirt along the heel of the fabric and worn paint beneath the right door.
  for (let j = 0; j < 2300; j++) {
    c.fillStyle = j % 2 ? '#562e1934' : '#61493122'
    const z = rng() * 4.8 - 0.9
    c.fillRect(
      z,
      -0.371 + Math.max(0, z - 0.5) * 0.095 + rng() ** 4 * 0.37,
      0.002 + rng() ** 4 * 0.052,
      rng() * 0.009,
    )
  }
  if (s > 0)
    for (let j = 0; j < 300; j++) {
      c.fillStyle = j % 3 ? '#4f494187' : '#fffef7'
      c.fillRect(rng() * 0.74 - 0.395, -0.344 + 0.12 * rng() ** 3, 0.006 + rng() * 0.055, 0.006)
    }
  for (const [x, y] of [
    [1.46, -0.106],
    [3.25, 0.047],
  ]) {
    c.save()
    c.translate(x, y)
    c.rotate(0.13)
    c.fillStyle = '#f0d58f'
    c.fillRect(-0.106, -0.054, 0.212, 0.108)
    c.strokeStyle = '#a38a54'
    c.setLineDash([0.01, 0.006])
    c.lineWidth = 0.004
    c.strokeRect(-0.097, -0.045, 0.194, 0.09)
    c.restore()
  }
  const side = m.linen.clone()
  side.map = texture(c)
  return side
}

export function fuselage(body: T.Group, m: Finishes) {
  // z, half-width, sill, lower longeron. Aft decking runs from the skylight
  // to the rudder post. Leave the cabin open between the two side skins.
  const frames = [
    [-0.92, 0.397, 0.327, -0.345],
    [-0.46, 0.397, 0.327, -0.385],
    [0.36, 0.397, 0.327, -0.375],
    [0.86, 0.397, 0.346, -0.341],
    [1.36, 0.353, 0.428, -0.29],
    [2.24, 0.269, 0.392, -0.198],
    [3.5, 0.15, 0.262, -0.071],
    [4.085, 0.079, 0.185, -0.006],
    [4.195, 0.018, 0.155, 0.002],
  ]
  for (const s of [-1, 1]) {
    const side = livery(m, s)
    const profile = [
      [0, -0.05],
      [0.6, -0.037],
      [0.92, 0],
      [1, 0.12],
      [1.014, 0.5],
      [1, 1],
    ]
    loft(body, side, frames.length, profile.length, (i, j) => {
      const [z, w, top, bottom] = frames[i],
        [frac, f] = profile[j]
      const y = bottom + (top - bottom) * f
      return [s * w * frac, y, z, (180 + 190 * z) / 1024, (95 + 190 * y) / 320]
    })
    // Top of the rear fuselage, including the raked triangular window.
    const roof = [
      [0.84, 0.397, 1.006, 0.346],
      [1.36, 0.353, 0.791, 0.428],
      [2.24, 0.269, 0.551, 0.392],
      [3.5, 0.15, 0.329, 0.262],
      [4.085, 0.079, 0.207, 0.185],
      [4.195, 0.018, 0.16, 0.155],
    ]
    loft(body, m.linen, roof.length, 4, (i, j) => {
      const [z, w, high, low] = roof[i]
      return [
        s * w * [0, 0.55, 0.88, 1][j],
        high - (high - low) * [0, 0.053, 0.178, 0.31][j],
        z,
        z,
        j / 4,
      ]
    })
    loft(body, side, roof.length - 1, 2, (i, j) => {
      const [z, w, high, low] = roof[i + 1]
      const y = j ? high - (high - low) * 0.31 : low
      return [s * w, y, z, (180 + 190 * z) / 1024, (95 + 190 * y) / 320]
    })
    const corners: [Point, Point, Point, Point] = [
      [s * 0.397, 0.346, 0.84],
      [s * 0.353, 0.428, 1.36],
      [s * 0.353, 0.678, 1.36],
      [s * 0.397, 0.801, 0.84],
    ]
    sheet(body, m.glass, ...corners)
    for (let i = 0; i < 4; i++) rod(body, m.yellow, corners[i], corners[(i + 1) % 4], 0.018)
    for (const z of [-0.91, 0.85])
      rod(body, m.yellow, [s * 0.397, -0.32, z], [s * 0.397, 0.329, z], 0.013)
    rod(body, m.yellow, [s * 0.394, 0.32, -0.92], [s * 0.394, 0.327, 0.36], 0.018)
    rod(body, m.yellow, [s * 0.394, 0.327, 0.36], [s * 0.395, 0.347, 0.86], 0.018)
    for (let j = 0; j < 6; j++) {
      const [z, w, top, bottom] = frames[j + 2],
        [z1, w1, top1, bottom1] = frames[j + 3]
      rod(
        body,
        m.linen,
        [s * w * 1.014, (top + bottom) / 2, z],
        [s * w1 * 1.014, (top1 + bottom1) / 2, z1],
        0.0028,
      )
    }
  }
  // Right clamshell door seam, piano hinge, grab handle and serrated step.
  for (const z of [-0.46, 0.36]) {
    rod(body, m.rim, [0.4, 0.317, z], [0.406, -0.31, z], 0.004)
    rod(body, m.metal, [0.404, -0.328, z], [0.565, -0.51, z], 0.014)
    for (const y of [0.99, -0.329])
      rod(body, m.metal, [0.405, y, z - 0.058], [0.405, y, z + 0.058], 0.013)
  }
  box(body, m.rim, 0.402, -0.315, -0.05, 0.012, 0.009, 0.81)
  rod(body, m.metal, [0.41, 0.243, 0.246], [0.451, 0.243, 0.246], 0.016)
  rod(body, m.metal, [0.451, 0.243, 0.246], [0.449, 0.235, 0.111], 0.014, 0.01)
  box(body, m.rim, 0.564, -0.51, -0.05, 0.112, 0.026, 0.88)
  for (let i = 0; i < 30; i++)
    box(body, m.metal, 0.564, -0.493, -0.46 + 0.028 * i, 0.106, 0.007, 0.011)
  for (const z of [2.77, 2.99]) rod(body, m.yellow, [-0.19, 0.018, z], [-0.313, 0.018, z], 0.012)
  rod(body, m.yellow, [-0.313, 0.018, 2.77], [-0.313, 0.018, 2.99], 0.012)
}

function emblem(m: Finishes) {
  const c = canvas(256)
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
  return new T.MeshStandardMaterial({ map: texture(c), alphaTest: 0.45, roughness: 0.8 })
}

export function empennage(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const rudder = group(root),
    stab = group(root),
    elevator = group(root)
  const wires: { anchor: T.Vector3; tip: T.Vector3; parent: T.Group; radius: number }[] = []
  function cable(parent: T.Group, start: Point, end: Point, radius = 0.004) {
    wires.push({ parent, anchor: new T.Vector3(...start), tip: new T.Vector3(...end), radius })
  }
  // Rounded, fabric-covered outlines in the yz and xz planes.
  function surface(parent: T.Group, points: number[][], vertical: boolean) {
    const g = new T.ExtrudeGeometry(new T.Shape(points.map(([x, y]) => new T.Vector2(x, y))), {
      depth: 0.024,
      bevelThickness: 0.013,
      bevelSize: 0.014,
      bevelSegments: 3,
    })
    const uv = g.getAttribute('uv')
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        (vertical ? uv.getY(i) : uv.getX(i)) / 0.261,
        (vertical ? uv.getX(i) : uv.getY(i)) / 1.42,
      )
    g.translate(0, 0, -0.012)
    if (vertical) g.rotateY(-Math.PI / 2)
    else {
      g.rotateX(Math.PI / 2)
      g.translate(0, 0.135, 0)
    }
    mesh(parent, g, tape)
  }
  surface(
    body,
    [
      [2.89, 0.395],
      [3.27, 0.397],
      [3.58, 0.514],
      [3.78, 0.743],
      [3.94, 1.017],
      [4.058, 1.15],
      [4.183, 1.211],
      [4.204, 0.128],
      [3.53, 0.17],
    ],
    true,
  )
  surface(
    rudder,
    [
      [4.236, 1.222],
      [4.388, 1.231],
      [4.506, 1.201],
      [4.589, 1.148],
      [4.643, 1.04],
      [4.668, 0.818],
      [4.668, 0.26],
      [4.648, 0.101],
      [4.559, -0.031],
      [4.452, -0.093],
      [4.239, -0.096],
    ],
    true,
  )
  const logo = emblem(m)
  for (const s of [-1, 1]) {
    mesh(rudder, new T.PlaneGeometry(0.315, 0.315), logo, s * 0.026, 0.869, 4.435).rotation.y =
      (s * Math.PI) / 2
    surface(
      stab,
      [
        [0.045, 3.27],
        [0.61, 3.375],
        [1.057, 3.509],
        [1.32, 3.626],
        [1.455, 3.748],
        [1.522, 3.904],
        [1.528, 4.008],
        [0.045, 4.008],
      ].map(([x, y]) => [s * x, y]),
      false,
    )
    surface(
      elevator,
      [
        [0.11, 4.046],
        [1.528, 4.046],
        [1.499, 4.218],
        [1.411, 4.334],
        [1.249, 4.398],
        [0.411, 4.445],
        [0.15, 4.317],
      ].map(([x, y]) => [s * x, y]),
      false,
    )
    for (const x of [0.22, 0.88, 1.4]) {
      rod(stab, m.metal, [s * x, 0.135, 3.992], [s * x, 0.135, 4.055], 0.012)
      rod(stab, m.metal, [s * x - 0.026, 0.135, 4.027], [s * x + 0.026, 0.135, 4.027], 0.014)
    }
    for (const z of [3.72, 3.967]) {
      cable(stab, [s * 0.014, 0.818, 4.069], [s * 1.226, 0.145, z])
      cable(stab, [s * 0.018, -0.063, 4.196], [s * 1.226, 0.122, z])
    }
    // Opposed elevator horns and the two ends of the rudder crossbar.
    const eye: Point = [s * 0.174, 0.135 + s * 0.173, 4.027]
    for (const z of [4.044, 4.137]) rod(elevator, m.metal, [eye[0], 0.135, z], eye, 0.012, 0.007)
    sphere(elevator, m.metal, ...eye, 0.012, 0.012, 0.012)
    const guide: Point = [s * 0.198, 0.135 + s * 0.192, 3.01]
    sphere(body, m.rim, ...guide, 0.011, 0.013, 0.032)
    cable(elevator, guide, eye)
    const horn: Point = [s * 0.185, -0.036, 4.244]
    for (const z of [4.241, 4.355]) rod(rudder, m.metal, [0, -0.036, z], horn, 0.012, 0.007)
    sphere(rudder, m.metal, ...horn, 0.013, 0.013, 0.013)
    cable(rudder, [s * 0.27, 0.005, 2.24], horn)
  }
  // Close the tapered fuselage at the post, ahead of the rudder sweep.
  rod(body, m.yellow, [0, -0.073, 4.185], [0, 0.18, 4.185], 0.02)
  for (const y of [0.17, 0.54, 1.069]) {
    const z = 4.22 - 0.01 * (y - 0.135)
    rod(body, m.yellow, [0, y, z - 0.053], [0, y, z], 0.015)
    rod(body, m.metal, [0, y - 0.025, z], [0, y + 0.025, z], 0.014)
    rod(rudder, m.metal, [0, y, z], [0, y, z + 0.051], 0.011)
  }
  rod(rudder, m.metal, [0, 1.226, 4.364], [0, 1.257, 4.364], 0.036)
  sphere(rudder, m.red, 0, 1.263, 4.364, 0.031, 0.026, 0.031)

  // The jackscrew moves the leading edge about the rear spar. Elevator
  // deflection is relative to that incidence, on the same transverse axis.
  const rear: Point = [0, 0.135, 4.027]
  const incidence = hinge(stab, 'Stabilizer', rear, new T.Vector3(1, 0, 0))
  const pitch = hinge(elevator, 'Elevator', rear, new T.Vector3(1, 0, 0))
  const yaw = hinge(rudder, 'Rudder', [0, 0.135, 4.22], new T.Vector3(0, 1, -0.01))

  // All stays and cables share one draw. Keep the fixed fairleads in aircraft
  // space and follow each moving attachment without allocating per frame.
  const cables = new T.InstancedMesh(new T.CylinderGeometry(1, 1, 1, 6), m.rim, wires.length)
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
      link.scale.set(radius, delta.length(), radius)
      link.quaternion.setFromUnitVectors(up, delta.normalize())
      link.updateMatrix()
      cables.setMatrixAt(i, link.matrix)
    }
    cables.instanceMatrix.needsUpdate = true
  }
  rig()
  return (motion: ControlMotion) => {
    const angle = -motion.trim * rad * (motion.trim > 0 ? 4 : 2.5)
    incidence(angle)
    pitch(angle - motion.pitch * rad * (motion.pitch > 0 ? 25 : 15))
    yaw(motion.rudder * rad * 25)
    rig()
  }
}
