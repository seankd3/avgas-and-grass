import { cockpitInterior } from './cockpit/interior'
import * as T from 'three'
import { group, mesh, rod, box, sphere, bake, label } from './shapes'
import type { Plane } from './flight'
const gold = 0xffae16,
  dark = 0x20292c,
  black = 0x14191e,
  cream = 0xffefc6,
  silver = 0x9a9e97,
  red = 0xd94324
const glass = new T.MeshStandardMaterial({
  color: 0x80cddb,
  transparent: true,
  opacity: 0.23,
  side: T.DoubleSide,
  roughness: 0.14,
  depthWrite: false,
})
const rubber = new T.MeshStandardMaterial({ color: 0x19191a, roughness: 0.95 })
export function aircraft(scene: T.Scene) {
  const root = group(scene),
    body = group(root),
    props = group(root, 0, 0.04, -1.98)
  const exterior = group(root),
    shell = group(exterior),
    wheels = group(root)
  // Fabric-covered fuselage with a tapered tail.
  const frames = [
    [-1.83, 0.395, 0.403, 0.04],
    [-1.61, 0.52, 0.49, 0.04],
    [-0.8, 0.555, 0.54, 0.01],
    [0.53, 0.54, 0.5, -0.03],
    [1.36, 0.415, 0.49, 0.02],
    [4.42, 0.075, 0.16, 0.04],
  ]
  function skin(rows: number[][], color: number) {
    const vertices: number[] = []
    const point = ([z, w, h, y]: number[], i: number) => [
      w * Math.sin((i * Math.PI) / 10),
      y + h * Math.cos((i * Math.PI) / 10),
      z,
    ]
    for (let k = 1; k < rows.length; k++)
      for (let i = 0; i < 20; i++) {
        const a = rows[k - 1],
          b = rows[k]
        vertices.push(
          ...point(a, i),
          ...point(b, i),
          ...point(a, i + 1),
          ...point(b, i),
          ...point(b, i + 1),
          ...point(a, i + 1),
        )
      }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
    geo.computeVertexNormals()
    mesh(exterior, geo, color)
  }
  skin(frames, gold)
  rod(shell, dark, [0, 0.04, -1.85], [0, 0.04, -1.79], 0.39, 0.4, 24)
  for (const s of [-1, 1]) {
    sphere(shell, black, 0.21 * s, 0.08, -1.852, 0.126, 0.112, 0.016)
    rod(shell, dark, [s * 0.29, -0.24, -1.3], [s * 0.39, -0.6, -1.15], 0.055)
    rod(shell, silver, [s * 0.39, -0.6, -1.15], [s * 0.39, -0.64, -0.98], 0.053)
    // Cabin longerons, door handles and windscreen pillars
    const x = s * 0.505
    rod(shell, dark, [x, 0.14, -0.98], [x, 0.99, -0.46], 0.037)
    rod(shell, gold, [x, 0.23, 0.98], [x, 1, 0.62], 0.038)
    rod(shell, dark, [x, 0.21, 0.27], [x, 1, 0.27], 0.024)
    box(shell, dark, x, 0.19, 0.01, 0.05, 0.07, 1.93)
    box(shell, silver, x * 1.11, 0.073, 0.205, 0.035, 0.04, 0.205)
    box(exterior, glass, x, 0.57, 0.06, 0.01, 0.71, 1.45)
    box(shell, dark, 0.24 * s, 0.285, 0.52, 0.42, 0.57, 0.13).rotation.x = 0.12
    rod(shell, dark, [x, 0.98, -0.42], [0, 0.215, -0.96], 0.017)
    for (const z of [-0.45, 0.54]) {
      rod(body, dark, [s * 0.48, -0.32, 0.04], [s * 3.67, 0.925, z], 0.043)
      rod(body, cream, [s * 2.17, 0.34, z * 0.54], [s * 2.17, 0.955, z], 0.014)
    }
    for (const [z, w, y] of [
      [-1.29, 0.51, 0.07],
      [-1.12, 0.53, 0.07],
      [-0.95, 0.54, 0.07],
    ]) {
      box(shell, dark, s * w, y, z, 0.03, 0.2, 0.043).rotation.x = 0.2
    }
    // Stripes follow the body between stations.
    for (let i = 2; i < frames.length; i++) {
      const [za, wa] = frames[i - 1],
        [zb, wb] = frames[i]
      const theta = Math.atan2(s * (wb - wa), zb - za)
      for (const [y, h, col] of [
        [-0.066, 0.142, dark],
        [-0.168, 0.045, cream],
      ]) {
        const stripe = box(
          shell,
          col,
          s * ((wa + wb) / 2 + 0.004),
          y + (i === 5 ? 0.056 : 0),
          (za + zb) / 2,
          0.015,
          h,
          Math.hypot(zb - za, wb - wa),
        )
        stripe.rotation.y = theta
        if (i === 5) stripe.rotation.x = -0.039
      }
    }
    // Axles, gear legs and bracing
    for (const z of [-0.78, 0.36]) {
      rod(body, gold, [s * 0.38, -0.31, z], [s * 1.09, -0.922, -0.56], 0.043)
    }
    rod(body, dark, [s * 1.09, -0.922, -0.56], [-s * 0.32, -0.34, -0.03], 0.025)
    rod(body, silver, [s * 1.09, -0.922, -0.56], [s * 0.65, -0.747, -0.39], 0.053)
    const tire = group(wheels, s * 1.07, 0, 0)
    mesh(tire, new T.TorusGeometry(0.323, 0.157, 16, 40), rubber).rotation.y = Math.PI / 2
    rod(tire, dark, [-0.105, 0, 0], [0.105, 0, 0], 0.214, 0.214, 24)
    rod(tire, silver, [-0.112, 0, 0], [0.112, 0, 0], 0.158, 0.158, 20)
    rod(tire, gold, [-0.124, 0, 0], [0.124, 0, 0], 0.092)
    for (let i = 0; i < 6; i++) {
      sphere(
        tire,
        black,
        s * 0.115,
        Math.sin(i * 1.047) * 0.12,
        Math.cos(i * 1.047) * 0.12,
        0.012,
        0.016,
        0.016,
      )
    }
  }
  wheels.position.set(0, -0.92, -0.56)
  const window = box(exterior, glass, 0, 0.6, -0.724, 0.985, 0.91, 0.016)
  window.rotation.x = 0.56
  box(shell, dark, 0, 0.416, -0.726, 0.96, 0.425, 0.37)
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.168
    rod(shell, silver, [x, 0.52, -0.55], [x, 0.52, -0.53], 0.073, 0.073, 24)
    rod(shell, black, [x, 0.52, -0.53], [x, 0.52, -0.521], 0.065, 0.065, 24)
  }
  const interior = cockpitInterior(root)
  // Rounded, ribbed high wing and painted tips.
  function wing(
    x: number,
    y: number,
    z: number,
    span: number,
    chord: number,
    h: number,
    color: number,
    parent = body,
  ) {
    box(parent, color, x, y, z, span, h, chord * 0.84)
    const leading = rod(
      parent,
      color,
      [x - span / 2, y, z - chord * 0.42],
      [x + span / 2, y, z - chord * 0.42],
      h * 0.5,
      h * 0.5,
      16,
    )
    leading.scale.z = 1.7
    box(parent, color, x, y - 0.02, z + chord * 0.46, span, h * 0.59, chord * 0.085)
  }
  // Keep the original enclosed centre section outside. The pilot sees the skylight.
  wing(0, 1.045, -0.01, 1.8, 1.61, 0.16, gold, shell)
  for (const s of [-1, 1]) {
    wing(s * 3.09, 1.045, -0.01, 4.38, 1.61, 0.16, gold)
    for (const x of [3.95, 4.26, 4.57]) wing(s * x, 1.045, -0.01, 0.145, 1.626, 0.165, dark)
    wing(s * 5.42, 1.045, -0.01, 0.28, 1.61, 0.16, dark)
    sphere(body, gold, s * 5.56, 1.045, -0.032, 0.23, 0.081, 0.798)
    sphere(body, s === 1 ? 0x52ff99 : red, s * 5.78, 1.05, -0.09, 0.046, 0.046, 0.076)
    box(body, dark, s * 3.45, 1.125, 0.481, 3.66, 0.006, 0.015)
    for (let i = 1; i < 13; i++) box(shell, 0xe99317, s * i * 0.394, 1.127, 0, 0.009, 0.008, 1.314)
  }
  wing(0, 0.1, 3.95, 3.3, 0.9, 0.074, gold)
  const fin = new T.Shape()
  fin.moveTo(3.02, 0)
  fin.lineTo(3.86, 1.26)
  fin.quadraticCurveTo(4.04, 1.53, 4.58, 1.42)
  fin.lineTo(4.69, 0.14)
  fin.lineTo(4.46, -0.17)
  fin.lineTo(3.02, 0)
  const tail = mesh(
    body,
    new T.ExtrudeGeometry(fin, { depth: 0.088, bevelEnabled: false }),
    gold,
    0.044,
    0,
    0,
  )
  tail.rotation.y = -Math.PI / 2
  for (const s of [-1, 1]) {
    box(body, dark, s * 0.046, 1.048, 4.205, 0.006, 0.145, 0.82)
    box(body, cream, s * 0.046, 0.924, 4.205, 0.006, 0.057, 0.8)
    label(root, 'N72AK', '#19252b', s * 0.052, 0.675, 4.114, 0.926, 0.27, (s * Math.PI) / 2)
  }
  rod(body, black, [0, -0.08, 4.05], [0, -0.49, 4.47], 0.039)
  rod(body, black, [-0.066, -0.49, 4.47], [0.066, -0.49, 4.47], 0.186, 0.186, 20)
  sphere(body, gold, 0, 0.04, -1.936, 0.194, 0.194, 0.25)
  for (const s of [-1, 1]) {
    sphere(props, black, 0, s * 0.564, 0, 0.083, 0.49, 0.038)
    box(props, cream, 0, s * 0.928, 0, 0.122, 0.096, 0.056)
    box(props, red, 0, s * 0.842, 0, 0.143, 0.045, 0.06)
  }
  props.rotation.z = 0.45
  bake(shell)
  bake(body)
  bake(wheels)
  bake(props)
  const blur = new T.MeshBasicMaterial({
    color: 0xfbf2ce,
    opacity: 0.095,
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
  })
  const disc = mesh(root, new T.CircleGeometry(1.055, 48), blur, 0, 0.04, -1.986)
  disc.castShadow = false
  function pose(p: Plane, dt: number, engine: boolean, cockpit: boolean) {
    root.position.set(p.x, p.y - 0.56 * Math.sin(p.pitch) * (p.ground ? 1 : 0), p.z)
    root.rotation.set(p.pitch, -p.heading, p.bank * -1, 'YXZ')
    const scale = p.gear.radius / 0.48
    wheels.scale.set(1, scale, scale)
    props.visible = !engine || (!cockpit && p.throttle < 0.4)
    disc.visible = engine
    blur.opacity = cockpit ? 0.021 : 0.095
    interior(p, cockpit)
    exterior.visible = !cockpit
    if (engine) props.rotation.z += dt * (18 + p.throttle * 94)
  }
  return { root, pose }
}
