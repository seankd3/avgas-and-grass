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
    [0, '#fff6e2'],
    [0.065, '#fff9df'],
    [0.078, '#ebca98'],
    [0.105, '#f7dfc3'],
    [0.15, '#f6e3cd'],
    [0.48, '#e7d8c7'],
    [0.86, '#fcf5e6'],
    [0.92, '#dcb786'],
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
  // Dirt collects beside the edge tapes. Sun-worn creases follow the
  // perimeter in chord coordinates even where the wingtip curves away.
  const hem = c.createLinearGradient(0, 0, 0, 768)
  for (const [t, col] of [
    [0, '#47321cb3'],
    [0.014, '#fff0bc4a'],
    [0.029, '#93643355'],
    [0.058, '#93521a00'],
    [0.935, '#61442500'],
    [0.97, '#724a2444'],
    [0.99, '#fff3bf88'],
    [1, '#53331d99'],
  ] as const)
    hem.addColorStop(t, col)
  c.fillStyle = hem
  c.fillRect(0, 0, 128, 768)
  for (let i = 0; i < 220; i++) {
    c.fillStyle = i % 2 ? '#874d2444' : '#fff9ea59'
    c.fillRect(
      128 * rng(),
      rng() > 0.5 ? rng() ** 3 * 50 : 768 - rng() ** 3 * 80,
      2 * rng(),
      6 * rng(),
    )
  }
  const paint = m.linen.clone()
  paint.map = texture(c)
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.bumpMap = new T.CanvasTexture(relief.canvas)
  paint.bumpMap.wrapS = paint.bumpMap.wrapT = T.RepeatWrapping
  paint.bumpMap.anisotropy = 4
  paint.bumpScale = 0.0011
  paint.roughness = 0.66
  return paint
}

const span = 5.372,
  chord = 1.638
// USA-35B ordinates, upper and lower, from the local reference section.
// Densely sampled at the rolled nose. Interpolate in sqrt(x) there so the
// tangent follows the leading edge all the way to the bottom skin.
const usa35b = [
  [0, 0, 0],
  [0.0125, 0.0239, -0.0173],
  [0.025, 0.0335, -0.0213],
  [0.05, 0.0476, -0.0248],
  [0.075, 0.0589, -0.0262],
  [0.1, 0.0669, -0.0269],
  [0.15, 0.078, -0.0276],
  [0.2, 0.0852, -0.027],
  [0.3, 0.09, -0.0261],
  [0.4, 0.0866, -0.025],
  [0.5, 0.0757, -0.0237],
  [0.6, 0.0605, -0.0231],
  [0.7, 0.0432, -0.0234],
  [0.8, 0.0226, -0.0241],
  [0.9, -0.0004, -0.0256],
  [0.95, -0.0126, -0.0264],
  [1, -0.0251, -0.0276],
]
function ordinate(t: number, side: number) {
  const i = usa35b.findIndex((row) => row[0] >= t)
  if (i === 0) return 0
  const a = usa35b[i - 1],
    b = usa35b[i],
    j = side > 0 ? 1 : 2
  const u = (t - a[0]) / (b[0] - a[0])
  return T.MathUtils.lerp(a[j], b[j], i === 1 ? Math.sqrt(u) : u)
}
function section(x: number, t: number, side: number, fabric = true) {
  t = T.MathUtils.clamp(t, 0, 1)
  const tip = Math.max(0, (x - 4.63) / (span - 4.63))
  const taper = Math.sqrt(Math.max(0.0001, 1 - tip * tip))
  const root = 0.218 * Math.max(0, 1 - (x - 0.397) / 0.385) ** 2
  const z = -0.778 + root + (chord - root) * (0.42 + (t - 0.42) * taper)
  const rib = Math.sin((Math.PI * (x - 0.397)) / 0.31) ** 2
  const sag = fabric
    ? (0.008 * Math.sqrt(rib) - 0.0012 * (1 - rib) ** 5) * Math.sin(Math.PI * t) ** 0.65
    : 0
  const y =
    1.038 +
    0.023 * (x - 0.397) +
    taper * (chord * ordinate(t, side) - side * sag) -
    (1 - taper) * 0.038 * t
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

// The tank lid is a screwed-on formed panel. It bridges the fabric bays.
// Slight fuel discolouration and scratches radiate from the vented neck.
function tankLid(m: Finishes) {
  const c = canvas(768, 1024),
    rng = random(151)
  c.fillStyle = '#fffdfa'
  c.fillRect(0, 0, 768, 512)
  for (const [width, colour] of [
    [12, '#75502524'],
    [3, '#583e25a3'],
  ] as const) {
    c.lineWidth = width
    c.strokeStyle = colour
    c.strokeRect(1, 1, 766, 510)
  }
  const center = ((1.13 - 0.464) / 1.154) * 768
  const high = (1 - (0.29 - 0.195) / 0.495) * 512
  const stain = c.createRadialGradient(center, high, 38, center, high, 105)
  stain.addColorStop(0, '#765525a6')
  stain.addColorStop(0.26, '#bb712f36')
  stain.addColorStop(1, '#b26a2300')
  c.fillStyle = stain
  c.fillRect(0, 0, 768, 512)
  c.translate(center, high)
  for (let i = 0; i < 240; i++) {
    c.rotate(rng() * 6)
    c.fillStyle = i % 3 ? '#55341436' : '#fffdf4'
    c.fillRect(40 + 52 * rng() ** 2, 0, rng() ** 3 * 21, 1 + rng())
  }
  // Both lids share one atlas. Reverse the lettering on the starboard lid
  // to cancel its mirrored span coordinates when read from the leading edge.
  c.resetTransform()
  c.drawImage(c.canvas, 0, 0, 768, 512, 0, 512, 768, 512)
  c.fillStyle = '#292322'
  c.font = 'bold 13px monospace'
  c.textAlign = 'center'
  for (const side of [-1, 1]) {
    c.setTransform(-side, 0, 0, 1, center, high + (side > 0 ? 512 : 0))
    c.fillText('AVGAS', 0, -63)
  }
  const paint = m.yellow.clone()
  paint.map = texture(c)
  return paint
}

export function wings(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const lid = tankLid(m)
  const moves: ((motion: ControlMotion) => void)[] = []
  for (const s of [-1, 1]) {
    const stations: number[] = []
    for (let i = 0; i < 14; i++)
      for (const f of [0, 0.11, 0.5, 0.89]) {
        const x = 0.397 + (i + f) * 0.31
        if (x < 4.63) stations.push(x)
      }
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
      const { y, z } = section(x, t, 1, false)
      return [s * x, y + 0.005, z]
    }
    loft(body, lid, 19, 13, (i, j) => [...panelAt(i, j), i / 18, j / 24 + (s < 0 ? 0.5 : 0)])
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
      { y, z } = section(1.13, 0.29, 1, false)
    rod(body, m.seal, [cap, y - 0.006, z], [cap, y + 0.01, z], 0.074, 0.07, 32)
    rod(body, m.metal, [cap, y + 0.008, z], [cap, y + 0.013, z], 0.068, 0.068, 32)
    rod(body, m.rim, [cap, y + 0.013, z], [cap, y + 0.016, z], 0.056, 0.056, 32)
    rod(body, m.metal, [cap, y + 0.016, z], [cap, y + 0.022, z], 0.056, 0.053, 32)
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4
      const x = cap + 0.063 * Math.cos(a),
        d = z + 0.063 * Math.sin(a)
      rod(body, m.metal, [x, y + 0.012, d], [x, y + 0.016, d], 0.0045, 0.004, 6)
    }
    box(body, m.rim, cap, y + 0.026, z, 0.071, 0.012, 0.015)
    rod(body, m.metal, [cap, y + 0.028, z], [cap, y + 0.097, z], 0.006)
    rod(body, m.metal, [cap, y + 0.097, z], [cap, y + 0.097, z - 0.045], 0.006)
    sphere(body, m.rim, s * 5.353, 1.135, -0.108, 0.043, 0.032, 0.079)
    const nav = s < 0 ? anchors.navLeft : anchors.navRight
    const strobe = s < 0 ? anchors.strobeLeft : anchors.strobeRight
    sphere(body, s === 1 ? 0x14885b : m.red, ...nav.toArray(), 0.024, 0.023, 0.053)
    rod(body, m.rim, [s * 5.337, 1.136, -0.03], strobe.toArray(), 0.025, 0.022)
    sphere(body, m.metal, ...strobe.toArray(), 0.02, 0.021, 0.026)
    // Recessed inspection covers below the rear spar, with the two
    // quarter-turn buttons and their pressed perimeter.
    for (const x of [1.44, 2.57, 3.75, 4.43]) {
      const { y, z } = section(x, 0.634, -1)
      rod(body, m.yellow, [s * x, y + 0.009, z], [s * x, y - 0.006, z], 0.078, 0.071, 24)
      for (const dx of [-0.052, 0.052])
        rod(body, m.metal, [s * x + dx, y - 0.006, z], [s * x + dx, y - 0.009, z], 0.005, 0.004, 7)
    }
    // Underwing tiedown ring and the welded saddle around its upper half.
    const tiedown = section(3.548, 0.19, -1)
    rod(
      body,
      m.yellow,
      [s * 3.548, tiedown.y + 0.009, tiedown.z],
      [s * 3.548, tiedown.y - 0.028, tiedown.z],
      0.025,
      0.017,
      10,
    )
    mesh(
      body,
      new T.TorusGeometry(0.032, 0.005, 6, 20),
      m.metal,
      s * 3.548,
      tiedown.y - 0.051,
      tiedown.z,
    ).rotation.y = Math.PI / 2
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
      // Fork ears, transverse pins, and hex heads bolt the lift struts
      // to the spar lugs. Keep them on the spar side of the flap gap.
      for (const f of [0.018, 0.98]) {
        const [x, y, z] = at(f)
        for (const d of [-0.023, 0.023]) {
          rod(body, m.metal, [x, y, z + d], [x - s * 0.043, y - 0.019, z + d], 0.011, 0.01, 7)
          rod(body, m.metal, [x, y, z + d], [x, y, z + 1.36 * d], 0.012, 0.012, 6)
        }
        rod(body, m.rim, [x, y, z - 0.035], [x, y, z + 0.035], 0.006, 0.006, 8)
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
        sphere(body, m.glass, x, 1.114, -0.8, 0.061, 0.044, 0.014)
        for (const dx of [-0.052, 0.052])
          for (const dy of [-0.033, 0.033])
            rod(
              body,
              m.metal,
              [x + dx, 1.114 + dy, -0.782],
              [x + dx, 1.114 + dy, -0.79],
              0.004,
              0.004,
              6,
            )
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
