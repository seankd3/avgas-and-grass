import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { loft } from '../airframe/skin'
import { bake, mesh } from '../shapes'
import type { Materials } from './models'

// Author the prop in millimetres. The hand, contact markers and animated
// joints stay in the same metre coordinates as the rest of the pilot.
type Point = [number, number, number]
const unit = 0.001
function part(parent: T.Group, geo: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0) {
  return mesh(parent, geo.scale(unit, unit, unit), mat, x * unit, y * unit, z * unit)
}
function block(
  p: T.Group,
  m: T.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r = 0,
) {
  return part(
    p,
    r ? new RoundedBoxGeometry(w, h, d, r > 2 ? 2 : 1, r) : new T.BoxGeometry(w, h, d),
    m,
    x,
    y,
    z,
  )
}
function tube(p: T.Group, m: T.Material, y: number, z0: number, z1: number, r: number, end = r, sides = 32) {
  const geo = new T.CylinderGeometry(end, r, Math.abs(z1 - z0), sides)
  return part(p, geo.rotateX(Math.sign(z1 - z0) * Math.PI / 2), m, 0, y, (z0 + z1) / 2)
}
function edge(p: T.Group, m: T.Material, points: Point[], radius: number) {
  const path = new T.CatmullRomCurve3(points.map(a => new T.Vector3(...a)))
  return part(p, new T.TubeGeometry(path, points.length * 3, radius, 8), m)
}
function profile(p: T.Group, m: T.Material, pts: [number, number][], width: number, bevel = 0.65) {
  const shape = new T.Shape()
  const corners = pts.map(([z, y]) => new T.Vector2(z, y))
  for (const [i, p] of corners.entries()) {
    const toward = (step: number) => {
      const q = corners[(i + corners.length + step) % corners.length]
      return p.clone().lerp(q, Math.min(0.32, (bevel * 2.4) / p.distanceTo(q)))
    }
    const a = toward(-1),
      b = toward(1)
    if (!i) shape.moveTo(a.x, a.y)
    else shape.lineTo(a.x, a.y)
    shape.quadraticCurveTo(p.x, p.y, b.x, b.y)
  }
  shape.closePath()
  const depth = width - bevel * 2
  const geo = new T.ExtrudeGeometry(shape, {
    depth,
    curveSegments: 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
  })
  geo.translate(0, 0, -depth / 2).rotateY(-Math.PI / 2)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 95, uv.getY(i) / 95)
  return part(p, geo, m)
}

// Cross sections, running toward the eye. Join normals across the UV seam.
type Section = [z: number, bottom: number, top: number, radius: number, flute?: number]
function carve(p: T.Group, m: T.Material, rings: Section[], sides = 40) {
  const z0 = rings[0][0], length = rings[rings.length - 1][0] - z0
  const shape = loft(p, m, rings.length, sides + 1, (i, j) => {
    const [z, low, high, r, flute = 0] = rings[i]
    const v = j / sides, a = -v * Math.PI * 2
    const scale = 1 - flute * Math.max(0, Math.cos(6 * a)) ** 1.3
    return [r * Math.cos(a) * scale, (high + low + (high - low) * Math.sin(a) * scale) / 2, z, (z - z0) / length, v]
  })
  shape.geometry.scale(unit, unit, unit)
  const n = shape.geometry.attributes.normal
  const first = new T.Vector3(), last = new T.Vector3()
  for (let i = 0; i < n.count; i += sides + 1) {
    first.fromBufferAttribute(n, i).add(last.fromBufferAttribute(n, i + sides)).normalize()
    n.setXYZ(i, first.x, first.y, first.z)
    n.setXYZ(i + sides, first.x, first.y, first.z)
  }
  return shape
}

// Exposed bevels catch a broken line of bare steel. Bake each rigid
// assembly once, preserving the UVs and the movable children outside it.
function finish(p: T.Group, m: Materials) {
  const blue = new T.Color(0x465161),
    silver = new T.Color(0x95989b),
    worn = new T.Color(0xe1dbca)
  const c = new T.Color()
  p.traverse(o => {
    if (!(o instanceof T.Mesh)) return
    // Only the steel shaders consume vertex colour. Other materials
    // also appear outside these groups when a dropped model is baked.
    if (o.material !== m.blued && o.material !== m.stainless) return
    const { position: pos, normal: n } = o.geometry.attributes
    const data = new Float32Array(pos.count * 3)
    const bright = o.material === m.stainless
    for (let i = 0; i < pos.count; i++) {
      const bevel = 1 - Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i)))
      const rub = Math.sin(851 * pos.getZ(i) + 345 * pos.getY(i) + 73 * pos.getX(i))
      const wear = Math.min(1, bevel * 3) * (0.19 + 0.14 * rub)
      c.copy(bright ? silver : blue).lerp(worn, wear)
      c.toArray(data, i * 3)
    }
    o.geometry.setAttribute('color', new T.BufferAttribute(data, 3))
  })
  bake(p, true)
  return p
}
function pin(p: T.Group, m: Materials, x: number, y: number, z: number, r: number) {
  const side = Math.sign(x)
  part(p, new T.CylinderGeometry(r, r, 1, 16).rotateZ(Math.PI / 2), m.bore, x, y, z)
  part(p, new T.CylinderGeometry(r * 0.83, r * 0.83, 1, 16).rotateZ(Math.PI / 2), m.stainless, x + side * 0.24, y, z)
  block(p, m.bore, x + side * 0.8, y, z, 0.2, r * 1.4, 0.5).rotation.x = z * 0.31
}
function marker(p: T.Group, x: number, y: number, z: number) {
  const o = new T.Object3D()
  o.position.set(x * unit, y * unit, z * unit)
  p.add(o)
  return o
}

export function shellModel(m: Materials) {
  const shell = new T.Group()
  part(
    shell,
    new T.LatheGeometry(
      [
        [9.8, -18.5],
        [10, -16],
        [10, 27],
        [9.8, 29.6],
        [9.2, 30.5],
        [8.2, 30.5],
        [7.4, 28.9],
        [0, 28.7],
      ].map((a) => new T.Vector2(...a)),
      24,
    ),
    m.hull,
  )
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    block(shell, m.hull, 3.8 * Math.sin(a), 29, 3.8 * Math.cos(a), 0.63, 0.77, 7.8).rotation.y = a
  }
  part(
    shell,
    new T.LatheGeometry(
      [
        [0, -33],
        [10.8, -33],
        [10.8, -31],
        [10.2, -30],
        [10.2, -17],
        [10, -16],
        [0, -16],
      ].map((a) => new T.Vector2(...a)),
      16,
    ),
    m.brass,
  )
  bake(shell, true)
  return shell
}

export type Shotgun = ReturnType<typeof shotgun>
export function shotgun(m: Materials, held = false) {
  const root = new T.Group(), g = new T.Group(), body = new T.Group()
  root.add(g)
  g.position.set(0, -0.02, -0.05)
  const axis = 58, line = 90
  // Domed receiver, recessed side panel, moving bright inset and lower tang.
  block(body, m.blued, 0, 40, -127, 36, 74, 215, 9)
  block(body, m.parkerized, 0, 8, -106, 30, 14, 155, 4)
  block(body, m.bore, 17.8, 51, -149, 1.5, 26, 73, 0.7)
  // Polished scroll and a hairline border on the dark side panel.
  for (const sign of [-1, 1]) {
    for (const y of [17, 62])
      edge(
        body,
        m.lead,
        [
          [sign * 18, y, -209],
          [sign * 18, y, -125],
          [sign * 18, y, -39],
        ],
        0.29,
      )
    for (const z of [-54, -203])
      for (const k of [-1, 1])
        edge(
          body,
          m.stainless,
          [
            [sign * 18, 34, z],
            [sign * 18, 39, z + k * 6],
            [sign * 18, 45, z],
            [sign * 18, 41, z - k * 3],
            [sign * 18, 39, z],
          ],
          0.33,
        )
  }
  const slide = new T.Group()
  g.add(slide)
  block(slide, m.lead, 18.4, 51, -149, 1, 21, 67, 0.45)
  block(body, m.bore, 0, 0, -160, 23, 3, 74, 1.3)
  block(body, m.stainless, 0, -1, -160, 17, 2, 65, 0.9)
  for (const s of [-1, 1]) {
    for (const z of [-44, -91, -215]) pin(body, m, 18 * s, 23, z, 3.4)
    edge(body, m.lead, [[17 * s, 67, -218], [17 * s, 67, -123], [17 * s, 67, -33]], 0.55)
  }
  tube(body, m.blued, axis, -233, -745, 13, 11.8, 48)
  tube(body, m.blued, axis, -233, -268, 14.5, 13.1)
  tube(body, m.bore, axis, -745, -745.5, 9.5)
  tube(body, m.blued, 31, -232, -685, 11.2)
  tube(body, m.parkerized, 31, -678, -702, 13, 12)
  for (const z of [-680, -685, -690, -695, -700]) tube(body, m.blued, 31, z, z - 1.6, 13.2)
  block(body, m.blued, 0, 44, -655, 26, 53, 14, 6)
  pin(body, m, -13, 44, -655, 3)
  // Leave the aperture clear all the way to the orange bead.
  profile(body, m.blued, [[-740, 69], [-736, 87], [-730, 88], [-704, 69]], 5)
  part(body, new T.SphereGeometry(2.45, 18, 12), m.orange, 0, line, -731)
  part(body, new T.TorusGeometry(7, 1.4, 12, 36), m.blued, 0, line, -70)
  block(body, m.blued, 0, 79, -70, 23, 7, 29, 2)
  for (let j = 0; j < 6; j++) block(body, m.parkerized, 0, 78, -49 + j * 3, 15, 2.4, 1.5, 0.5)
  for (const s of [-1, 1]) {
    edge(body, m.lead, [[s * 9, 77, -202], [s * 9, 77, -108], [s * 9, 77, -32]], 0.5)
  }
  for (const s of [-1, 1]) {
    block(body, m.blued, s * 10, 87, -70, 3, 17, 14, 1.4)
    pin(body, m, s * 11.5, 87, -70, 2.7)
  }
  edge(body, m.blued, [[0, 4, -111], [0, -14, -100], [0, -20, -68], [0, -17, -39], [0, 5, -26]], 3.4)
  profile(body, m.blued, [[-72, 11], [-65, 10], [-63, 1], [-64, -5], [-71, -11], [-68, -4]], 5)

  const wood = new T.Group()
  carve(wood, m.walnut, [
    [-26, 8, 72, 16], [-19, 4, 74, 18], [-11, -10, 71, 18], [0, -35, 64, 18],
    [10, -47, 56, 19], [20, -49, 49, 20], [31, -44, 41, 20], [44, -29, 33, 19],
    [57, -17, 29, 18], [73, -13, 28, 17], [89, -15, 29, 18], [109, -22, 37, 20],
    [124, -29, 42, 21], [146, -37, 42, 22], [282, -89, 32, 23], [330, -105, 29, 23],
  ])
  carve(wood, m.rubber, [[329, -105, 29, 23], [333, -106, 29, 23], [350, -106, 29, 23],
    [354, -102, 25, 21], [355, -39, -39, 0]])
  carve(wood, m.lead, [[331, -106, 30, 23.4], [332, -106, 30, 23.4]])
  for (const [group, y, z] of [[wood, -83, 251], [body, 9, -692]] as const) {
    block(group, m.blued, 0, y + 7, z, 7, 14, 7, 2)
    edge(group, m.blued, [[-2, y, z], [-13, y, z], [-14, y - 9, z], [0, y - 11, z],
      [14, y - 9, z], [13, y, z], [2, y, z]], 1.65)
  }
  // Cheat only the part behind the hand toward the shoulder in the
  // first-person layer. The world prop retains its full stock silhouette.
  if (held) {
    wood.traverse(o => {
      if (!(o instanceof T.Mesh)) return
      const geo = o.geometry as T.BufferGeometry
      const pos = geo.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const back = Math.max(0, pos.getZ(i) + o.position.z - 0.025)
        pos.setXY(i, pos.getX(i) + back * 0.12, pos.getY(i) - back * 0.9)
      }
      geo.computeVertexNormals()
    })
  }
  const pump = new T.Group()
  carve(pump, m.walnut, [[-492, 34, 34, 0], [-491, 17, 51, 17], [-487, 12, 56, 22],
    [-480, 11, 56, 23], [-469, 12, 56, 22], [-324, 12, 56, 22], [-313, 11, 56, 23],
    [-303, 12, 56, 22], [-299, 17, 51, 17], [-298, 34, 34, 0]])
  for (const z of [-483, -478, -314, -309]) tube(pump, m.parkerized, 34, z, z + 1.8, 23)
  for (const s of [-1, 1]) block(pump, m.blued, s * 12, 28, -274, 2.5, 8, 139, 1)
  const saddle: T.Group[] = []
  block(body, m.parkerized, -20.5, 40, -127, 6, 43, 133, 2)
  for (let i = 0; i < 6; i++) {
    const shell = shellModel(m)
    shell.position.set(-0.033, 0.04, -0.075 - i * 0.021)
    g.add(shell)
    saddle.push(shell)
    part(body, new T.CylinderGeometry(11, 11, 27, 20, 1, true), m.parkerized, -33, 42, -75 - i * 21)
  }
  g.add(finish(body, m), finish(wood, m), finish(pump, m))
  const trigger = marker(g, 0, 0, -68)
  trigger.rotation.x = 0.25
  const bead = marker(g, 0, line, -731), ring = marker(g, 0, line, -70)
  return { root, pump, slide, saddle, trigger, muzzle: marker(g, 0, axis, -760), port: marker(g, 20, 50, -150),
    support: marker(pump, 0, 34, -395), bead, ring, sight: line * unit + g.position.y, length: 0.84 }
}

export type Revolver = ReturnType<typeof revolver>
export function revolver(m: Materials) {
  const root = new T.Group(), g = new T.Group(), body = new T.Group()
  root.add(g)
  g.position.z = 0.01
  const axis = 47, line = 76
  // Continuous shoulder under the hammer and a scalloped frame around
  // the cylinder window. Keep the strap below the sight picture.
  profile(body, m.stainless, [[-99, 42], [-99, 58], [-87, 64], [-18, 64], [-6, 62],
    [5, 54], [9, 45], [13, 27], [20, 19], [-17, 9], [-28, 13], [-28, 56], [-76, 56], [-76, 42]], 30, 1.5)
  profile(body, m.stainless, [[-99, 45], [-98, 24], [-82, 12], [-71, 9], [-62, 8],
    [-53, 7], [-29, 7], [-20, 8], [-15, 12], [-17, 22], [-26, 23], [-28, 13],
    [-76, 13], [-76, 45]], 27, 1)
  for (const side of [-1, 1]) {
    pin(body, m, 15 * side, 30, -8, 3.4)
    pin(body, m, 15 * side, 45, -18, 2.1)
    pin(body, m, 13.6 * side, 25, -85, 2.6)
  }
  block(body, m.blued, -16, 37, -12, 4, 10, 19, 1.9)
  for (let j = 0; j < 7; j++) block(body, m.lead, -18, 37, -17 + j * 1.75, 1.3, 8, 0.85)
  tube(body, m.stainless, axis, -95, -199, 11.7, 10.8, 48)
  tube(body, m.stainless, axis, -198, -201, 11, 10)
  tube(body, m.bore, axis, -201, -201.3, 6.4)
  profile(body, m.stainless, [[-199, 44], [-199, 33], [-190, 25], [-105, 25], [-98, 30], [-98, 44]], 18, 2)
  block(body, m.bore, -9, 31, -133, 1, 8, 69, 0.45)
  tube(body, m.stainless, 31, -99, -162, 3.2).position.x = -0.009
  block(body, m.stainless, 0, 60, -143, 13, 5, 110, 1.4)
  for (let i = 0; i < 5; i++) block(body, m.bore, 0, 59, -109 - i * 15, 13.2, 2.4, 10, 1)
  profile(body, m.blued, [[-198, 62], [-196, 75], [-189, 75], [-173, 62]], 4)
  profile(body, m.orange, [[-193, 72], [-190, 76], [-186, 75], [-179, 69], [-182, 68]], 4.3, 0.25)
  block(body, m.blued, 0, 66, -37, 12, 5, 59, 1.5)
  block(body, m.blued, 0, 69, -11, 23, 5, 8, 1)
  for (const s of [-1, 1]) {
    block(body, m.blued, 7 * s, 73, -10, 8, 9, 5, 0.7)
    block(body, m.lead, 4 * s, 74, -7.4, 1, 5, 0.4)
    pin(body, m, 11.5 * s, 69, -11, 2.3)
  }
  for (let j = 0; j < 8; j++) block(body, m.blued, 0, 68.6, -26 - j * 2, 10, 0.6, 1)
  edge(body, m.stainless, [[0, 12, -69], [0, -4, -61], [0, -11, -46], [0, -9, -27], [0, 3, -20]], 3)
  profile(body, m.blued, [[-38, 15], [-30, 15], [-30, 6], [-32, 0], [-39, -5], [-35, 2]], 6)
  // Rounded heel, contrasting inset and engraved arcs at the rear of
  // the silhouette. All of the relief belongs to the same rigid batch.
  carve(
    body,
    m.stainless,
    [
      [-28, 17, 53, 14],
      [-21, 16, 57, 16],
      [-11, 16, 57, 16.6],
      [-4, 16, 55, 15.9],
      [3, 17, 52, 14.7],
      [9, 18, 45, 13],
      [14, 18, 35, 11],
      [18, 19, 25, 8],
      [19, 21, 21, 0],
    ],
    32,
  )
  for (const side of [-1, 1]) {
    edge(
      body,
      m.blued,
      [
        [side * 8, 53, 5],
        [side * 8, 45, 9],
        [side * 8, 31, 14],
        [side * 8, 21, 19],
      ],
      0.7,
    )
    edge(
      body,
      m.lead,
      [
        [side * 9, 51, 6],
        [side * 9, 44, 9],
        [side * 9, 32, 13],
        [side * 9, 23, 18],
      ],
      0.38,
    )
    for (const r of [4.9, 5.6])
      part(body, new T.TorusGeometry(r, 0.34, 5, 28).rotateY(Math.PI / 2), m.blued, side * 15.3, 30, -8)
    for (const y of [26.7, 28.1])
      edge(
        body,
        m.lead,
        [
          [side * 8.9, y, -185],
          [side * 9, y, -146],
          [side * 9, y, -111],
        ],
        0.32,
      )
  }
  // Rounded backstrap with palm swell and shallow finger scallops.
  const grip = carve(body, m.walnut, [
    [-23, 0, 0, 0], [-22, -12, 17, 15], [-18, -15, 20, 17], [-7, -19, 22, 18],
    [0, -21, 23, 18], [9, -23, 17, 17], [17, -25, 19, 17], [25, -27, 15, 18],
    [34, -30, 10, 18], [43, -33, 11, 18.5], [52, -36, 6, 19], [61, -37, 3, 19],
    [72, -37, 1, 19], [79, -34, -2, 18], [82, -30, -6, 15], [83, -17, -17, 0],
  ])
  grip.rotation.x = Math.PI / 2
  grip.rotation.z = Math.PI
  for (const side of [-1, 1]) {
    part(body, new T.TorusGeometry(6, 0.58, 6, 32).rotateY(Math.PI / 2), m.stainless, side * 18, -38, 10)
  }
  for (const side of [-1, 1]) {
    pin(body, m, side * 18, -38, 10, 4.5)
    edge(body, m.lead, [[side * 12, 18, 17], [side * 12, 21, 15], [side * 12, 26, 12]], 0.65)
  }
  g.add(finish(body, m))

  const hammer = new T.Group()
  hammer.position.set(0, 0.043, 0.002)
  profile(hammer, m.blued, [[-7, -4], [5, -3], [8, 8], [20, 16], [20, 20], [8, 18], [1, 23], [-6, 21]], 9)
  for (let j = 0; j < 7; j++) block(hammer, m.stainless, 0, 18.5 + j * 0.3, 9 + j * 1.7, 9, 0.9, 0.85)
  for (let j = 0; j < 3; j++) block(hammer, m.lead, 0, 17 + j * 1.1, 20.7, 8.5, 0.45, 0.4)
  g.add(finish(hammer, m))
  const crane = new T.Group(), cylinder = new T.Group()
  crane.position.y = 0.027
  g.add(crane)
  cylinder.position.set(0.012, 0.0072, -0.052)
  crane.add(cylinder)
  const drum = new T.Group()
  carve(drum, m.stainless, [[-22, -19, 19, 19], [-21.5, -20, 20, 20, 0.09],
    [-20, -20.5, 20.5, 20.5, 0.13], [3, -20.5, 20.5, 20.5, 0.13],
    [6, -20.5, 20.5, 20.5, 0.1], [9, -20.5, 20.5, 20.5, 0.04],
    [11, -20.5, 20.5, 20.5], [20, -20.5, 20.5, 20.5], [22, -19, 19, 19]], 96)
  tube(drum, m.stainless, 0, -22, -21, 19.1, 19, 48)
  tube(drum, m.stainless, 0, 21, 22, 19, 19.1, 48)
  tube(drum, m.stainless, 0, 21, 22.4, 6)
  tube(drum, m.blued, 0, 22, 23, 3.3)
  const bridge = block(g, m.lead, 0, 0, 0, 10, 12, 1000, 2)
  const hinge = new T.Vector3(-0.011, 0.022, -0.088)
  const center = new T.Vector3(), span = new T.Vector3(), forward = new T.Vector3(0, 0, 1)
  function swing(amount: number) {
    crane.rotation.z = amount * 1.3
    crane.position.x = -0.012 - 0.04 * amount
    center.copy(cylinder.position).applyQuaternion(crane.quaternion).add(crane.position)
    span.subVectors(center, hinge)
    span.z -= 0.017
    bridge.position.copy(hinge).addScaledVector(span, 0.5)
    bridge.scale.z = span.length()
    bridge.quaternion.setFromUnitVectors(forward, span.normalize())
    return center.add(g.position)
  }
  swing(0)
  const chambers = Array.from({ length: 6 }, (_, i) => {
    const a = i * Math.PI / 3
    const x = Math.sin(a) * 12.8, y = Math.cos(a) * 12.8
    const slot = block(drum, m.bore, 0, 0, 15, 3, 1, 5, 0.45)
    slot.position.set(Math.sin(a) * 0.0203, Math.cos(a) * 0.0203, 0.015)
    slot.rotation.z = -a
    for (const s of [-1, 1]) tube(drum, m.bore, y, 21.9 * s, 22.35 * s, 5.8).position.x = x * unit
    const round = new T.Group()
    round.position.set(x * unit, y * unit, 0)
    cylinder.add(round)
    tube(round, m.brass, 0, 23.2, 21.8, 6.25, 6.1, 20)
    tube(round, m.lead, 0, 23.2, 23.4, 2.2, 2.2, 14)
    const nose = tube(round, m.copper, 0, -21.4, -22.6, 5.2, 3.5, 16)
    return { round, nose }
  })
  cylinder.add(finish(drum, m))
  const trigger = marker(g, 0, 5, -34)
  trigger.rotation.x = 0.2
  return { root, swing, crane, cylinder, chambers, hammer, muzzle: marker(g, 0, axis, -205), trigger,
    bead: marker(g, 0, line, -190), ring: marker(g, 0, line, -10), sight: line * unit, length: 0.3 }
}
