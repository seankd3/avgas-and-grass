import * as T from 'three'
import { strips, localPoint, type Strip } from '../land'
import { group, rod, bake, label } from '../shapes'
import type { Obstacle } from '../world'

const paint = 0xe3dabc,
  oxide = 0xa14125,
  timber = 0x72503b,
  iron = 0x394549

export function destinations(scene: T.Scene, obstacles: Obstacle[]) {
  const sites = strips.slice(2).map((s) => site(scene, s, obstacles))
  return (camera: T.Vector3) => {
    for (const g of sites) g.visible = g.position.distanceToSquared(camera) < 2600 ** 2
  }
}

function site(scene: T.Scene, s: Strip, obstacles: Obstacle[]) {
  const g = group(scene, s.x, s.y, s.z)
  g.rotation.y = -s.heading
  // A cabin consists of dozens of painted boards. Store only transforms
  // during construction and submit a single instanced box draw per site.
  const boards: T.Group[] = [],
    colors: number[] = []
  function box(
    parent: T.Group,
    color: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
  ) {
    const o = group(parent, x, y, z)
    o.scale.set(width, height, depth)
    boards.push(o)
    colors.push(color)
    return o
  }
  const marker = s.surface === 'ice' ? 0xe96016 : paint
  const edge = s.width / 2 + 2
  function solid(x: number, z: number, w: number, h: number, d: number) {
    const a = Math.abs(s.cos),
      b = Math.abs(s.sin)
    obstacles.push({ ...localPoint(s, x, z), y: s.y, w: w * a + d * b, h, d: d * a + w * b })
  }
  for (const side of [-1, 1]) {
    const count = Math.ceil(s.length / 48)
    for (let i = 0; i <= count; i++) {
      const z = s.length * (i / count - 0.5)
      box(g, marker, side * edge, 0.39, z, 0.16, 0.78, 0.16)
      box(g, oxide, side * edge, 0.73, z, 0.18, 0.24, 0.18)
    }
    if (s.type === 'village' || s.type === 'mine')
      for (let k = -2; k <= 2; k++)
        box(g, paint, k * 3.55, 0.04, side * (s.length / 2 - 7), 1.4, 0.025, 6)
  }
  const pole = edge + 4
  rod(g, iron, [pole, 0, 47], [pole, 6.6, 47], 0.065)
  solid(pole, 47, 0.22, 6.6, 0.22)
  for (let i = 0; i < 5; i++)
    rod(
      g,
      i % 2 ? paint : 0xe85419,
      [pole + i * 0.53, 6.6 - i * 0.15, 47],
      [pole + (i + 1) * 0.53, 6.45 - i * 0.15, 47],
      0.45 - i * 0.055,
      0.395 - i * 0.055,
    )

  function cabin(x: number, z: number, wall: number, roof: number, width = 7, length = 10) {
    const home = group(g, x, 0, z)
    const w = width / 2,
      l = length / 2
    box(home, iron, 0, 0.25, 0, width, 0.55, length)
    box(home, wall, 0, 1.94, 0, width, 3.05, length)
    for (let i = 0; i < 12; i++)
      box(home, wall, 0, 3.47 + i * 0.12, 0, width * (1 - i / 12), 0.135, length)
    for (const side of [-1, 1]) {
      box(
        home,
        roof,
        (side * (w + 0.44)) / 2,
        4.09,
        0,
        Math.hypot(w + 0.44, 1.63),
        0.21,
        length + 1,
      ).rotation.z = -side * Math.atan2(1.63, w + 0.44)
      for (const k of [-1, 1]) {
        box(home, paint, w * side, 1.95, l * k, 0.14, 3.12, 0.14)
        box(home, paint, w * side, 2.08, l * 0.55 * k, 0.17, 1.48, 1.87)
        box(home, 0x284049, (w + 0.055) * side, 2.08, l * 0.55 * k, 0.12, 1.27, 1.66)
        box(home, paint, (w + 0.13) * side, 2.08, l * 0.55 * k, 0.055, 1.28, 0.06)
      }
      for (let i = 0; i < 11; i++)
        box(home, wall, (w + 0.02) * side, 0.61 + i * 0.256, 0, 0.065, 0.087, length)
    }
    box(home, timber, w + 0.05, 1.58, 0, 0.16, 2.36, 1.26)
    box(home, iron, w + 0.14, 2.05, 0, 0.06, 0.82, 0.77)
    for (let k = 0; k < 3; k++)
      box(home, timber, w + 0.36 + 0.29 * k, 0.37 - k * 0.14, 0, 0.83, 0.15, 1.74)
    rod(home, iron, [-1.4, 3.8, -l * 0.6], [-1.4, 6, -l * 0.6], 0.15)
    rod(home, iron, [-1.4, 6, -l * 0.6], [-1.4, 6.14, -l * 0.6], 0.28)
    solid(x, z, width, 4.7, length)
  }
  function drums(x: number, z: number, n: number) {
    for (let i = 0; i < n; i++) {
      const v = z + i * 0.84
      rod(g, i % 3 ? oxide : iron, [x, 0, v], [x, 0.96, v], 0.32)
      for (const y of [0.25, 0.68]) rod(g, paint, [x, y, v], [x, y + 0.04, v], 0.342)
    }
    solid(x, z + (n - 1) * 0.42, 0.65, 1, n * 0.84)
  }
  if (s.type === 'village') {
    for (let k = -3; k <= 3; k++)
      cabin(-38 + (k % 2) * 5, k * 34, k % 3 ? timber : oxide, k % 2 ? iron : 0x456359)
    cabin(-32, 17, oxide, iron, 6, 8)
    drums(-25, 13, 7)
    rod(g, paint, [-32, 1.65, 26], [-32, 1.65, 32], 1.27)
    solid(-32, 29, 2.54, 3, 6)
  } else if (s.type === 'mine') {
    cabin(-36, -21, iron, oxide, 10, 18)
    cabin(-35, 14, 0xc09651, iron)
    for (const k of [-1, 1]) {
      for (const j of [-1, 1])
        rod(g, oxide, [-38 + k * 4, 0, j * 3], [-38 + k * 1.4, 14, j * 1.4], 0.22)
      for (let i = 0; i < 7; i++)
        rod(g, iron, [-38 + k * 3, 2 * i, -2], [-38 - k * 3, 2 * i + 2, -2], 0.105)
    }
    box(g, oxide, -38, 13, 0, 5, 3.5, 5)
    solid(-38, 0, 8, 15, 6)
    drums(-27, 3, 5)
  } else if (s.type === 'lodge') {
    cabin(-34, 0, timber, 0x355647, 10, 19)
    for (const k of [-1, 1]) cabin(-37, k * 24, timber, oxide, 5, 7)
    for (let k = 0; k < 3; k++) {
      const z = 13 + k * 1.8
      rod(g, k % 2 ? oxide : 0xc7a954, [-29, 0.47, z], [-24, 0.47, z], 0.41, 0.23, 8)
      box(g, iron, -26.5, 0.79, z, 3.45, 0.078, 0.46)
    }
  } else if (s.type === 'homestead') {
    const shed = group(g, -35, 0, 17)
    shed.rotation.z = 0.24
    box(shed, timber, 0, 1.38, 0, 5, 3, 6)
    box(shed, iron, 0, 3, 0, 5.8, 0.18, 6.7).rotation.z = 0.15
    solid(-35, 17, 6, 4, 7)
    cabin(-32, -4, 0x74614e, 0x794334)
    for (let k = 0; k < 13; k++) {
      box(g, timber, -25, 0.7, -16 - k * 2, 0.14, 1.4, 0.14).rotation.x = 0.17 * Math.sin(k)
      if (k !== 5) box(g, timber, -25, 0.87, -17 - k * 2, 0.1, 0.15, 2.2)
    }
  } else if (s.type === 'glacier') {
    for (let i = 0; i < 3; i++)
      for (const side of [-1, 1])
        box(g, 0xf57822, -39 + side * 0.8, 1.08, i * 6, 2.8, 0.14, 4.4).rotation.z = -side * 0.94
    drums(-34, -6, 4)
  } else if (s.type === 'beach' || s.type === 'sandbar') {
    const skiff = group(g, -31, 0.4, 5)
    skiff.rotation.z = 0.31
    box(skiff, timber, 0, 0, 0, 2, 0.26, 7)
    for (const side of [-1, 1])
      box(skiff, oxide, side * 1.07, 0.42, 0, 0.12, 1, 7).rotation.z = -side * 0.27
    for (const k of [-2, 0, 2]) box(skiff, paint, 0, 0.53, k, 2.2, 0.1, 0.41)
    solid(-31, 5, 2.4, 1.4, 7)
    if (s.type === 'beach') cabin(-37, -22, oxide, iron, 5, 6)
  } else {
    cabin(-33, -7, oxide, iron, 4, 6)
    drums(-29, 1, 3)
  }
  const signed = ['mine', 'village', 'lodge'].includes(s.type)
  if (signed) {
    for (const side of [-1, 1]) box(g, timber, -24, 1.15, side * 2.5, 0.15, 2.3, 0.15)
    box(g, iron, -24, 1.93, 0, 0.24, 1.08, 6.2)
    solid(-24, 0, 0.3, 2.5, 6.2)
  }
  const siding = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshStandardMaterial({ roughness: 0.86 }),
    boards.length,
  )
  siding.geometry.addEventListener('dispose', () => siding.dispose())
  siding.castShadow = siding.receiveShadow = true
  g.updateWorldMatrix(true, true)
  const inverse = g.matrixWorld.clone().invert(),
    m = new T.Matrix4(),
    color = new T.Color()
  boards.forEach((board, i) => {
    siding.setMatrixAt(i, m.multiplyMatrices(inverse, board.matrixWorld))
    siding.setColorAt(i, color.setHex(colors[i]))
  })
  bake(g)
  g.add(siding)
  if (signed) label(g, s.name.toUpperCase(), '#f7eed3', -23.86, 1.93, 0, 5.8, 0.73, Math.PI / 2)
  return g
}
