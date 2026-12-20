import * as T from 'three'
import { box, group, mesh, rod, sphere } from '../shapes'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { baseRelief } from './finish'
import { hinge, loft, skin } from './skin'
import type { ControlMotion } from './controls'
import { anchors } from './lights'
import {
  aileronEnd, cap, dihedral, flapEnd, hingeZ, leadingZ, liftStruts, round, section, span, tipStart, tipZ,
} from './planform'
import { rad } from '../flight'

// One bay of doped fabric. Offset stitches are pressed through the pinked tape.
export function ribFinish(m: Finishes) {
  const c = canvas(128, 768),
    rng = random(214)
  const shade = c.createLinearGradient(0, 0, 128, 0)
  for (const [at, col] of [
    [0, '#fff6e2'],
    [0.065, '#fff9df'],
    [0.087, '#f2e1be'],
    [0.15, '#faf2e5'],
    [0.48, '#eae1d6'],
    [0.86, '#faf2e5'],
    [0.913, '#f2e1be'],
    [0.94, '#fff8de'],
    [1, '#fff6e2'],
  ] as const)
    shade.addColorStop(at, col)
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 768)
  const relief = baseRelief(m.linen, 128, 768)
  // The tape rounds over the rib cap. Match the height at the tile seam
  // and slope into the weave before the pinked edge on either side.
  const crown = relief.createLinearGradient(0, 0, 128, 0)
  crown.addColorStop(0, '#efefefd9')
  crown.addColorStop(0.085, '#969696d9')
  crown.addColorStop(0.915, '#969696d9')
  crown.addColorStop(1, '#efefefd9')
  for (const x of [0, 128]) {
    const sign = x ? -1 : 1
    relief.fillStyle = crown
    c.fillStyle = '#eedab8'
    for (let y = 0; y < 768; y++) {
      const tooth = 10 + Math.abs((y % 6) - 3)
      relief.fillRect(x, y, sign * tooth, 1)
      c.fillRect(x + sign * tooth, y, sign, 1)
    }
    for (let y = 14; y < 768; y += 32) {
      // The tape pulls in at each tie. Feather a shallow crease out
      // across the bay on both sides of the raised cross-stitch.
      relief.save()
      relief.translate(x, y + 1)
      relief.rotate(sign * (rng() - 0.5) * 0.28)
      relief.scale(1, 0.23)
      const pinch = relief.createRadialGradient(0, 0, 0, 0, 0, 23 + rng() * 12)
      pinch.addColorStop(0, '#303030c0')
      pinch.addColorStop(1, '#80808000')
      relief.fillStyle = pinch
      relief.fillRect(-35, -35, 70, 70)
      relief.restore()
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
  // Gloss in the same bay coordinates. The pinked tapes and the edge hems
  // carry extra coats of dope and read a little smoother than the open
  // fabric, whose dope thins slowly toward the middle of the bay.
  const gloss = canvas(64, 384),
    field = gloss.createLinearGradient(0, 0, 64, 0)
  for (const [at, g] of [
    [0, 161],
    [0.1, 188],
    [0.2, 219],
    [0.5, 226],
    [0.8, 219],
    [0.9, 188],
    [1, 161],
  ] as const)
    field.addColorStop(at, `rgb(128,${g},0)`)
  gloss.fillStyle = field
  gloss.fillRect(0, 0, 64, 384)
  // The forward wrap is burnished by airflow. The exposed middle
  // stays duller, with the tape and folded hem taking more finish.
  // The canvas is flipped in V, so the leading edge is at the bottom.
  const wrap = gloss.createLinearGradient(0, 0, 0, 384)
  wrap.addColorStop(0, '#80ab00a0')
  wrap.addColorStop(0.12, '#80ab0000')
  wrap.addColorStop(0.58, '#80980000')
  wrap.addColorStop(0.92, '#809800c0')
  wrap.addColorStop(1, '#80ab00a0')
  gloss.fillStyle = wrap
  gloss.fillRect(0, 0, 64, 384)
  const paint = m.linen.clone()
  paint.roughnessMap = new T.CanvasTexture(gloss.canvas)
  paint.roughnessMap.wrapS = paint.roughnessMap.wrapT = T.RepeatWrapping
  paint.map = texture(c)
  paint.map.wrapS = paint.map.wrapT = T.RepeatWrapping
  paint.normalMap = normalMapFromCanvas(relief, 0.78, true)
  paint.normalScale = new T.Vector2(1, 1)
  return paint
}

// Cut the bays at a constant aircraft Z, including where the root and tip
// change chord. Each movable surface has its own rolled nose and end ribs.
const radius = 0.043,
  noseZ = hingeZ - radius,
  sparZ = noseZ - 0.012

function panel(parent: T.Group, tape: T.Material, s: number, stations: number[], moving = false) {
  const count = moving ? 14 : 22
  const steps = Array.from({ length: count + 1 }, (_, i) => 0.5 - 0.5 * Math.cos((i * Math.PI) / count))
  const pos: number[] = [], uv: number[] = [], index: number[] = []

  function sample(x: number, t: number, side: number): [number, number, number, number, number] {
    let { y, z } = section(x, t, side)
    if (moving && z < noseZ + radius) {
      const center = (y + section(x, t, -side).y) / 2
      y = center + (y - center) * Math.sqrt(Math.max(0, 1 - ((noseZ + radius - z) / radius) ** 2))
    }
    return [s * x, y, z, (x - 0.397) / 0.31, t]
  }

  // Both neighbours use one row at each end of the control cutout. Keep the
  // spar samples up to the corner, then continue to the trailing edge.
  const rows = stations.map(x => {
    const leading = section(x, 0, 1).z
    const length = section(x, 1, 1).z - leading
    const start = moving ? (noseZ - leading) / length : 0
    const end = !moving && x >= flapEnd && x <= aileronEnd ? (sparZ - leading) / length : 1
    const t = steps.map(f => start + (end - start) * f)
    if (x === flapEnd || x === aileronEnd) t.push(...steps.filter(f => f > end))
    const nose = pos.length / 3 + t.length - 1
    for (let j = 1 - t.length; j < t.length; j++) {
      const [px, y, z, u, v] = sample(x, t[Math.abs(j)], j <= 0 ? 1 : -1)
      pos.push(px, y, z)
      uv.push(u, v)
    }
    return { x, t, nose }
  })

  // Follow the top surface towards the nose and the underside back out.
  const order = (t: number[], j: number) => j < 0 ? -t[-j] : (t[j] ?? Infinity)
  function strip(a: number, b: number, spar = false) {
    const last = (i: number) => spar ? count : rows[i].t.length - 1
    for (let r = a; r < b; r++) {
      const left = rows[r], right = rows[r + 1]
      const m = last(r), n = last(r + 1)
      // Keep the usual loft diagonal. Where the end rib has extra points,
      // advance whichever outline has the next sample in chord order.
      let i = -m, j = -n
      while (i < m || j < n) {
        const u = left.nose + i, v = right.nose + j
        const nextRight = m === n ? j <= i : order(right.t, j + 1) <= order(left.t, i + 1)
        const w = nextRight ? right.nose + ++j : left.nose + ++i
        if (s < 0) index.push(u, w, v)
        else index.push(u, v, w)
      }
    }
    // Close the spar, hems and exposed ribs. No internal walls across the skin.
    function edge(i: number, j: number, side: number) {
      return sample(rows[i].x, rows[i].t[j], side)
    }
    loft(parent, tape, b - a + 1, 2, (i, j) => edge(a + i, last(a + i), j ? 1 : -1), s < 0)
    if (spar) return
    for (const i of [a, b]) {
      const start = i === 0 || i === rows.length - 1 ? 0 : count
      loft(parent, tape, last(i) - start + 1, 2, (j, side) => edge(i, start + j, side ? 1 : -1),
        (i === a) !== (s > 0))
    }
  }
  if (moving) strip(0, rows.length - 1)
  else {
    const root = stations.indexOf(flapEnd), tip = stations.indexOf(aileronEnd)
    strip(0, root)
    strip(root, tip, true)
    strip(tip, rows.length - 1)
  }
  skin(parent, tape, pos, uv, index)
}

// The tank lid is a screwed-on formed panel. It bridges the fabric bays.
// Slight fuel discolouration and scratches radiate from the vented neck.
function tankLid(m: Finishes) {
  const c = canvas(768, 1024),
    rng = random(151)
  c.fillStyle = '#fcf5ed'
  c.fillRect(0, 0, 768, 512)
  for (const [width, colour] of [
    [50, '#78502a09'],
    [12, '#75502524'],
    [3, '#583e25a3'],
  ] as const) {
    c.lineWidth = width
    c.strokeStyle = colour
    c.strokeRect(1, 1, 766, 510)
  }
  const center = ((cap.x - 0.464) / 1.154) * 768
  const high = (1 - (cap.t - 0.195) / 0.495) * 512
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
  // The exposed fuel covers have lost some of the enamel's mirror finish.
  paint.clearcoat = 0.44
  paint.clearcoatRoughness = 0.37
  paint.map = texture(c)
  return paint
}

// A pressed teardrop boot, flared at the skin and drawn out behind
// the fitting. Sections run along the strut axis, with the seam on the aft edge.
export function fairing(
  body: T.Group,
  paint: T.Material,
  x: number,
  y: number,
  z: number,
  size: number,
  dzDy = 0,
) {
  const profile = [[-0.064, 0.013], [-0.038, 0.017], [-0.017, 0.026], [-0.008, 0.04], [0.006, 0.045]]
  return loft(body, paint, profile.length, 17, (i, j) => {
    const [h, r] = profile[i]
    const a = j * Math.PI / 8
    const aft = Math.cos(a)
    return [x - size * r * Math.sin(a) * (1 - 0.32 * aft),
      y + h * size, z + h * size * dzDy + size * r * (1.72 * aft + 0.53), j / 16, i / 4]
  })
}

export function wings(body: T.Group, root: T.Group, m: Finishes, tape: T.Material) {
  const lid = tankLid(m)
  const moves: ((motion: ControlMotion) => void)[] = []
  for (const s of [-1, 1]) {
    const stations: number[] = []
    for (let i = 0; i < 14; i++)
      for (const f of [0, 0.11, 0.5, 0.89]) {
        const x = 0.397 + (i + f) * 0.31
        if (x < tipStart) stations.push(x)
      }
    for (let i = 0; i <= 15; i++) stations.push(tipStart + round * Math.sin((i * Math.PI) / 30))
    const between = (a: number, b: number) => [a, ...stations.filter((x) => x > a && x < b), b]
    panel(body, tape, s, [...stations, flapEnd, aileronEnd].sort((a, b) => a - b))
    for (const [a, b, flap] of [
      [0.57, 2.81, true],
      [2.83, 4.69, false],
    ] as const) {
      const surface = group(root)
      panel(surface, tape, s, between(a, b), true)
      // The hinge follows wing dihedral. Flaps hang from the lower skin.
      const height = (x: number) => 1.036 + dihedral * (x - 0.397) - (flap ? 0.049 : 0)
      const z = noseZ + radius
      for (const x of [a + 0.15, (a + b) / 2, b - 0.15]) {
        const y = height(x)
        rod(body, m.yellow, [s * x, y, sparZ - 0.04], [s * x, y, z], 0.012)
        rod(body, m.rim, [s * x - 0.025, y, z], [s * x + 0.025, y, z], 0.014)
        rod(surface, tape, [s * x, y, z], [s * x, y, z + 0.075], 0.012)
      }
      const name = (s < 0 ? 'Left ' : 'Right ') + (flap ? 'flap' : 'aileron')
      const rotate = hinge(surface, name, [s * a, height(a), z], new T.Vector3(1, s * dihedral, 0))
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
      }, s !== side)
    // The outer flange is screwed to the first rib, clear of the tank lid.
    for (let i = 0; i < 11; i++) {
      const { y, z } = section(0.429, 0.045 + i * 0.09, 1)
      rod(body, m.metal, [s * 0.429, y + 0.003, z], [s * 0.429, y + 0.008, z], 0.004, 0.003, 6)
    }
    function panelAt(i: number, j: number): [number, number, number] {
      const x = 0.464 + (1.154 * i) / 18,
        t = 0.195 + (0.495 * j) / 12
      const { y, z } = section(x, t, 1, false)
      return [s * x, y + 0.005, z]
    }
    loft(body, lid, 19, 13, (i, j) => [...panelAt(i, j), i / 18, j / 24 + (s < 0 ? 0.5 : 0)], s > 0)
    for (const edge of [0, 1]) {
      for (const spanwise of [true, false]) {
        const count = spanwise ? 18 : 12
        const outward = edge ? 1 : -1
        loft(body, m.yellow, count + 1, 2, (i, j) => {
          const [x, y, z] = spanwise ? panelAt(i, 12 * edge) : panelAt(18 * edge, i)
          return [x, y - j * 0.007, z, i / count, j]
        }, spanwise ? outward === s : outward !== s)
      }
    }
    for (let i = 0; i <= 18; i += 2)
      for (let j = 0; j <= 12; j += 2) {
        if (i > 0 && i < 18 && j > 0 && j < 12) continue
        const [x, y, z] = panelAt(i, j)
        rod(body, m.metal, [x, y - 0.002, z], [x, y + 0.001, z], 0.005, 0.004, 6)
      }
    const capX = s * cap.x,
      { y, z } = cap
    rod(body, m.seal, [capX, y - 0.006, z], [capX, y + 0.01, z], 0.074, 0.07, 32)
    rod(body, m.metal, [capX, y + 0.008, z], [capX, y + 0.013, z], 0.068, 0.068, 32)
    rod(body, m.rim, [capX, y + 0.013, z], [capX, y + 0.016, z], 0.056, 0.056, 32)
    rod(body, m.metal, [capX, y + 0.016, z], [capX, y + 0.022, z], 0.056, 0.053, 32)
    for (let j = 0; j < 8; j++) {
      const a = (j * Math.PI) / 4
      const x = capX + 0.063 * Math.cos(a),
        d = z + 0.063 * Math.sin(a)
      rod(body, m.metal, [x, y + 0.012, d], [x, y + 0.016, d], 0.0045, 0.004, 6)
    }
    box(body, m.rim, capX, y + 0.026, z, 0.071, 0.012, 0.015)
    rod(body, m.metal, [capX, y + 0.028, z], [capX, y + 0.097, z], 0.006)
    rod(body, m.metal, [capX, y + 0.097, z], [capX, y + 0.097, z - 0.045], 0.006)
    const nav = s < 0 ? anchors.navLeft : anchors.navRight
    const strobe = s < 0 ? anchors.strobeLeft : anchors.strobeRight
    sphere(body, m.rim, s * (span - 0.019), nav.y, tipZ - 0.018, 0.043, 0.032, 0.079)
    // Cast base, perimeter gasket and a separate retaining ring for each lens.
    const base = mesh(body, new T.SphereGeometry(1, 14, 8), m.yellow, s * (span - 0.036), nav.y, tipZ)
    base.scale.set(0.047, 0.039, 0.127)
    for (const lamp of [nav, strobe]) {
      const seat = mesh(body, new T.TorusGeometry(0.023, 0.003, 5, 18), m.metal,
        s * (span + 0.015), lamp.y, lamp.z)
      seat.rotation.y = Math.PI / 2
      seat.scale.x = lamp === nav ? 2.18 : 1.15
    }
    sphere(body, s === 1 ? 0x14885b : m.red, ...nav.toArray(), 0.024, 0.023, 0.053)
    rod(body, m.rim, [s * (span - 0.035), strobe.y, strobe.z], strobe.toArray(), 0.025, 0.022)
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
    for (const { t, anchor, end } of liftStruts(s)) {
      const z = end[2]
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
      const attach = section(Math.abs(joint[0]), t, -1)
      rod(body, m.yellow, joint, [joint[0], attach.y, z], 0.012)
      fairing(body, m.yellow, joint[0], attach.y, z, 1, (z - joint[2]) / (attach.y - joint[1]))
      rod(body, m.metal, at(0.478), at(0.493), 0.03).scale.z = 1.55
      const far = section(1.946, 0.845 - t, -1)
      rod(body, m.yellow, joint, [joint[0], far.y, far.z], 0.008)
    }
    rod(body, m.yellow, joints[0], joints[1], 0.011)
    if (s < 0) {
      const h = anchors.landing.y
      box(body, m.rim, -3.98, h - 0.003, leadingZ + 0.008, 0.38, 0.096, 0.029)
      for (const { x } of anchors.landingLamps) {
        sphere(body, m.glass, x, h, leadingZ - 0.022, 0.061, 0.044, 0.014)
        for (const dx of [-0.052, 0.052])
          for (const dy of [-0.033, 0.033])
            rod(
              body,
              m.metal,
              [x + dx, h + dy, leadingZ - 0.004],
              [x + dx, h + dy, leadingZ - 0.012],
              0.004,
              0.004,
              6,
            )
        sphere(body, m.metal, x, h, leadingZ - 0.012, 0.065, 0.046, 0.019)
        mesh(body, new T.TorusGeometry(0.055, 0.004, 6, 24), m.seal, x, h, leadingZ - 0.018).scale.y =
          0.82
      }
      const pitot = section(2.32, 0.165, -1)
      fairing(body, m.yellow, -2.32, pitot.y, pitot.z, 1.15)
      rod(body, m.rim, [-2.32, pitot.y - 0.064, pitot.z], [-2.32, pitot.y - 0.081, pitot.z], 0.017, 0.015, 6)
      const elbow = new T.CatmullRomCurve3([
        new T.Vector3(-2.32, pitot.y, pitot.z),
        new T.Vector3(-2.32, 0.875, pitot.z),
        new T.Vector3(-2.32, 0.85, pitot.z - 0.01),
        new T.Vector3(-2.32, 0.84, pitot.z - 0.035),
        new T.Vector3(-2.32, 0.84, leadingZ - 0.114),
      ])
      mesh(body, new T.TubeGeometry(elbow, 22, 0.009, 8), m.metal)
      const tip = (d: number) => [-2.32, 0.84, leadingZ - d]
      rod(body, m.metal, tip(0.11), tip(0.148), 0.011, 0.008, 12)
      rod(body, m.seal, tip(0.148), tip(0.1486), 0.005, 0.005, 12)
    }
  }
  return (motion: ControlMotion) => {
    for (const move of moves) move(motion)
  }
}
