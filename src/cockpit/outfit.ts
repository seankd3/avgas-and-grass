import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { box, group, mesh, rod, sphere } from '../shapes'
import { loft, sheet, type Point } from '../airframe/skin'
import type { Finishes } from './materials'
import type { Placard } from './placards'
import type { CockpitControls } from './interaction'

function cord(parent: T.Group, material: T.Material, radius: number, points: Point[], segments = 12) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)))
  mesh(parent, new T.TubeGeometry(path, segments, radius, 6), material)
}

function seat(fixed: T.Group, m: Finishes, z: number) {
  const base = group(fixed, 0, 0, z)
  mesh(base, new RoundedBoxGeometry(0.463, 0.104, 0.425, 2, 0.043), m.seat)
  const back = group(base, 0, 0.29, 0.176)
  back.rotation.x = 0.14
  mesh(back, new RoundedBoxGeometry(0.46, 0.556, 0.098, 2, 0.044), m.seat)
  // The pleats flatten out at the seams and bulge a little at the lumbar pad.
  loft(back, m.seat, 9, 49, (i, j) => {
    const u = i / 8,
      v = j / 48
    const bulge = 0.016 * Math.sin(Math.PI * u) ** 0.5 * (0.4 + 0.6 * Math.sin((Math.PI * j) / 8))
    return [v * 0.384 - 0.192, u * 0.484 - 0.242, -0.0495 - bulge, v, u]
  })
  for (const s of [-1, 1]) {
    rod(base, m.frame, [s * 0.174, -0.315, -0.147], [s * 0.174, 0.013, 0.128], 0.013)
    rod(base, m.frame, [s * 0.174, -0.315, 0.147], [s * 0.174, 0.013, -0.128], 0.013)
    cord(back, m.seat, 0.006, [
      [s * 0.216, -0.25, -0.039],
      [s * 0.216, 0.202, -0.039],
      [s * 0.198, 0.257, -0.039],
      [s * 0.163, 0.266, -0.039],
      [0, 0.266, -0.039],
    ])
    const strap = group(back, s * 0.11, 0, 0)
    strap.rotation.z = s * 0.125
    box(strap, m.webbing, 0, 0.014, -0.068, 0.047, 0.496, 0.005)
    box(strap, m.webbing, 0, 0.281, 0, 0.047, 0.005, 0.106)
    box(strap, m.webbing, 0, 0.178, 0.054, 0.047, 0.209, 0.005)
    cord(
      strap,
      m.webbing,
      0.003,
      [
        [0, 0.26, -0.068],
        [0, 0.28, -0.064],
        [0, 0.28, -0.048],
      ],
      4,
    )
    box(strap, m.webbing, 0, 0.272, -0.061, 0.047, 0.03, 0.005).rotation.x = 0.62
    for (const a of [-1, 1]) {
      box(strap, m.metal, a * 0.026, 0.062, -0.072, 0.006, 0.042, 0.009)
      box(strap, m.metal, 0, 0.062 + a * 0.018, -0.072, 0.052, 0.006, 0.009)
      box(strap, m.stitch, a * 0.02, 0.014, -0.071, 0.0008, 0.49, 0.001)
    }
    box(strap, m.webbing, 0, 0.032, -0.078, 0.045, 0.068, 0.004)
    box(base, m.webbing, s * 0.131, 0.056, 0.008, 0.204, 0.006, 0.048).rotation.y = -s * 0.29
    box(base, m.metal, s * 0.048, 0.062, -0.017, 0.061, 0.016, 0.054)
    box(base, m.rim, s * 0.049, 0.071, -0.017, 0.044, 0.004, 0.037)
  }
}

function baggage(fixed: T.Group, m: Finishes, label: Placard) {
  // Open shelf inside the glazed turtledeck. Keep everything below the
  // sloping fabric roof and aft of the rear passenger's shoulder harness.
  const shelf = group(fixed, 0, 0.46, 1.065)
  // Lined ceiling over the package tray hides the antenna foot.
  sheet(
    shelf,
    m.fabric,
    [-0.256, 0.503, -0.225],
    [0.256, 0.503, -0.225],
    [0.256, 0.284, 0.264],
    [-0.256, 0.284, 0.264],
  )
  box(shelf, m.pad, 0, -0.015, 0, 0.7, 0.03, 0.442)
  box(shelf, m.fabric, 0, 0.146, 0.226, 0.698, 0.33, 0.016)
  mesh(shelf, new RoundedBoxGeometry(0.59, 0.232, 0.335, 2, 0.088), m.fabric, 0, 0.115, -0.018)
  for (const s of [-1, 1]) {
    const x = s * 0.175
    box(shelf, m.webbing, x, 0.113, -0.197, 0.047, 0.255, 0.007).rotation.x = 0.26
    box(shelf, m.webbing, x, 0.236, 0.004, 0.047, 0.006, 0.35)
    box(shelf, m.metal, x, 0.154, -0.191, 0.059, 0.033, 0.014).rotation.x = 0.26
    box(shelf, m.seal, x, 0.157, -0.2, 0.04, 0.015, 0.005)
  }
  label(shelf, 'cargo', 0.232, 0.038, 0, 0.193, -0.189).rotation.y = Math.PI
  cord(shelf, m.rubber, 0.009, [
    [-0.072, 0.089, -0.182],
    [-0.04, 0.053, -0.214],
    [0.04, 0.053, -0.214],
    [0.072, 0.089, -0.182],
  ])
}

// The headset hangs on a hook behind the pilot's right shoulder. A takes it down and puts it on
// (the cabin goes quiet and the radio clear); A at the empty hook hangs it back.
function headset(fixed: T.Group, root: T.Group, m: Finishes, interaction: CockpitControls) {
  const hook = group(fixed, 0.284, 0.93, 0.525)
  const hang = group(root, 0.284, 0.93, 0.525)
  rod(hook, m.metal, [0.025, 0.092, 0], [0.025, -0.01, 0], 0.005)
  cord(hook, m.metal, 0.005, [
    [0.025, 0, 0],
    [0.02, -0.017, 0],
    [-0.015, -0.017, 0],
    [-0.022, 0, 0],
  ])
  const phones = group(hang)
  phones.rotation.y = 0.48
  const shell = m.rim.clone()
  shell.color.setHex(0x91a890)
  shell.metalness = 0.16
  for (const s of [-1, 1]) {
    cord(phones, m.metal, 0.0034, [
      [s * 0.103, -0.146, 0],
      [s * 0.101, -0.062, 0],
      [s * 0.075, -0.016, 0],
      [0, 0.002, 0],
    ])
    const cup = group(phones, s * 0.089, -0.171, 0)
    cup.rotation.z = -s * 0.17
    sphere(cup, shell, s * 0.01, 0, 0, 0.031, 0.065, 0.052)
    sphere(cup, m.seal, -s * 0.016, 0, 0, 0.02, 0.064, 0.053)
    sphere(cup, m.rubber, -s * 0.029, 0, 0, 0.009, 0.046, 0.036)
    for (const a of [-1, 1]) {
      rod(cup, m.rim, [s * 0.014, 0.06, 0], [s * 0.014, 0.01, a * 0.052], 0.004)
      rod(cup, m.metal, [s * 0.014, 0.01, a * 0.048], [s * 0.014, 0.01, a * 0.056], 0.007)
    }
    rod(cup, m.rim, [s * 0.039, 0.005, 0], [s * 0.046, 0.005, 0], 0.018, 0.016, 16)
  }
  mesh(phones, new RoundedBoxGeometry(0.134, 0.022, 0.045, 2, 0.01), m.seal)
  cord(phones, m.rim, 0.004, [
    [-0.135, -0.168, 0],
    [-0.133, -0.206, -0.081],
    [-0.075, -0.234, -0.135],
    [-0.009, -0.236, -0.151],
  ])
  sphere(phones, m.seal, -0.009, -0.236, -0.151, 0.026, 0.014, 0.015)
  cord(
    hang,
    m.seal,
    0.003,
    [
      [0.071, -0.2, -0.05],
      [0.067, -0.35, 0],
      [0.061, -0.564, -0.016],
      [0.064, -0.586, -0.09],
      [0.086, -0.575, -0.119],
    ],
    22,
  )
  interaction.bind('headset', hang, [0.03, -0.15, 0], 0.09, (s) => {
    hang.visible = !s.headset
  })
}

export function outfit(fixed: T.Group, root: T.Group, m: Finishes, label: Placard, interaction: CockpitControls) {
  seat(fixed, m, 0.09)
  seat(fixed, m, 0.556)
  baggage(fixed, m, label)
  headset(fixed, root, m, interaction)
  // A half-drawn canvas roller blind under the rear of the skylight.
  const shade = group(fixed, 0, 0.998, 0.602)
  rod(shade, m.metal, [-0.316, 0, 0], [0.316, 0, 0], 0.009)
  rod(shade, m.fabric, [-0.282, 0, 0], [0.282, 0, 0], 0.025, 0.025, 24)
  loft(shade, m.fabric, 17, 9, (i, j) => {
    const u = i / 16,
      v = j / 8
    return [
      (u - 0.5) * 0.56,
      -0.024 - 0.011 * Math.sin(v * Math.PI) + 0.002 * Math.sin(i * 1.9),
      -v * 0.42,
      u,
      v,
    ]
  })
  rod(shade, m.frame, [-0.299, -0.024, -0.42], [0.299, -0.024, -0.42], 0.008)
  for (const s of [-1, 1]) {
    box(shade, m.rim, s * 0.305, 0, 0, 0.018, 0.042, 0.032)
    rod(shade, m.metal, [s * 0.296, -0.024, -0.42], [s * 0.309, 0.017, -0.42], 0.005)
  }
  cord(shade, m.webbing, 0.004, [
    [-0.035, -0.024, -0.42],
    [0, -0.06, -0.426],
    [0.035, -0.024, -0.42],
  ])
  label(fixed, 'trim', 0.151, 0.033, -0.35, 1.016, 0.094).rotation.set(
    Math.PI / 2,
    Math.PI / 2,
    0,
    'YXZ',
  )
}
