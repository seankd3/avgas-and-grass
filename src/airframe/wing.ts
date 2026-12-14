import * as T from 'three'
import { box, mesh, rod, sphere } from '../shapes'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { loft } from './skin'

// One bay of doped fabric. Offset stitches are pressed through the pinked tape.
export function ribFinish(m: Finishes) {
  const c = canvas(128, 768),
    rng = random(214)
  const shade = c.createLinearGradient(0, 0, 128, 0)
  for (const [at, col] of [
    [0, '#ffe7b6'],
    [0.065, '#fff9df'],
    [0.078, '#c39a58'],
    [0.105, '#ffedc5'],
    [0.45, '#fff8e6'],
    [0.89, '#fff5da'],
    [0.92, '#dfbf7b'],
    [0.94, '#fff8de'],
    [1, '#ffe7b6'],
  ] as const)
    shade.addColorStop(at, col)
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 768)
  for (let y = 0; y < 768; y += 4) {
    c.fillStyle = '#ffeac7'
    c.fillRect(9, y, 2, 2)
    c.fillRect(117, y, 2, 2)
  }
  for (let y = 14; y < 768; y += 32)
    for (const x of [0, 128]) {
      c.fillStyle = '#c49052'
      c.fillRect(x - 4, y, 8, 3)
      c.fillStyle = '#fff'
      c.fillRect(x - 4, y, 8, 1.8)
    }
  for (let i = 0; i < 4200; i++) {
    c.fillStyle = '#946a3822'
    c.fillRect(rng() * 128, rng() * 768, rng() * 2, 1)
  }
  const paint = m.linen.clone()
  paint.map = texture(c)
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.bumpMap = paint.map
  paint.bumpScale = 0.0017
  return paint
}

const span = 5.372,
  chord = 1.638
function section(x: number, t: number, side: number) {
  const tip = Math.max(0, (x - 4.63) / (span - 4.63))
  const taper = Math.sqrt(Math.max(0.0001, 1 - tip * tip))
  const root = 0.218 * Math.max(0, 1 - (x - 0.397) / 0.385) ** 2
  const z = -0.778 + root + (chord - root) * (0.42 + (t - 0.42) * taper)
  // Cambered, flat-bottomed section with a soft scallop between ribs.
  const thickness =
    0.775 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1015 * t ** 4)
  const sag = 0.0035 * Math.sin((Math.PI * (x - 0.397)) / 0.31) ** 2 * Math.sin(Math.PI * t)
  const y =
    1.038 +
    0.023 * (x - 0.397) -
    0.038 * t +
    taper * (0.157 * t * (1 - t) + side * (thickness + 0.003 - sag))
  return { y, z }
}
export function wings(body: T.Group, m: Finishes, tape: T.Material) {
  const skin = m.linen.clone()
  skin.color.setHex(0xf3a916)
  for (const s of [-1, 1]) {
    const stations: number[] = []
    for (let i = 0; i <= 54; i++) stations.push(0.397 + (i * 0.31) / 4)
    for (let i = 0; i <= 15; i++) stations.push(4.63 + 0.742 * Math.sin((i * Math.PI) / 30))
    // Wrap from the trailing edge over the nose, back to the aileron.
    loft(body, tape, stations.length, 51, (i, j) => {
      const x = stations[i],
        t = 0.5 + 0.5 * Math.cos((j * Math.PI) / 25)
      const { y, z } = section(x, t, j <= 25 ? 1 : -1)
      return [s * x, y, z, (x - 0.397) / 0.31, t]
    })
    for (const x of [0.397, span]) {
      loft(body, skin, 26, 2, (i, j) => {
        const t = 0.5 - 0.5 * Math.cos((i * Math.PI) / 25)
        const { y, z } = section(x, t, j ? 1 : -1)
        return [s * x, y, z, t, j]
      })
    }
    for (const side of [-1, 1]) {
      const mark = (x: number, t: number) => {
        const { y, z } = section(x, t, side)
        return [s * x, y + side * 0.002, z]
      }
      for (const [a, b] of [
        [0.57, 2.81],
        [2.83, 4.69],
      ]) {
        rod(body, m.rim, mark(a, 0.764), mark(b, 0.764), 0.004)
        for (const x of [a, b]) rod(body, m.rim, mark(x, 0.764), mark(x, 1), 0.003)
        for (let i = 0; i < 3; i++) {
          const x = a + 0.15 + (i * (b - a - 0.3)) / 2
          rod(body, m.yellow, mark(x, 0.736), mark(x, 0.799), 0.012)
        }
      }
      rod(body, skin, mark(0.42, 1), mark(4.63, 1), 0.006)
      // Removable tank cover between spars.
      for (const t of [0.195, 0.69]) rod(body, skin, mark(0.44, t), mark(1.62, t), 0.004)
      for (const x of [0.44, 1.62])
        for (let i = 4; i < 14; i++) rod(body, skin, mark(x, i * 0.05), mark(x, (i + 1) * 0.05), 0.004)
    }
    const cap = s * 1.13,
      { y, z } = section(1.13, 0.29, 1)
    rod(body, m.seal, [cap, y - 0.006, z], [cap, y + 0.008, z], 0.074, 0.07, 32)
    rod(body, m.metal, [cap, y + 0.008, z], [cap, y + 0.022, z], 0.056, 0.053, 32)
    box(body, m.rim, cap, y + 0.026, z, 0.071, 0.012, 0.015)
    rod(body, m.metal, [cap, y + 0.028, z], [cap, y + 0.097, z], 0.006)
    rod(body, m.metal, [cap, y + 0.097, z], [cap, y + 0.097, z - 0.045], 0.006)
    sphere(body, m.rim, s * 5.353, 1.135, -0.108, 0.043, 0.032, 0.079)
    sphere(body, s === 1 ? 0x14885b : m.red, s * 5.377, 1.136, -0.126, 0.031, 0.026, 0.055)
    // Streamlined lift struts, fork ends and triangulated jury struts.
    const joints: number[][] = []
    for (const t of [0.165, 0.68]) {
      const { y, z } = section(3.61, t, -1)
      const anchor = [s * 0.379, -0.34, -0.395]
      const end = [s * 3.61, y, z]
      const at = (f: number) => anchor.map((v, i) => v + (end[i] - v) * f)
      const spar = rod(body, m.yellow, at(0.022), at(0.987), 0.022, 0.023, 14)
      spar.scale.z = 1.92
      for (const f of [0, 0.967]) {
        rod(body, m.rim, at(f), at(f + 0.033), 0.021)
        rod(body, m.metal, at(f + 0.009), at(f + 0.015), 0.026)
      }
      const joint = at(0.485)
      joints.push(joint)
      rod(body, m.yellow, joint, [joint[0], section(1.946, t, -1).y, z], 0.012)
      rod(body, m.metal, at(0.478), at(0.493), 0.03).scale.z = 1.55
      const far = section(1.946, 0.845 - t, -1)
      rod(body, m.yellow, joint, [joint[0], far.y, far.z], 0.008)
    }
    rod(body, m.yellow, joints[0], joints[1], 0.011)
    if (s < 0) {
      box(body, m.rim, -3.98, 1.111, -0.77, 0.38, 0.096, 0.029)
      for (const x of [-3.9, -4.06]) {
        sphere(body, m.metal, x, 1.114, -0.79, 0.065, 0.046, 0.019)
        mesh(body, new T.TorusGeometry(0.055, 0.004, 6, 24), m.seal, x, 1.114, -0.796).scale.y = 0.82
      }
      rod(body, m.metal, [-2.32, 1, -0.51], [-2.32, 0.84, -0.51], 0.009)
      rod(body, m.metal, [-2.32, 0.84, -0.51], [-2.32, 0.84, -0.92], 0.008)
    }
  }
}
