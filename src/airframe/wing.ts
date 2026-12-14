import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { hinge, loft } from './skin'
import type { ControlMotion } from './controls'
import { anchors } from './lights'
import { rad } from '../flight'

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
  const relief = canvas(128, 768)
  relief.fillStyle = '#6f6f6f'
  relief.fillRect(0, 0, 128, 768)
  for (const x of [0, 128]) {
    const sign = x ? -1 : 1
    for (let y = 0; y < 768; y++) {
      const tooth = 10 + Math.abs((y % 6) - 3)
      relief.fillStyle = '#bcbcbc'
      relief.fillRect(x, y, sign * tooth, 1)
      c.fillStyle = '#edd6af'
      c.fillRect(x + sign * tooth, y, sign, 1)
    }
    for (let y = 14; y < 768; y += 32) {
      relief.fillStyle = '#fff'
      relief.fillRect(x, y, sign * 4, 2)
      c.fillStyle = '#d9ab66'
      c.fillRect(x, y, sign * 4, 3)
      c.fillStyle = '#fffee9'
      c.fillRect(x, y, sign * 4, 1.7)
    }
  }
  for (let i = 0; i < 4200; i++) {
    c.fillStyle = '#946a3822'
    c.fillRect(rng() * 128, rng() * 768, rng() * 2, 1)
  }
  const paint = m.linen.clone()
  paint.map = texture(c)
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.bumpMap = new T.CanvasTexture(relief.canvas)
  paint.bumpMap.wrapS = paint.bumpMap.wrapT = T.RepeatWrapping
  paint.bumpMap.anisotropy = 4
  paint.bumpScale = 0.0011
  paint.roughness = 0.84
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
// Cut the bays at a constant aircraft Z, including where the root and tip
// change chord. Each movable surface has its own rolled nose and end ribs.
const sparZ = 0.46,
  noseZ = 0.472,
  radius = 0.043
function panel(
  parent: T.Group,
  tape: T.Material,
  s: number,
  stations: number[],
  part: 'wing' | 'end' | 'control',
) {
  const moving = part === 'control'
  const count = moving ? 14 : 22
  function sample(x: number, i: number, side: number): [number, number, number, number, number] {
    const leading = section(x, 0, side).z
    const length = section(x, 1, side).z - leading
    const f = 0.5 - 0.5 * Math.cos((i * Math.PI) / count)
    const start = moving ? (noseZ - leading) / length : 0
    const end = part === 'wing' ? (sparZ - leading) / length : 1
    const t = start + (end - start) * f
    let { y, z } = section(x, t, side)
    if (moving && z < noseZ + radius) {
      const center = (y + section(x, t, -side).y) / 2
      y = center + (y - center) * Math.sqrt(Math.max(0, 1 - ((noseZ + radius - z) / radius) ** 2))
    }
    return [s * x, y, z, (x - 0.397) / 0.31, t]
  }
  loft(parent, tape, stations.length, 2 * count + 1, (i, j) =>
    sample(stations[i], Math.abs(j - count), j <= count ? 1 : -1),
  )
  // Close the rear spar or trailing hem, and both exposed end ribs.
  loft(parent, tape, stations.length, 2, (i, j) => sample(stations[i], count, j ? 1 : -1))
  for (const x of [stations[0], stations[stations.length - 1]])
    loft(parent, tape, count + 1, 2, (i, j) => sample(x, i, j ? 1 : -1))
}

export function wings(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const moves: ((motion: ControlMotion) => void)[] = []
  for (const s of [-1, 1]) {
    const stations: number[] = []
    for (let i = 0; i <= 54; i++) stations.push(0.397 + (i * 0.31) / 4)
    for (let i = 0; i <= 15; i++) stations.push(4.63 + 0.742 * Math.sin((i * Math.PI) / 30))
    const between = (a: number, b: number) => [a, ...stations.filter((x) => x > a && x < b), b]
    panel(body, tape, s, between(0.397, 0.56), 'end')
    panel(body, tape, s, between(0.56, 4.7), 'wing')
    panel(body, tape, s, between(4.7, span), 'end')
    for (const [a, b, flap] of [
      [0.57, 2.81, true],
      [2.83, 4.69, false],
    ] as const) {
      const surface = group(root)
      panel(surface, tape, s, between(a, b), 'control')
      // The hinge follows wing dihedral. Flaps hang from the lower skin.
      const height = (x: number) => 1.036 + 0.023 * (x - 0.397) - (flap ? 0.049 : 0)
      const z = noseZ + radius
      for (const x of [a + 0.15, (a + b) / 2, b - 0.15]) {
        const y = height(x)
        rod(body, m.yellow, [s * x, y, sparZ - 0.04], [s * x, y, z], 0.012)
        rod(body, m.rim, [s * x - 0.025, y, z], [s * x + 0.025, y, z], 0.014)
        rod(surface, tape, [s * x, y, z], [s * x, y, z + 0.075], 0.012)
      }
      const name = (s < 0 ? 'Left ' : 'Right ') + (flap ? 'flap' : 'aileron')
      const rotate = hinge(surface, name, [s * a, height(a), z], new T.Vector3(1, s * 0.023, 0))
      moves.push(({ roll, flap: degrees }) => {
        const up = s * roll
        rotate(rad * (flap ? degrees : -up * (up > 0 ? 20 : 16)))
      })
    }
    // Rolled strips seal the curved wing root to the skylight. The removable
    // tank panel rests on the ribs, with its screws following the local camber.
    for (const side of [1, -1])
      loft(body, m.yellow, 33, 6, (i, j) => {
        const t = 0.5 - 0.5 * Math.cos((i * Math.PI) / 32)
        const x = [0.354, 0.375, 0.395, 0.409, 0.429, 0.445][j]
        const { y, z } = section(Math.max(x, 0.397), t, side)
        const lip = [0.001, 0.006, 0.011, 0.01, 0.006, 0.001][j]
        const base = 1.036 + side * 0.018
        return [s * x, T.MathUtils.lerp(base, y, Math.min(1, j / 3)) + side * lip, z, t, j / 5]
      })
    function panelAt(i: number, j: number): [number, number, number] {
      const x = 0.464 + (1.154 * i) / 18,
        t = 0.195 + (0.495 * j) / 12
      const { y, z } = section(x, t, 1)
      return [s * x, y + 0.005, z]
    }
    loft(body, m.yellow, 19, 13, (i, j) => [...panelAt(i, j), i / 18, j / 12])
    for (const edge of [0, 1]) {
      for (const spanwise of [true, false]) {
        const count = spanwise ? 18 : 12
        loft(body, m.yellow, count + 1, 2, (i, j) => {
          const [x, y, z] = spanwise ? panelAt(i, 12 * edge) : panelAt(18 * edge, i)
          return [x, y - j * 0.007, z, i / count, j]
        })
      }
    }
    for (let i = 0; i <= 18; i += 2)
      for (let j = 0; j <= 12; j += 2) {
        if (i > 0 && i < 18 && j > 0 && j < 12) continue
        const [x, y, z] = panelAt(i, j)
        rod(body, m.metal, [x, y - 0.002, z], [x, y + 0.001, z], 0.005, 0.004, 6)
      }
    const cap = s * 1.13,
      { y, z } = section(1.13, 0.29, 1)
    rod(body, m.seal, [cap, y - 0.006, z], [cap, y + 0.008, z], 0.074, 0.07, 32)
    rod(body, m.metal, [cap, y + 0.008, z], [cap, y + 0.022, z], 0.056, 0.053, 32)
    box(body, m.rim, cap, y + 0.026, z, 0.071, 0.012, 0.015)
    rod(body, m.metal, [cap, y + 0.028, z], [cap, y + 0.097, z], 0.006)
    rod(body, m.metal, [cap, y + 0.097, z], [cap, y + 0.097, z - 0.045], 0.006)
    sphere(body, m.rim, s * 5.353, 1.135, -0.108, 0.043, 0.032, 0.079)
    const nav = s < 0 ? anchors.navLeft : anchors.navRight
    const strobe = s < 0 ? anchors.strobeLeft : anchors.strobeRight
    sphere(body, s === 1 ? 0x14885b : m.red, ...nav.toArray(), 0.024, 0.023, 0.053)
    rod(body, m.rim, [s * 5.337, 1.136, -0.03], strobe.toArray(), 0.025, 0.022)
    sphere(body, m.metal, ...strobe.toArray(), 0.02, 0.021, 0.026)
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
      for (const { x } of anchors.landingLamps) {
        sphere(body, m.metal, x, 1.114, -0.79, 0.065, 0.046, 0.019)
        mesh(body, new T.TorusGeometry(0.055, 0.004, 6, 24), m.seal, x, 1.114, -0.796).scale.y =
          0.82
      }
      rod(body, m.rim, [-2.32, 1.04, -0.51], [-2.32, 0.966, -0.51], 0.032, 0.016)
      rod(body, m.rim, [-2.32, 0.84, -0.918], [-2.32, 0.84, -0.926], 0.005)
      rod(body, m.metal, [-2.32, 1, -0.51], [-2.32, 0.84, -0.51], 0.009)
      rod(body, m.metal, [-2.32, 0.84, -0.51], [-2.32, 0.84, -0.92], 0.008)
    }
  }
  return (motion: ControlMotion) => {
    for (const move of moves) move(motion)
  }
}
