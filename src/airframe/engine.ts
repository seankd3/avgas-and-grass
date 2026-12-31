import * as T from 'three'
import { box, group, mesh, rod, bake } from '../shapes'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { loft, type Point } from './skin'
import { along } from './tail'
import { firewall } from './fuselage'
import { baseRelief, skinned } from './finish'
import { propeller } from '../sim/gear'

// The nose is one barrel. It leaves the firewall on the fuselage's own
// outline, sheds the corners over the boot cowl and swells round the cylinders
// before the nose bowl closes it. Aft to forward: half beam, crown, chin.
const beam = [[-1.86, 0.386], [-1.7, 0.422], [-1.5, 0.437], [-1.25, 0.432], [-1.05, 0.419], [-0.92, 0.41]]
const crown = [[-1.86, 0.258], [-1.7, 0.291], [-1.45, 0.32], [-1.2, 0.338], [-0.92, 0.35]]
const chinLine = [[-1.86, 0.262], [-1.7, 0.302], [-1.45, 0.338], [-1.2, 0.365], [-0.92, 0.385]]
const seam = -1.86, // nose bowl to the side doors
  exit = -1.05, // the doors' trailing edge over the boot cowl
  back = -0.92,
  tip = -2.02,
  axis = -0.02
const smoothstep = T.MathUtils.smoothstep

// Distance from the axis to the drawn firewall frame, along one angle.
function frame(angle: number) {
  const c = Math.abs(Math.cos(angle)), s = Math.sin(angle)
  for (let i = 1; i < firewall.length; i++) {
    const [ax, ay] = firewall[i - 1], [bx, by] = firewall[i]
    const ex = bx - ax, ey = by - ay, py = ay - axis
    const d = c * ey - s * ex
    if (Math.abs(d) < 1e-9) continue
    const r = (ax * ey - py * ex) / d, t = (ax * s - py * c) / d
    if (r > 0 && t > -1e-6 && t < 1 + 1e-6) return r
  }
  return axis - firewall[0][1]
}
function barrel(angle: number, z: number) {
  const c = Math.abs(Math.cos(angle)), s = Math.sin(angle)
  const w = along(beam, z), h = s > 0 ? along(crown, z) - axis : along(chinLine, z) + axis
  // The lower half draws in a little toward the chin.
  const wide = w * (1 - 0.09 * Math.max(0, -s) ** 1.5)
  const n = 2.55
  const round = ((c / wide) ** n + (Math.abs(s) / h) ** n) ** (-1 / n)
  const fixed = smoothstep(z, -1.36, back)
  return T.MathUtils.lerp(round, frame(angle), fixed)
}
function hull(angle: number, z: number, proud = 0): Point {
  const r = barrel(angle, z) + proud
  return [r * Math.cos(angle), axis + r * Math.sin(angle), z]
}

// Columns run once round from the chin, starboard side first. Two of them on
// each side sit exactly on the longerons, where the frame has corners.
const columns = 120
const angles = Array.from({ length: columns + 1 }, (_, i) => -Math.PI / 2 + (2 * Math.PI * i) / columns)
for (const [x, y] of [firewall[4], firewall[firewall.length - 4]])
  for (const at of [Math.atan2(y - axis, x), Math.PI - Math.atan2(y - axis, x)]) {
    const k = Math.round(((at + Math.PI / 2) / (2 * Math.PI)) * columns)
    angles[k] = at
  }
const u = (z: number) => (z - tip) / (back - tip)
const v = (angle: number) => (angle + Math.PI / 2) / (2 * Math.PI)

// Closed form of the bowl: full at the seam, blunt at the crankshaft.
const fullness = 2.5
function bowl(x: number, y: number) {
  const r = Math.hypot(x, y - axis)
  if (r < 1e-6) return tip
  const q = Math.min(1, r / barrel(Math.atan2(y - axis, x), seam))
  return seam + (tip - seam) * (1 - q ** fullness) ** (1 / fullness)
}
function bowlNormal(x: number, y: number, z: number) {
  const f = (a: number, b: number, c: number) =>
    (Math.hypot(a, b - axis) / barrel(Math.atan2(b - axis, a), seam)) ** fullness +
    Math.max(0, (seam - c) / (seam - tip)) ** fullness
  const e = 1e-3
  return new T.Vector3(
    f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e),
  ).normalize()
}

// A rounded rectangle, by direction from its middle.
function rounded(angle: number, w: number, h: number, n = 4): [number, number] {
  const c = Math.cos(angle), s = Math.sin(angle)
  const r = ((Math.abs(c) / w) ** n + (Math.abs(s) / h) ** n) ** (-1 / n)
  return [r * c, r * s]
}
const intake = { x: 0.2, y: 0.098, w: 0.086, h: 0.061 }

// Lower split between the side doors and the belly sheet, and the hinge above.
const split = -0.52, hingeAt = 1.02
const either = (angle: number, s: number) => (s > 0 ? angle : Math.PI - angle)
const fasteners = [-1.74, -1.6, -1.46, -1.32, -1.18]

function enamel(m: Finishes) {
  const w = 1024, h = 2048
  const c = canvas(w, h), relief = canvas(w, h)
  const rng = random(834)
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, w, h)
  relief.fillStyle = '#808080'
  relief.fillRect(0, 0, w, h)
  const X = (z: number) => u(z) * w, Y = (angle: number) => (1 - v(angle)) * h
  // The fuselage flash runs on over the doors and closes to a point. Its
  // edges are drawn in metres and laid on through the local cross section.
  function angleAt(z: number, y: number) {
    let low = -0.6, high = 1.3
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2
      if (hull(mid, z)[1] < y) low = mid
      else high = mid
    }
    return (low + high) / 2
  }
  const flash = (upper: number[][], lower: number[][]) => {
    c.fillStyle = '#191b1c'
    for (const s of [-1, 1]) {
      c.beginPath()
      for (let i = 0; i <= 40; i++) {
        const z = T.MathUtils.lerp(back, -1.8, i / 40)
        c.lineTo(X(z), Y(either(angleAt(z, along(upper, z)), s)))
      }
      for (let i = 40; i >= 0; i--) {
        const z = T.MathUtils.lerp(back, -1.8, i / 40)
        c.lineTo(X(z), Y(either(angleAt(z, along(lower, z)), s)))
      }
      c.fill()
    }
  }
  flash([[-1.8, 0.141], [-1.4, 0.238], [-0.92, 0.303]], [[-1.8, 0.139], [-1.4, 0.158], [-0.92, 0.184]])
  // Panel gaps: a fine dark line with a soft shoulder rolled into it.
  function gap(x0: number, y0: number, x1: number, y1: number) {
    for (const [ctx, wide, ink] of [
      [c, 5, '#3a26101c'], [c, 1.7, '#23170acc'], [relief, 5, '#70707080'], [relief, 2, '#383838'],
    ] as const) {
      ctx.strokeStyle = ink
      ctx.lineWidth = wide
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    }
  }
  gap(X(seam), 0, X(seam), h)
  gap(X(exit), 0, X(exit), h)
  for (const s of [-1, 1]) {
    gap(X(seam), Y(either(split, s)), X(exit), Y(either(split, s)))
    gap(X(seam), Y(either(hingeAt, s)), X(exit), Y(either(hingeAt, s)))
    // Piano hinge: knuckles no longer than a finger joint.
    for (let x = X(seam) + 4; x < X(exit) - 4; x += 14)
      for (const ctx of [c, relief]) {
        ctx.fillStyle = ctx === c ? '#8a672d70' : '#a8a8a8'
        ctx.fillRect(x, Y(either(hingeAt, s)) - 3, 12, 6)
      }
  }
  // Oil door, starboard only.
  for (const [ctx, wide, ink] of [[c, 1.7, '#23170ab0'], [relief, 2, '#404040']] as const) {
    ctx.strokeStyle = ink
    ctx.lineWidth = wide
    ctx.beginPath()
    ctx.roundRect(X(-1.44), Y(0.98), X(-1.27) - X(-1.44), Y(0.7) - Y(0.98), 9)
    ctx.stroke()
  }
  // Flush rivets along the bowl flange and the boot cowl.
  for (const z of [seam - 0.017, exit + 0.018, back - 0.012])
    for (let y = 12; y < h; y += 24)
      for (const [ctx, r, ink] of [[c, 2.3, '#4a321750'], [relief, 2.6, '#626262'], [c, 1.1, '#fff6d870']] as const) {
        ctx.fillStyle = ink
        ctx.beginPath()
        ctx.ellipse(X(z), y - (r < 2 ? 0.8 : 0), r, r, 0, 0, Math.PI * 2)
        ctx.fill()
      }
  // What an honest season leaves: fine chips on the bowl, a breath of soot aft of the belly exit.
  for (let i = 0; i < 260; i++) {
    c.fillStyle = i % 3 ? '#6b4b2140' : '#d9d4c480'
    c.fillRect(rng() ** 2 * X(seam), rng() * h, 0.6 + rng(), 0.6 + rng())
  }
  for (let i = 0; i < 120; i++) {
    const side = i % 2 ? 0 : h
    c.fillStyle = '#5a40240e'
    c.fillRect(X(exit) + rng() * 20, Math.abs(side - rng() ** 1.4 * h * 0.16), 20 + rng() * 90, 1 + rng() * 5)
  }
  const paint = skinned(m.yellow.clone())
  paint.map = texture(c)
  paint.map.anisotropy = 8
  paint.roughnessMap = paint.clearcoatRoughnessMap = null
  paint.normalMap = normalMapFromCanvas(relief, 0.8, false)
  paint.clearcoatNormalMap = paint.normalMap
  paint.normalScale = new T.Vector2(1, 1)
  paint.roughness = 0.42
  paint.clearcoatRoughness = 0.1
  // From the seat the top sheet is seen almost edge-on, where a full gloss
  // coat mirrors the bright horizon and bleaches the yellow to cream.
  paint.specularIntensity = 0.25
  paint.clearcoat = 0.3
  paint.shadowSide = T.BackSide
  return paint
}

function cowl(body: T.Group, m: Finishes) {
  const paint = enamel(m)
  // The doors end in a rolled lip standing just proud of the boot cowl.
  const rows: [number, number][] = []
  for (let i = 0; i <= 20; i++) rows.push([T.MathUtils.lerp(seam, exit, i / 20), 0.0045 * smoothstep(i, 14, 20)])
  rows.push([exit + 0.002, 0.003], [exit + 0.002, 0])
  for (let i = 1; i <= 5; i++) rows.push([T.MathUtils.lerp(exit + 0.002, back, i / 5), 0])
  const barrelSkin = loft(body, paint, rows.length, angles.length, (i, j) => {
    const [z, proud] = rows[i]
    return [...hull(angles[j], z, proud), u(z), v(angles[j])]
  }, true)
  // First and last columns are the same line on the chin. Share their normal.
  const n = barrelSkin.geometry.getAttribute('normal')
  for (let i = 0; i < rows.length; i++) {
    const a = i * angles.length, b = a + angles.length - 1
    const y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(y, z)
    for (const k of [a, b]) n.setXYZ(k, 0, y / l, z / l)
  }
  for (const s of [-1, 1]) {
    // Each half of the bowl is drawn from its outline in to the intake.
    const outline: [number, number][] = []
    for (let i = 0; i <= 44; i++) {
      const a = -Math.PI / 2 + (Math.PI * i) / 44, r = barrel(a, seam)
      outline.push([r * Math.cos(a), axis + r * Math.sin(a)])
    }
    const high = outline[44][1], low = outline[0][1]
    for (let i = 1; i < 26; i++) outline.push([0, T.MathUtils.lerp(high, low, i / 26)])
    const lip = outline.map(([x, y]) => rounded(Math.atan2(y - intake.y, x - intake.x), intake.w, intake.h))
    const steps = [0, 0.004, 0.015, 0.035, 0.065, 0.11, 0.17, 0.25, 0.35, 0.47, 0.6, 0.73, 0.86, 0.95, 1]
    const count = outline.length + 1
    const face = loft(body, paint, steps.length, count, (i, k) => {
      const j = k % outline.length, t = steps[i]
      const x = T.MathUtils.lerp(outline[j][0], intake.x + lip[j][0], t)
      const y = T.MathUtils.lerp(outline[j][1], intake.y + lip[j][1], t)
      const z = bowl(x, y)
      return [s * x, y, z, u(z), v(either(Math.atan2(y - axis, x), s))]
    }, s < 0)
    const { position, normal } = face.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const at = bowlNormal(Math.abs(position.getX(i)), position.getY(i), position.getZ(i))
      if (Math.abs(position.getX(i)) < 1e-6) at.setX(0).normalize()
      normal.setXYZ(i, s * at.x, at.y, at.z)
    }
    // The sheet rolls in round the opening, then the baffled duct runs back.
    const ring = (inset: number, depth: number, j: number, k: number, n: number): [...Point, number, number] => {
      const [a, b] = lip[j % lip.length], x = intake.x + a, y = intake.y + b
      const f = 1 - inset / Math.hypot(a, b)
      return [s * (intake.x + a * f), intake.y + b * f, bowl(x, y) + depth, k / n, j / lip.length]
    }
    const roll = [[0, 0], [0.0012, 0.0003], [0.004, 0.0022], [0.006, 0.006], [0.0066, 0.012], [0.0066, 0.022]]
    loft(body, m.yellow, roll.length, count, (i, j) => ring(roll[i][0], roll[i][1], j, i, 5), s < 0)
    loft(body, m.seal, 3, count, (i, j) => {
      const [a, b] = lip[j % lip.length], f = [0.93, 1.05, 0][i]
      return [s * (intake.x + a * f), intake.y + b * f, i ? -1.8 : bowl(intake.x + a, intake.y + b) + 0.02, i / 2, j / lip.length]
    }, s < 0)
    // Finned barrel, rocker cover and pushrod tubes behind the opening.
    const px = (x: number) => s * x
    for (let j = 0; j < 12; j++) {
      const x = 0.124 + j * 0.0125
      rod(body, m.rim, [px(x), 0.088, -1.86], [px(x + 0.0045), 0.088, -1.86], 0.066, 0.066, 18)
    }
    rod(body, m.rim, [px(0.118), 0.088, -1.86], [px(0.29), 0.088, -1.86], 0.05, 0.05, 16)
    for (const y of [0.132, 0.147])
      rod(body, m.metal, [px(0.12), y, -1.912], [px(0.282), y - 0.006, -1.9], 0.006, 0.006, 8)
    // Quarter-turn studs, countersunk flush in the skin.
    const stud = (angle: number, z: number) => {
      const p = new T.Vector3(...hull(angle, z)), d = 0.02
      const n = new T.Vector3(...hull(angle + d, z)).sub(new T.Vector3(...hull(angle - d, z))).normalize()
      n.set(n.y, -n.x, 0)
      const at = (r: number) => p.clone().addScaledVector(n, r).toArray()
      rod(body, m.metal, at(-0.002), at(0.0013), 0.0068, 0.0062, 12)
      const slot = box(body, m.seal, ...(at(0.0013) as Point), 0.0011, 0.009, 0.0006)
      slot.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), n)
      slot.rotateZ(z * 40)
    }
    for (const z of fasteners) stud(either(split - 0.045, s), z)
    for (const a of [-1.15, -0.72, -0.25, 0.2, 0.62, 1.25]) stud(either(a, s), seam + 0.02)
    // Two over-centre latches draw each door down onto the belly sheet.
    for (const z of [-1.67, -1.25]) {
      const [x, y] = hull(either(split, s), z, 0.002)
      const latch = group(body, x, y, z)
      latch.rotation.z = -s * 0.42
      box(latch, m.metal, 0, 0, 0, 0.005, 0.026, 0.064)
      box(latch, m.rim, s * 0.0025, -0.001, 0.004, 0.0035, 0.011, 0.046)
    }
  }
}

// The oil cooler looks out through a pressed frame under the crankshaft.
function chin(body: T.Group, m: Finishes) {
  const at = { y: -0.158, w: 0.088, h: 0.034 }
  const shape = [[1.2, 0.004], [1.17, -0.006], [1.1, -0.0125], [1.03, -0.012], [0.98, -0.007], [0.97, 0.004]]
  loft(body, m.yellow, shape.length, 49, (i, j) => {
    const [x, y] = rounded((-j * Math.PI) / 24, at.w, at.h), [f, d] = shape[i]
    const g = (0.012 * (f - 1)) / 0.2 // even flange all round
    const l = Math.hypot(x, y)
    const px = x * (1 + (g * 1.4) / l), py = at.y + y * (1 + (g * 1.4) / l)
    return [px, py, bowl(px, py) + d, i / 5, j / 48]
  })
  for (let i = -8; i <= 8; i++) {
    const x = i * 0.0098, z = bowl(x, at.y)
    box(body, m.seal, x, at.y, z - 0.001, 0.0099, at.h * 1.94, 0.004)
    box(body, m.rim, x, at.y, z - 0.004, 0.0016, at.h * 1.9, 0.004)
  }
  for (let i = -5; i <= 5; i++) box(body, m.rim, 0, at.y + i * 0.0058, bowl(0.04, at.y) - 0.005, at.w * 1.85, 0.0012, 0.003)
}

function accessories(body: T.Group, m: Finishes) {
  // Oil cooler in the chin, and the separate scoop and pleated filter below.
  function scoop(y: number, z: number, w: number, h: number, depth: number) {
    const sections = [
      [0.9, 0],
      [1, 0.009],
      [1.04, 0.036],
      [1.09, depth * 0.74],
      [0.86, depth],
    ]
    loft(body, m.yellow, sections.length, 33, (i, j) => {
      const [r, d] = sections[i],
        a = (j * Math.PI) / 16
      const round = (x: number) => Math.sign(x) * Math.abs(x) ** 0.52
      return [
        r * w * round(Math.cos(a)),
        y + r * h * round(Math.sin(a)) + d * 0.17,
        z + d,
        i / 4,
        j / 32,
      ]
    })
    box(body, m.seal, 0, y, z + 0.004, w * 1.7, h * 1.68, 0.011)
    for (let i = -3; i <= 3; i++) {
      const d = i * h * 0.209
      box(body, m.rim, 0, y + d, z - 0.004, w * 1.63, 0.0025, 0.004)
    }
    for (let i = -10; i <= 10; i++)
      box(body, m.rim, i * w * 0.077, y, z - 0.002, 0.003, h * (1.43 - 0.35 * (i / 10) ** 4), 0.006)
  }
  chin(body, m)
  scoop(-0.346, -1.822, 0.137, 0.064, 0.318)
  const hose = new T.CatmullRomCurve3([
    new T.Vector3(0, -0.337, -1.61),
    new T.Vector3(-0.057, -0.384, -1.48),
    new T.Vector3(-0.166, -0.363, -1.37),
    new T.Vector3(-0.185, -0.282, -1.288),
  ])
  mesh(body, new T.TubeGeometry(hose, 20, 0.041, 12), 0x95432a)
  for (let j = 0; j < 24; j++) {
    const t = j / 24
    rod(
      body,
      j === 1 || j === 21 ? m.metal : m.rim,
      hose.getPoint(t).toArray(),
      hose.getPoint(t + 0.009).toArray(),
      0.043,
      0.043,
      12,
    )
  }
  const pipe = new T.CatmullRomCurve3([
    new T.Vector3(0.231, -0.25, -1.272),
    new T.Vector3(0.267, -0.447, -1.208),
    new T.Vector3(0.304, -0.517, -1.146),
    new T.Vector3(0.343, -0.56, -1.012),
  ])
  mesh(body, new T.TubeGeometry(pipe, 14, 0.041, 20), m.tube)
  rod(body, m.metal, pipe.getPoint(0.92).toArray(), pipe.getPoint(1).toArray(), 0.042, 0.043, 20)
  rod(
    body,
    m.seal,
    pipe.getPoint(1).toArray(),
    pipe.getPoint(1).addScaledVector(pipe.getTangent(1), 0.001).toArray(),
    0.036,
    0.036,
    20,
  )
  rod(body, m.metal, [-0.247, -0.259, -1.17], [-0.259, -0.471, -1.044], 0.012)
  rod(body, m.seal, [-0.259, -0.471, -1.044], [-0.26, -0.473, -1.042], 0.01)
}

function blades(prop: T.Group, m: Finishes) {
  const c = canvas(256, 1024),
    rng = random(315)
  c.fillStyle = '#393c3b'
  c.fillRect(0, 0, 256, 1024)
  // Satin alloy face and a dark, anti-glare rear face. Rub through
  // the leading edge, particularly near the fast-moving tips.
  const gleam = c.createLinearGradient(125, 0, 256, 0)
  gleam.addColorStop(0, '#8d8c83')
  gleam.addColorStop(0.34, '#656665')
  gleam.addColorStop(0.84, '#444543')
  gleam.addColorStop(1, '#353532')
  c.fillStyle = gleam
  c.fillRect(125, 0, 131, 1024)
  c.fillStyle = '#f4c035'
  c.fillRect(0, 0, 256, 85)
  c.fillStyle = '#e1ddd0'
  c.fillRect(0, 96, 256, 9)
  c.fillStyle = '#adaea4'
  c.fillRect(112, 0, 32, 1024)
  for (let i = 0; i < 1500; i++) {
    c.fillStyle = i % 2 ? '#cfcfb666' : '#28262355'
    c.fillRect(128 + (rng() - 0.5) * rng() * 86, 1024 * rng() ** 1.6, 1, rng() ** 4 * 16)
  }
  const alloy = m.metal.clone()
  alloy.envMap = m.yellow.envMap
  alloy.roughness = 0.48
  alloy.envMapIntensity = 0.94
  alloy.color.setHex(0xffffff)
  alloy.map = texture(c)
  alloy.side = T.DoubleSide
  // 74DM56 form stations (r/R, chord/D, thickness/chord, pitch/D), scaled
  // to the simulated disc. Round off the shank and outer 3% of the tip.
  const form = [
    [0.064, 0.039, 0.96, 0.18],
    [0.12, 0.035, 0.86, 0.3],
    [0.2, 0.0376, 0.6, 0.449],
    [0.3, 0.057, 0.386, 0.58],
    [0.4, 0.0707, 0.228, 0.635],
    [0.5, 0.076, 0.16, 0.63],
    [0.6, 0.0727, 0.141, 0.63],
    [0.7, 0.0624, 0.126, 0.631],
    [0.8, 0.0521, 0.112, 0.633],
    [0.9, 0.0424, 0.102, 0.638],
    [0.97, 0.036, 0.098, 0.645],
    [0.986, 0.032, 0.097, 0.647],
    [0.996, 0.022, 0.096, 0.648],
    [1, 0.002, 0.09, 0.648],
  ]
  for (const s of [-1, 1])
    loft(prop, alloy, form.length, 25, (i, j) => {
      const [r, w, h, pitch] = form[i],
        chord = w * propeller.radius * 2
      const a = (j * Math.PI) / 12,
        t = (1 + Math.cos(a)) * 0.5
      const twist = Math.atan(pitch / (Math.PI * r)) + 0.049
      const foil =
        5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4)
      const f = Math.min(1, Math.max(0, (r - 0.12) / 0.23))
      const depth =
        chord *
        (h * ((1 - f) * Math.sin(a) * 0.5 + f * foil * Math.sign(Math.sin(a))) -
          0.11 * f * t * (1 - t))
      const x = chord * (0.5 - t) + 0.022 * r
      return [
        s * (x * Math.cos(twist) + depth * Math.sin(twist)),
        s * r * propeller.radius,
        depth * Math.cos(twist) - x * Math.sin(twist),
        j / 24,
        r,
      ]
    })
}

export function engine(body: T.Group, root: T.Group, m: Finishes) {
  cowl(body, m)
  accessories(body, m)
  const hub = group(root, 0, 0.034, -2.101),
    prop = group(hub),
    flange = group(hub)
  prop.name = 'Propeller blades'
  blades(prop, m)
  bake(prop, true)
  rod(body, m.rim, [0, 0.034, -1.985], [0, 0.034, -2.044], 0.092, 0.085, 32)
  // A spun and polished spinner on its back plate, turned from one sheet.
  rod(flange, m.rim, [0, 0, 0.058], [0, 0, 0.05], 0.121, 0.125, 48)
  const spun = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24
    return new T.Vector2(0.127 * Math.sqrt(Math.max(0, 1 - t ** 2.15)) * (1 - 0.1 * t), 0.05 + (t - 0.12 * t * (1 - t)) * -0.272)
  })
  const cone = mesh(flange, new T.LatheGeometry(spun.map((p) => new T.Vector2(p.x, -p.y)), 48), m.polish)
  cone.rotation.x = -Math.PI / 2
  for (let j = 0; j < 8; j++) {
    const a = (j * Math.PI) / 4 + 0.2
    const at = (r: number) => [r * Math.cos(a), r * Math.sin(a), 0.036]
    rod(flange, m.metal, at(0.12), at(0.1285), 0.0045, 0.004, 8)
  }
  bake(flange, true)
  hub.rotation.z = 0.72
  // Turning fast, the blades cover each ring of the disc for their own share of the time: a good part
  // of it near the hub, hardly any at the tips, where the yellow bands draw a faint hoop.
  const smear = canvas(256), share = smear.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [r, ink, cover] of [[0.1, '62,60,54', 0.9], [0.2, '62,60,54', 0.72], [0.3, '62,60,54', 0.73], [0.5, '62,60,54', 0.58], [0.7, '62,60,54', 0.34], [0.885, '62,60,54', 0.19], [0.9, '196,150,34', 0.4], [0.985, '196,150,34', 0.3], [1, '196,150,34', 0]] as const)
    share.addColorStop(r, `rgba(${ink},${cover})`)
  smear.fillStyle = share
  smear.fillRect(0, 0, 256, 256)
  const blur = new T.MeshStandardMaterial({
    map: texture(smear),
    roughness: 0.55,
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
    forceSinglePass: true,
  })
  const disc = mesh(root, new T.CircleGeometry(propeller.radius, 64), blur, 0, 0.034, -2.101)
  disc.castShadow = false
  // Cranking and idling, the blades turn at their real speed. Faster, they blur into the
  // disc, turned slower than life so the frame rate never strobes them backwards.
  return (dt: number, rpm: number, cockpit: boolean) => {
    prop.visible = rpm < 700
    disc.visible = rpm > 500
    blur.opacity = (cockpit ? 0.045 : 0.24) * Math.min(1, (rpm - 500) / 200)
    // Inside the cockpit at cruise rpm, the blades are replaced by the blur disc
    // and the nose flange sits occluded below the cowling brow; skip spinning
    // the hub so its batched hardware and shadow caster stay clean.
    if (rpm > 0 && (prop.visible || !cockpit)) {
      hub.rotation.z -= dt * (rpm < 400 ? (rpm * Math.PI) / 30 : 41.9 + ((rpm - 400) / 2300) * 70)
    }
  }
}
