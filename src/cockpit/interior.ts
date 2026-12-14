import * as T from 'three'
import type { Plane } from '../flight'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { canvas, texture, type Finishes } from './materials'
import { instrumentPanel } from './panel'
import { sheet, type Point } from '../airframe/skin'

function footwell(fixed: T.Group, m: Finishes) {
  box(fixed, m.pad, 0, -0.336, 0.103, 0.736, 0.034, 1.93)
  box(fixed, m.pad, 0, -0.008, -0.883, 0.769, 0.657, 0.031)
  for (const s of [-1, 1]) {
    const x = s * 0.149
    box(fixed, m.rim, x, -0.315, -0.505, 0.187, 0.011, 0.566)
    for (let i = -4; i <= 4; i++) box(fixed, m.seal, x + i * 0.018, -0.308, -0.505, 0.009, 0.003, 0.512)
    // Pivoting stirrup, serrated foot bar and individual heel brake.
    for (const t of [-1, 1])
      rod(fixed, m.tube, [x + t * 0.062, -0.316, -0.609], [x + t * 0.062, -0.138, -0.722], 0.009)
    rod(fixed, m.metal, [x - 0.077, -0.136, -0.72], [x + 0.077, -0.136, -0.72], 0.016)
    for (let i = -6; i <= 6; i++)
      rod(fixed, m.seal, [x + i * 0.01, -0.136, -0.72], [x + i * 0.01 + 0.006, -0.136, -0.72], 0.017)
    rod(fixed, m.metal, [x, -0.312, -0.448], [x, -0.261, -0.55], 0.014)
    box(fixed, m.metal, x, -0.257, -0.548, 0.093, 0.014, 0.075).rotation.x = 0.42
    for (let j = -2; j <= 2; j++)
      box(fixed, m.seal, x, -0.25 - j * 0.006, -0.547 + j * 0.013, 0.083, 0.005, 0.006)
    for (const y of [-0.179, -0.132])
      rod(fixed, m.rim, [s * 0.279, y, -0.87], [s * 0.279, y, -0.495], 0.011)
  }
  for (let i = 0; i < 5; i++)
    rod(
      fixed,
      m.pad,
      [0, -0.32 + i * 0.02, -0.335],
      [0, -0.3 + i * 0.02, -0.335],
      0.093 - i * 0.014,
      0.068 - i * 0.012,
      16,
    )
  rod(fixed, m.tube, [0, -0.223, -0.335], [0, 0.152, -0.359], 0.015)
  rod(fixed, m.metal, [0, 0.146, -0.358], [0, 0.16, -0.358], 0.021)
  rod(fixed, m.seal, [0, 0.16, -0.358], [0, 0.289, -0.327], 0.021, 0.024, 16)
  for (let j = 0; j < 5; j++)
    rod(
      fixed,
      m.rubber,
      [0, 0.17 + j * 0.022, -0.356 + j * 0.005],
      [0, 0.177 + j * 0.022, -0.354 + j * 0.005],
      0.023,
      0.023,
      16,
    )
  sphere(fixed, m.rim, 0, 0.291, -0.327, 0.026, 0.022, 0.026)
  rod(fixed, m.red, [0, 0.3, -0.329], [0, 0.317, -0.329], 0.01)
  for (const z of [0.09, 0.692]) {
    box(fixed, m.seat, 0, -0.006, z, 0.43, 0.096, 0.43)
    for (const s of [-1, 1]) {
      sphere(fixed, m.seat, s * 0.207, 0.018, z, 0.052, 0.068, 0.215)
      rod(fixed, m.tube, [s * 0.174, -0.315, z - 0.147], [s * 0.174, 0.013, z + 0.128], 0.013)
    }
    const back = group(fixed, 0, 0.292, z + 0.176)
    back.rotation.x = 0.14
    box(back, m.seat, 0, 0, 0, 0.408, 0.563, 0.084)
    for (let i = -3; i <= 3; i++) {
      sphere(back, m.seat, i * 0.06, 0.007, -0.041, 0.039, 0.286, 0.024)
      rod(back, m.stitch, [i * 0.06, 0.263, -0.052], [i * 0.06, 0.265, -0.052], 0.002)
    }
    for (const s of [-1, 1]) {
      sphere(back, m.seat, s * 0.207, 0.006, 0, 0.041, 0.29, 0.062)
      rod(back, m.stitch, [s * 0.214, -0.21, -0.056], [s * 0.214, 0.221, -0.056], 0.002)
      box(back, m.rubber, s * 0.114, 0.043, -0.07, 0.042, 0.512, 0.008).rotation.z = -s * 0.18
      box(back, m.metal, s * 0.1, -0.064, -0.077, 0.053, 0.035, 0.007)
    }
  }
}

function controls(parent: T.Group, fixed: T.Group, m: Finishes) {
  const placard = canvas(512, 256)
  placard.fillStyle = '#191916'
  placard.fillRect(0, 0, 512, 256)
  placard.textAlign = 'center'
  placard.fillStyle = '#f7e7b8'
  placard.font = 'bold 31px monospace'
  placard.fillText('IDLE  ◀   THROTTLE   ▶  OPEN', 256, 39, 466)
  placard.fillText('R       BOTH       L', 256, 104)
  placard.fillStyle = '#f57252'
  placard.fillText('OFF', 256, 235)
  const mat = new T.MeshStandardMaterial({ map: texture(placard), roughness: 0.65 })
  function sign(y: number, z: number, w: number, h: number, low: number, high: number) {
    const g = new T.PlaneGeometry(w, h),
      uv = g.getAttribute('uv')
    for (let i = 0; i < 4; i++) uv.setY(i, low + (high - low) * uv.getY(i))
    mesh(fixed, g, mat, -0.344, y, z).rotation.y = Math.PI / 2
  }
  sign(0.221, -0.249, 0.31, 0.043, 0.75, 1)
  sign(0.059, -0.379, 0.145, 0.157, 0, 0.75)
  box(fixed, m.rim, -0.359, 0.164, -0.25, 0.032, 0.065, 0.332)
  box(fixed, m.seal, -0.341, 0.17, -0.25, 0.005, 0.018, 0.273)
  for (const z of [-0.401, -0.098])
    rod(fixed, m.metal, [-0.347, 0.168, z], [-0.335, 0.168, z], 0.006, 0.006, 6)
  const throttle = group(parent, -0.34, 0.17, -0.153)
  rod(throttle, m.metal, [0, 0, 0], [0.067, 0.137, 0], 0.009)
  sphere(throttle, m.seal, 0.069, 0.146, 0, 0.037, 0.037, 0.037)
  rod(throttle, m.metal, [0.103, 0.146, 0], [0.107, 0.146, 0], 0.012)
  bake(throttle, true)
  rod(fixed, m.rim, [-0.354, 0.044, -0.379], [-0.334, 0.044, -0.379], 0.052, 0.049, 24)
  rod(fixed, m.metal, [-0.335, 0.044, -0.379], [-0.314, 0.044, -0.379], 0.022, 0.022, 6)
  box(fixed, m.red, -0.305, 0.057, -0.379, 0.022, 0.086, 0.02)
  const crank = group(parent, -0.224, 0.985, 0.094)
  rod(fixed, m.tube, [-0.32, 1.018, 0.094], [-0.219, 1.018, 0.094], 0.014)
  rod(fixed, m.rim, [-0.224, 1.026, 0.094], [-0.224, 0.99, 0.094], 0.034, 0.026, 20)
  rod(crank, m.metal, [0, 0.012, 0], [0, -0.021, 0], 0.012)
  rod(crank, m.metal, [0, -0.021, 0], [0.081, -0.021, 0], 0.009)
  rod(crank, m.seal, [0.081, -0.021, 0], [0.081, -0.068, 0], 0.012, 0.016, 16)
  bake(crank, true)
  return (p: Plane) => {
    throttle.position.z = -0.136 - p.throttle * 0.231
    crank.rotation.y = p.trim * Math.PI * 6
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
  const paper = new T.MeshStandardMaterial({ map: texture(c), roughness: 0.93, side: T.DoubleSide })
  const card = mesh(fixed, new T.PlaneGeometry(0.264, 0.149), paper, 0.334, 0.091, -0.077)
  card.rotation.y = -Math.PI / 2
  card.rotateZ(0.063)
  rod(fixed, m.yellow, [0.333, 0.029, 0.071], [0.333, 0.195, 0.103], 0.005, 0.005, 6)
  rod(fixed, m.metal, [0.333, 0.195, 0.103], [0.333, 0.208, 0.106], 0.005)
  rod(fixed, m.red, [0.333, 0.208, 0.106], [0.333, 0.217, 0.108], 0.005)
}

function glazing(fixed: T.Group, m: Finishes) {
  const header = (s: number): Point => [s * 0.397, 1.014, -0.563]
  const post = (s: number): Point => [s * 0.397, 0.329, -0.92]
  sheet(fixed, m.glass, post(-1), post(1), header(1), header(-1))
  rod(fixed, m.tube, header(-1), header(1), 0.014, 0.014, 16)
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
    rod(fixed, m.tube, post(s), header(s), 0.016, 0.016, 16)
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
    const top: Point = [s * 0.366, 1.012, -0.558],
      foot: Point = [s * 0.024, 0.43, -0.843]
    rod(fixed, m.tube, foot, top, 0.0105, 0.0105, 14)
    for (const t of [0.05, 0.935]) {
      const start = new T.Vector3(...foot).lerp(new T.Vector3(...top), t)
      rod(
        fixed,
        m.rim,
        start.toArray(),
        start
          .clone()
          .lerp(new T.Vector3(...top), 0.032 / (1 - t))
          .toArray(),
        0.0125,
      )
    }
    sheet(fixed, m.glass, post(s), [x, 0.327, 0.36], [x, 1.014, 0.36], header(s))
    sheet(fixed, m.glass, [x, 0.327, 0.36], [x, 0.346, 0.84], [x, 1.014, 0.84], [x, 1.014, 0.36])
    rod(fixed, m.tube, [x, 0.327, 0.36], [x, 1.014, 0.36], 0.015)
    rod(fixed, m.yellow, [x, 0.346, 0.84], [x, 1.014, 0.84], 0.021)
    rod(fixed, m.tube, header(s), [x, 1.014, 0.84], 0.015)
    rod(fixed, m.tube, [s * 0.309, 1.016, -0.558], [s * 0.309, 1.016, 0.687], 0.012)
    box(fixed, m.fabric, s * 0.353, 1.034, 0.111, 0.089, 0.034, 1.34)
    box(fixed, m.yellow, s * 0.353, 1.056, 0.111, 0.089, 0.012, 1.34)
    for (let i = 0; i < 41; i++)
      box(fixed, m.stitch, s * 0.322, 1.014, -0.523 + i * 0.03, 0.002, 0.002, 0.017)
    box(fixed, m.pad, s * 0.379, -0.016, -0.022, 0.023, 0.662, 1.763)
    box(fixed, m.seat, s * 0.36, 0.271, -0.02, 0.019, 0.066, 1.704)
    rod(fixed, m.stitch, [s * 0.349, 0.285, -0.82], [s * 0.349, 0.285, 0.81], 0.0015)
    box(fixed, m.tube, s * 0.376, 0.313, -0.022, 0.035, 0.032, 1.741)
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
      rod(fixed, m.tube, [s * 0.362, -0.296, z], [s * 0.362, 0.242, z], 0.012)
    // Tank outlet fittings and protected glass fuel sight tube.
    const z = -0.226
    box(fixed, m.rim, s * 0.376, 0.903, z, 0.034, 0.206, 0.066)
    box(fixed, m.stitch, s * 0.357, 0.903, z, 0.006, 0.178, 0.046)
    for (let i = -4; i <= 4; i++)
      box(fixed, m.seal, s * 0.352, 0.903 + i * 0.019, z, 0.003, 0.003, i % 2 ? 0.028 : 0.043)
    for (const y of [0.82, 0.986]) {
      rod(fixed, m.metal, [x, y, z], [s * 0.327, y, z], 0.011, 0.011, 6)
      rod(fixed, m.rim, [s * 0.327, y - 0.014, z], [s * 0.327, y + 0.014, z], 0.014, 0.014, 6)
    }
    for (const y of [0.814, 0.989]) {
      rod(fixed, m.metal, [s * 0.372, y, z + 0.024], [s * 0.354, y, z + 0.024], 0.004, 0.004, 6)
      rod(fixed, m.metal, [s * 0.372, y, z - 0.024], [s * 0.354, y, z - 0.024], 0.004, 0.004, 6)
    }
    rod(fixed, m.glass, [s * 0.327, 0.829, z], [s * 0.327, 0.978, z], 0.01)
    rod(fixed, m.metal, [s * 0.327, 0.829, z], [s * 0.327, 0.978, z], 0.0025)
    rod(fixed, m.red, [s * 0.327, 0.832, z], [s * 0.327, 0.931, z], 0.0065)
    rod(fixed, m.stitch, [s * 0.32, 0.834, z + 0.003], [s * 0.32, 0.972, z + 0.003], 0.0009)
    rod(fixed, m.seal, [s * 0.327, 0.93, z], [s * 0.327, 0.937, z], 0.008)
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
  rod(fixed, m.tube, [-0.392, 1.015, 0.665], [0.392, 1.015, 0.665], 0.016)
  box(fixed, m.yellow, 0, 1.025, 0.769, 0.796, 0.044, 0.21)
  box(fixed, m.fabric, 0, 0.663, 0.846, 0.768, 0.684, 0.035)
  box(fixed, m.pad, 0, -0.014, 0.979, 0.734, 0.682, 0.077)
  for (const s of [-1, 1])
    rod(fixed, m.tube, [s * 0.389, 1.009, 0.655], [-s * 0.386, 0.337, 0.823], 0.012)
}

export function cockpitInterior(root: T.Group, fixed: T.Group, m: Finishes) {
  const instruments = instrumentPanel(root, fixed, m)
  footwell(fixed, m)
  glazing(fixed, m)
  mapPocket(fixed, m)
  const move = controls(root, fixed, m)
  return (p: Plane, running: boolean) => {
    instruments(p, running)
    move(p)
  }
}
