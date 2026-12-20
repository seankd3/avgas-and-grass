import * as T from 'three'
import { box, group, mesh, rod, bake } from '../shapes'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { loft, type Point } from './skin'
import { baseRelief } from './finish'
import { propeller } from '../sim/gear'

// Longitudinal station, half beam at the cylinders, crown, chin, cheek projection.
// The lower sheet tucks under the rocker covers. The side doors stand proud of
// the firewall at the cooling exits. All sections meet the existing windshield.
const sections = [
  [-1.958, 0.405, 0.288, -0.222, 0.015],
  [-1.92, 0.441, 0.3, -0.244, 0.024],
  [-1.88, 0.463, 0.308, -0.261, 0.033],
  [-1.82, 0.479, 0.314, -0.283, 0.041],
  [-1.73, 0.491, 0.321, -0.305, 0.054],
  [-1.57, 0.495, 0.329, -0.327, 0.059],
  [-1.38, 0.487, 0.337, -0.352, 0.053],
  [-1.21, 0.469, 0.344, -0.369, 0.045],
  [-1.074, 0.461, 0.348, -0.379, 0.035],
  [-1.041, 0.464, 0.349, -0.381, 0.033],
  [-1.036, 0.418, 0.349, -0.381, 0.012],
  [-0.92, 0.403, 0.35, -0.388, 0],
]
// Lateral fraction, height relative to shaft, relief below cheek.
const profile = [
  [0, 1, 0],
  [0.28, 0.986, 0],
  [0.53, 0.938, 0],
  [0.69, 0.868, 0],
  [0.806, 0.782, 0],
  [0.91, 0.645, 0],
  [0.972, 0.484, 0],
  [0.996, 0.315, 0],
  [1, 0.105, 0],
  [0.994, -0.083, 0],
  [0.978, -0.19, 0.08],
  [0.95, -0.266, 0.35],
  [0.915, -0.313, 0.72],
  [0.89, -0.358, 1],
  [0.869, -0.448, 1],
  [0.827, -0.68, 0.79],
  [0.765, -0.853, 0.5],
  [0.679, -0.935, 0.28],
  [0.531, -0.973, 0.09],
  [0.295, -0.994, 0],
  [0, -1, 0],
]
const start = sections[0][0],
  length = sections[sections.length - 1][0] - start
const u = (z: number) => (z - start) / length
const v = (j: number) => 1 - j / (profile.length - 1)

// Use these same stations for the baked witness marks and the metal studs.
const studRows = [4, 12], studStations = [3, 4, 5, 6, 7, 8]
function enamel(m: Finishes, starboard: boolean) {
  const c = canvas(1024),
    height = baseRelief(m.yellow, 1024),
    rng = random(starboard ? 834 : 835)
  c.fillStyle = '#fffefa'
  c.fillRect(0, 0, 1024, 1024)
  // Recessed seams share the station coordinates of the fasteners.
  for (const ctx of [c, height]) {
    function joint(x: number, y: number, w: number, h: number) {
      for (const [r, color] of [
        [4, '#67431b22'],
        [1.6, '#623d1c44'],
        [0.6, '#49281199'],
      ] as const) {
        ctx.fillStyle = color
        ctx.fillRect(x - r, y - r, w + 2 * r, h + 2 * r)
      }
      ctx.fillStyle = '#fffef9'
      ctx.fillRect(x + 1, y + 1, w + 1, h + 1)
    }
    const front = u(sections[3][0]) * 1024,
      rear = u(sections[9][0]) * 1024
    for (const j of studRows) joint(front, (1 - v(j)) * 1024, rear - front, 0)
    for (const x of [front, rear, 1019]) joint(x, 0, 0, 1024)
    // The upper oil door is on the right only. The narrow piano hinge
    // follows the top of the hatch and the slotted catch sits at its foot.
    if (starboard) {
      for (const [width, colour] of [
        [7, '#7151333d'],
        [2.2, '#533311bb'],
      ] as const) {
        ctx.beginPath()
        ctx.roundRect(603, 70, 172, 94, 11)
        ctx.lineWidth = width
        ctx.strokeStyle = colour
        ctx.stroke()
      }
      for (let i = 619; i < 758; i += 10) {
        ctx.fillStyle = '#6a523b'
        ctx.fillRect(i, 67, 9, 5)
        ctx.fillStyle = '#fff0d2'
        ctx.fillRect(i, 68, 9, 2)
      }
      ctx.fillStyle = '#734f2a'
      ctx.beginPath()
      ctx.ellipse(689, 151, 10, 5, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff7d8'
      ctx.fillRect(682, 150, 14, 1)
    }
    // A row of flush rivets follows the nose bowl and the small edge
    // flange at the firewall. Leave a faint dimple in the height map.
    for (const x of [front - 10, rear - 13, 1004])
      for (let y = 16; y < 1018; y += 32) {
        ctx.fillStyle = '#603e2177'
        ctx.beginPath()
        ctx.ellipse(x, y, 3.4, 2.45, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#fffce2'
        ctx.fillRect(x - 2, y - 1.8, 4, 1.8)
      }
    // The broad pull of the sheet around each washer breaks the reflected
    // horizon. The dark contact line sits just outside the metal itself.
    for (const j of studRows)
      for (const i of studStations) {
        const x = u(sections[i][0]) * 1024, y = (1 - v(j)) * 1024
        ctx.save()
        ctx.translate(x, y)
        ctx.scale(1, j === 4 ? 0.78 : 1.68)
        const pull = ctx.createRadialGradient(0, 0, 8, 0, 0, 32)
        pull.addColorStop(0, ctx === height ? '#330000' : '#341e0dd9')
        pull.addColorStop(0.22, ctx === height ? '#680000cc' : '#79401742')
        pull.addColorStop(1, '#80000000')
        ctx.fillStyle = pull
        ctx.fillRect(-32, -32, 64, 64)
        ctx.restore()
      }
    if (ctx === height) continue
    const shade = ctx.createLinearGradient(rear, 0, 1024, 0)
    shade.addColorStop(0, '#251c14dd')
    shade.addColorStop(0.4, '#53361244')
    shade.addColorStop(1, '#62361900')
    ctx.fillStyle = shade
    ctx.fillRect(rear, 228, 1024 - rear, 360)
  }
  for (let i = 0; i < 2600; i++) {
    const x = rng() * 1024,
      y = rng() * 1024
    c.fillStyle = i % 3 ? '#53342128' : '#89694936'
    c.fillRect(x, y, 1 + rng() ** 5 * (y > 760 ? 182 : 7), rng() * 2)
    if (i % 4 === 0) {
      c.fillStyle = i % 8 ? '#ffefbd' : '#78512c88'
      c.fillRect(x, (i % 12 ? 614 : 205) + rng() ** 3 * 6, rng() ** 3 * 7, 1)
    }
  }
  // Aft-facing dirt trails, longest below the cooling exit.
  for (let j = 0; j < 250; j++) {
    const x = 884 + rng() * 32,
      y = 300 + rng() ** 0.66 * 353
    c.fillStyle = '#462c1916'
    c.fillRect(x, y, rng() ** 3 * 124, rng() ** 2 * 7)
  }
  const paint = m.yellow.clone()
  paint.map = texture(c)
  paint.normalMap = normalMapFromCanvas(height, 0.78, false)
  paint.clearcoatNormalMap = paint.normalMap
  paint.clearcoatNormalScale.setScalar(0.53)
  paint.normalScale = new T.Vector2(1, 1)
  paint.roughness = 0.58
  paint.metalness = 0.08
  paint.shadowSide = T.BackSide
  return paint
}

function cowl(body: T.Group, m: Finishes) {
  const duct = m.seal.clone()
  duct.side = T.DoubleSide
  for (const s of [-1, 1]) {
    const paint = enamel(m, s > 0)
    function point(i: number, j: number): Point {
      const [z, w, top, bottom, tuck] = sections[i],
        [x, y, k] = profile[j]
      const exit = i === 9 ? 0.036 * Math.sin(Math.PI * T.MathUtils.clamp((j - 4) / 8, 0, 1)) : 0
      return [s * (w * x - tuck * k + exit), 0.034 + y * (y < 0 ? 0.034 - bottom : top - 0.034), z]
    }
    // Mirroring X reverses the winding. Both skins must face outward for
    // the back-face shadow pass.
    const columnOf = (j: number) => s < 0 ? profile.length - 1 - j : j
    const skin = loft(body, paint, sections.length, profile.length, (i, column) => {
      const j = columnOf(column)
      return [...point(i, j), u(sections[i][0]), v(j)]
    })
    // The paint has two UV islands, but the crown and chin are continuous
    // metal. Use the same longitudinal tangent on both sides of each join
    // so the reflected sky crosses the nose without a centreline crease.
    for (const j of [0, profile.length - 1])
      for (let i = 0; i < sections.length; i++) {
        const [, ay, az] = point(Math.max(0, i - 1), j)
        const [, by, bz] = point(Math.min(sections.length - 1, i + 1), j)
        const scale = (j === 0 ? 1 : -1) / Math.hypot(by - ay, bz - az)
        skin.geometry.attributes.normal.setXYZ(i * profile.length + columnOf(j), 0, (bz - az) * scale, (ay - by) * scale)
      }
    loft(body, m.yellow, 2, profile.length, (i, j) => {
      const [x, y, z] = point(sections.length - 1, j)
      return [i * x, y, z, i, v(j)]
    })
    // Wrap each half of the nose bowl around a genuine opening. The extra
    // stations along the centreline form the bridge behind the prop flange.
    const outside = profile.map((_, j) => point(0, j))
    for (const y of [-0.16, -0.07, 0.03, 0.11, 0.19, 0.25]) outside.push([0, y, start])
    const lip = [
      [0.115, 0.232],
      [0.16, 0.24],
      [0.221, 0.242],
      [0.271, 0.237],
      [0.31, 0.228],
      [0.345, 0.212],
      [0.369, 0.192],
      [0.381, 0.165],
      [0.383, 0.137],
      [0.38, 0.107],
      [0.371, 0.08],
      [0.356, 0.057],
      [0.334, 0.039],
      [0.308, 0.026],
      [0.277, 0.017],
      [0.242, 0.012],
      [0.21, 0.012],
      [0.184, 0.015],
      [0.163, 0.023],
      [0.149, 0.037],
      [0.137, 0.057],
      [0.126, 0.084],
      [0.108, 0.11],
      [0.087, 0.135],
      [0.074, 0.162],
      [0.074, 0.192],
      [0.089, 0.217],
    ]
    for (const p of lip) {
      p[0] = 0.23 + 0.9 * (p[0] - 0.23)
      p[1] = 0.125 + 0.9 * (p[1] - 0.125)
    }
    const rings = [
      [0, start],
      [0.14, -1.982],
      [0.34, -2.001],
      [0.66, -2.011],
      [0.88, -2.009],
      [0.97, -2.002],
      [1, -1.989],
      [1.02, -1.97],
    ]
    loft(body, m.yellow, rings.length, outside.length + 1, (i, j) => {
      const k = j % outside.length,
        [x, y] = outside[k],
        [a, b] = lip[k],
        [t, z] = rings[i]
      return [x + (s * a - x) * t, y + (b - y) * t, z, i / 7, j / outside.length]
    })
    // Deep shadow inside the duct, with baffles, barrels and cooling fins.
    loft(body, duct, 4, lip.length + 1, (i, j) => {
      const [x, y] = lip[j % lip.length],
        t = [1.02, 1.09, 1.09, 0][i]
      const px = i === 0 ? x * 1.02 - outside[j % lip.length][0] * s * 0.02 : 0.23 + (x - 0.23) * t,
        py = i === 0 ? y * 1.02 - outside[j % lip.length][1] * 0.02 : 0.125 + (y - 0.125) * t
      return [s * px, py, [-1.973, -1.934, -1.843, -1.843][i], i / 2, j / lip.length]
    })
    rod(body, m.rim, [s * 0.123, 0.112, -1.876], [s * 0.33, 0.112, -1.876], 0.056, 0.056, 16)
    // Reflective pushrod tubes above each cylinder and an angled baffle.
    for (const y of [0.176, 0.195]) {
      rod(body, m.metal, [s * 0.128, y + 0.01, -1.913], [s * 0.326, y, -1.895], 0.0065, 0.0065, 8)
      for (const x of [0.154, 0.273])
        rod(
          body,
          m.rim,
          [s * x, y + 0.006, -1.906],
          [s * (x + 0.017), y + 0.006, -1.905],
          0.009,
          0.009,
          8,
        )
    }
    box(body, m.tube, s * 0.319, 0.129, -1.921, 0.038, 0.125, 0.009).rotation.y = -s * 0.47
    for (let j = 0; j < 10; j++) {
      const x = s * (0.152 + j * 0.017)
      rod(body, m.rim, [x, 0.112, -1.875], [x + s * 0.006, 0.112, -1.875], 0.068, 0.068, 12)
    }
    box(body, m.rim, s * 0.329, 0.137, -1.894, 0.048, 0.14, 0.031)
    // Long hinge knuckles interrupt the highlight along the rolled cheek.
    for (let i = 3; i < 8; i++) {
      const a = new T.Vector3(...point(i, 4)),
        b = new T.Vector3(...point(i + 1, 4))
      for (let k = 0; k < 4; k++)
        rod(
          body,
          k % 2 ? m.yellow : m.metal,
          a
            .clone()
            .lerp(b, (k + 0.08) / 4)
            .toArray(),
          a
            .clone()
            .lerp(b, (k + 0.96) / 4)
            .toArray(),
          0.0038,
          0.0038,
          6,
        )
    }
    // Quarter-turn slotted studs, seated on tapered washers normal to the skin.
    for (const j of studRows)
      for (const i of studStations) {
        const p = new T.Vector3(...point(i, j)),
          a = new T.Vector3(...point(i, j - 1)),
          b = new T.Vector3(...point(i, j + 1)),
          tangent = b.sub(a).normalize()
        const n = new T.Vector3(-s * tangent.y, s * tangent.x, 0)
        const offset = (r: number) => p.clone().addScaledVector(n, r).toArray()
        rod(body, m.rim, offset(-0.002), offset(0.001), 0.012, 0.011, 12)
        rod(body, m.metal, offset(0.001), offset(0.003), 0.01, 0.008, 12)
        const slot = box(body, m.seal, ...offset(0.0031), 0.0013, 0.012, 0.0008)
        slot.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), n)
        slot.rotateZ(i * 2.36)
      }
    for (const i of [4, 7]) {
      const [x, y, z] = point(i, 10)
      const latch = group(body, x, y, z)
      latch.rotation.z = -s * 0.35
      box(latch, m.rim, 0, 0, 0, 0.009, 0.04, 0.078)
      box(latch, m.metal, s * 0.005, 0, 0, 0.009, 0.033, 0.073)
      rod(latch, m.rim, [s * 0.009, -0.008, -0.029], [s * 0.009, 0.008, -0.029], 0.006)
      box(latch, m.metal, s * 0.014, 0, 0.004, 0.007, 0.016, 0.059).rotation.y = s * 0.09
    }
  }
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
  scoop(-0.133, -2.021, 0.118, 0.046, 0.118)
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
  rod(flange, m.metal, [0, 0, 0.062], [0, 0, -0.052], 0.076, 0.076, 32)
  rod(flange, m.rim, [0, 0, 0.063], [0, 0, 0.047], 0.094, 0.094, 32)
  rod(flange, m.metal, [0, 0, -0.051], [0, 0, -0.068], 0.093, 0.089, 32)
  rod(flange, m.rim, [0, 0, -0.068], [0, 0, -0.07], 0.044, 0.044, 24)
  rod(flange, m.metal, [0, 0, -0.07], [0, 0, -0.091], 0.037, 0.029, 24)
  for (let j = 0; j < 6; j++) {
    const x = 0.065 * Math.cos((j * Math.PI) / 3),
      y = 0.065 * Math.sin((j * Math.PI) / 3)
    rod(flange, m.rim, [x, y, -0.068], [x, y, -0.071], 0.015, 0.015, 12)
    rod(flange, m.metal, [x, y, -0.071], [x, y, -0.084], 0.011, 0.011, 6)
  }
  // Paired lock wire passes through the flats of the six bolt heads.
  for (let i = 0; i < 6; i += 2) {
    const at = (j: number, r: number) => [
      r * Math.cos((j * Math.PI) / 3),
      r * Math.sin((j * Math.PI) / 3),
      -0.08,
    ]
    rod(flange, m.rim, at(i, 0.071), at(i + 1, 0.06), 0.0011, 0.0011, 5)
    rod(flange, m.metal, at(i, 0.069), at(i + 1, 0.058), 0.0008, 0.0008, 5)
  }
  bake(flange, true)
  hub.rotation.z = 0.72
  const blur = new T.MeshStandardMaterial({
    color: 0x434038,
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
    prop.visible = rpm < 900 || (!cockpit && rpm < 1300)
    disc.visible = rpm > 500
    blur.opacity = (cockpit ? 0.021 : 0.095) * Math.min(1, (rpm - 500) / 700)
    // Inside the cockpit at cruise rpm, the blades are replaced by the blur disc
    // and the nose flange sits occluded below the cowling brow; skip spinning
    // the hub so its batched hardware and shadow caster stay clean.
    if (rpm > 0 && (prop.visible || !cockpit)) {
      hub.rotation.z -= dt * (rpm < 400 ? (rpm * Math.PI) / 30 : 41.9 + ((rpm - 400) / 2300) * 70)
    }
  }
}
