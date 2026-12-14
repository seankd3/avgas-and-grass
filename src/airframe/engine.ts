import * as T from 'three'
import { box, group, mesh, rod, sphere, bake } from '../shapes'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { loft } from './skin'

function enamel(m: Finishes) {
  const c = canvas(512, 512),
    rng = random(834)
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 145; i++) {
    const x = rng() * 500,
      y = 380 + rng() ** 0.42 * 132
    c.fillStyle = i % 3 ? '#49322255' : '#261f193f'
    c.fillRect(x, y, 3 + 155 * rng() ** 3, rng() * 5)
  }
  for (let i = 0; i < 850; i++) {
    c.fillStyle = i % 3 ? '#51351925' : '#85441736'
    c.fillRect(rng() ** 2 * 512, rng() * 512, rng() * 3, rng() * 1.6)
  }
  const paint = m.yellow.clone()
  paint.map = texture(c)
  return paint
}

export function engine(body: T.Group, root: T.Group, m: Finishes) {
  // Top deck, projecting cheek panels and rolled nose bowl.
  const sections = [
    [-2.005, 0.305, 0.292, 0.79],
    [-1.989, 0.372, 0.323, 0.85],
    [-1.945, 0.424, 0.341, 0.97],
    [-1.848, 0.457, 0.35, 1],
    [-1.52, 0.47, 0.369, 1],
    [-1.05, 0.435, 0.394, 1],
    [-0.918, 0.396, 0.402, 1],
  ]
  const profile = [
    [0, 1],
    [0.35, 0.969],
    [0.58, 0.891],
    [0.77, 0.779],
    [0.905, 0.608],
    [0.973, 0.438],
    [1, 0.214],
    [0.995, -0.14],
    [0.937, -0.338],
    [0.838, -0.444],
    [0.757, -0.564],
    [0.66, -0.84],
    [0.49, -0.973],
    [0.31, -1.034],
    [0, -1.057],
  ]
  box(body, m.yellow, 0, -0.013, -0.917, 0.791, 0.674, 0.014)
  const cowling = enamel(m)
  cowling.bumpScale = 0.000018
  cowling.shadowSide = T.BackSide
  for (const s of [-1, 1]) {
    const point = (i: number, j: number) => {
      const [z, w, h, scale] = sections[i],
        [x, y] = profile[j]
      return [s * x * w, 0.027 + y * h * (y < 0 ? scale : 0.943), z] as [number, number, number]
    }
    // Mirroring X reverses the triangle winding. Keep both skins outward
    // facing so BackSide shadows don't project the left half onto itself.
    loft(body, cowling, sections.length, profile.length, (i, column) => {
      const j = s < 0 ? profile.length - 1 - column : column
      return [...point(i, j), (sections[i][0] + 2.005) / 1.087, 1 - j / (profile.length - 1)]
    })
    loft(body, m.yellow, profile.length, 2, (j, i) => {
      const [x, y, z] = point(0, j)
      return [i * x, y, z, i, j / 14]
    })
    for (const j of [2, 9]) {
      for (let i = 3; i < 6; i++) {
        const a = point(i, j),
          b = point(i + 1, j)
        rod(body, m.rim, a, b, 0.0032)
        for (let k = 0; k < 4; k++) {
          const p = new T.Vector3(...a).lerp(new T.Vector3(...b), k / 4)
          rod(body, m.metal, p.toArray(), [p.x + s * 0.006, p.y + 0.006, p.z], 0.005, 0.004, 8)
        }
      }
    }
    for (const i of [3, 5])
      for (let j = 0; j < 13; j++) rod(body, m.rim, point(i, j), point(i, j + 1), 0.0028)
    // Recessed cooling openings and horizontal internal cylinder fins.
    sphere(body, m.rim, s * 0.207, 0.105, -2.004, 0.14, 0.109, 0.026)
    sphere(body, m.seal, s * 0.205, 0.108, -2.014, 0.129, 0.097, 0.028)
    for (let i = -2; i <= 2; i++)
      box(body, m.rim, s * 0.212, 0.108 + i * 0.021, -2.04, 0.176 - 0.015 * Math.abs(i), 0.005, 0.003)
    for (let i = 0; i < 4; i++) {
      const x = s * (0.462 - 0.006 * i),
        z = -1.324 + i * 0.065
      rod(body, m.seal, [x, 0.087, z], [x - s * 0.003, -0.055, z + 0.04], 0.018)
      rod(body, m.yellow, [x + s * 0.01, 0.087, z - 0.018], [x + s * 0.01, -0.053, z + 0.022], 0.013)
    }
    for (const z of [-1.68, -1.102]) {
      const x = s * (z < -1.5 ? 0.44 : 0.408)
      box(body, m.metal, x, -0.084, z, 0.012, 0.043, 0.074)
      box(body, m.rim, x + s * 0.009, -0.086, z, 0.009, 0.012, 0.058)
    }
  }
  sphere(body, m.seal, 0, -0.172, -2.004, 0.123, 0.047, 0.021)
  box(body, m.yellow, 0, -0.316, -1.623, 0.258, 0.097, 0.345)
  box(body, m.rim, 0, -0.322, -1.799, 0.215, 0.059, 0.01)
  for (let i = -4; i <= 4; i++) box(body, m.metal, i * 0.021, -0.322, -1.806, 0.003, 0.054, 0.005)
  rod(body, m.rim, [0.228, -0.247, -1.218], [0.302, -0.506, -1.123], 0.043)
  rod(body, m.metal, [0.302, -0.506, -1.123], [0.321, -0.546, -1.021], 0.043)
  rod(body, m.seal, [0.321, -0.546, -1.021], [0.322, -0.548, -1.017], 0.036)
  const prop = group(root, 0, 0.034, -2.072)
  for (const s of [-1, 1]) {
    const stations = [
      [0.048, 0, 0.033, 0.032],
      [0.189, 0, 0.048, 0.027],
      [0.324, 0.007, 0.069, 0.021],
      [0.535, 0.018, 0.079, 0.016],
      [0.78, 0.029, 0.067, 0.012],
      [0.91, 0.033, 0.057, 0.009],
      [1.014, 0.03, 0.048, 0.008],
      [1.038, 0.03, 0.032, 0.006],
      [1.046, 0.03, 0.004, 0.002],
    ]
    for (const [start, end, material] of [
      [0, 5, m.rim],
      [5, 8, m.yellow],
    ] as const)
      loft(prop, material, end - start + 1, 17, (i, j) => {
        const [r, offset, w, h] = stations[start + i],
          a = (j * Math.PI) / 8,
          twist = 0.93 - 0.78 * r
        return [
          s * (offset + w * Math.cos(a) * Math.cos(twist)),
          s * r,
          h * Math.sin(a) - w * Math.cos(a) * Math.sin(twist),
          r,
          j / 16,
        ]
      })
  }
  rod(body, m.rim, [0, 0.034, -2.011], [0, 0.034, -2.111], 0.119, 0.124, 32)
  sphere(body, m.yellow, 0, 0.034, -2.107, 0.126, 0.126, 0.115)
  for (let i = 0; i < 8; i++)
    sphere(
      body,
      m.metal,
      0.117 * Math.sin((i * Math.PI) / 4),
      0.034 + 0.117 * Math.cos((i * Math.PI) / 4),
      -2.151,
      0.005,
      0.005,
      0.005,
    )
  bake(prop, true)
  prop.rotation.z = 0.72
  const blur = new T.MeshStandardMaterial({
    color: 0x434038,
    roughness: 0.55,
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
    forceSinglePass: true,
  })
  const disc = mesh(root, new T.CircleGeometry(1.046, 64), blur, 0, 0.034, -2.072)
  disc.castShadow = false
  return (dt: number, running: boolean, cockpit: boolean, throttle: number) => {
    prop.visible = !running || (!cockpit && throttle < 0.4)
    disc.visible = running
    blur.opacity = cockpit ? 0.021 : 0.095
    if (running) prop.rotation.z += dt * (18 + throttle * 94)
  }
}
