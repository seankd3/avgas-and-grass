import * as T from 'three'
import { smooth } from '../land'
import { box, group, rod } from '../shapes'
import { cut, dye, finish, piping, sew, span, type Ring } from '../player/clothing'

// Navigation's hinged chart sits on the career clipboard. Both use this
// resting transform so the chart can lift away without cutting the load sheet.
export function lapPose(board: T.Group, lift: number) {
  board.position.set(0.154 - lift * 0.03, 0.254 + lift * 0.29, -0.212 - lift * 0.13)
  board.rotation.set(-1.49 + lift * 0.92, -0.08 - lift * 0.18, 0.025 - lift * 0.02)
}

function boot(leather: T.Material) {
  const shoe = new T.Group()
  // Origin on the heel brake. A rolled toe, doubled rand and a padded tongue.
  const profile = [
    [-0.054, 0.012, 0.065], [-0.046, 0.044, 0.121], [-0.016, 0.056, 0.154],
    [0.028, 0.057, 0.16], [0.064, 0.055, 0.15], [0.094, 0.054, 0.119],
    [0.124, 0.058, 0.095], [0.151, 0.063, 0.09], [0.172, 0.064, 0.093],
    [0.206, 0.06, 0.09], [0.233, 0.045, 0.08], [0.246, 0.02, 0.065], [0.25, 0.001, 0.044],
  ]
  cut(shoe, leather, 0x302720, profile.map(([z, w]) => [z, w + 0.003, 0.019, 0, 0.019]))
  cut(shoe, leather, 0x75452c, profile.map(([z, w, h]) => [z, w, h / 2, 0, h / 2 + 0.014]), 0.025)
  cut(shoe, leather, 0x423229, profile.slice(7).map(([z, w, h]) => [z, w + 0.002, h / 2 + 0.002, 0, h / 2 + 0.015]))
  for (const side of [-1, 1])
    piping(shoe, leather, 0xc79a58, profile.map(([z, w]) => [side * w, 0.031, -z]), 0.002)
  for (let i = 0; i < 5; i++) {
    const y = 0.152 - i * 0.012, z = -0.061 - i * 0.017
    for (const s of [-1, 1]) {
      dye(rod(shoe, leather, [s * 0.031, y - 0.018, z], [s * 0.031, y, z], 0.005, 0.005, 8), 0x987749)
      piping(shoe, leather, 0xd5a25e, [[s * 0.031, y, z], [0, y + 0.009, z - 0.007],
        [-s * 0.031, y - 0.012, z - 0.017]], 0.0024)
    }
  }
  return sew(shoe)
}

function jeans(fabric: T.Material, side: number, thigh: boolean) {
  const leg = new T.Group()
  const length = thigh ? 0.436 : 0.32
  const rings: Ring[] = []
  for (let i = 0; i <= 32; i++) {
    const t = i / 32
    const fabricRadius = thigh ? 0.1 - 0.023 * t : 0.077 - 0.013 * t
    const taper = i === 0 || i === 32 ? 0.005 : i === 1 || i === 31 ? 0.7 : 1
    const r = fabricRadius * taper
    // Denim pulls flat over the bent knee and, on the right thigh, under the board.
    const taut = thigh ? Math.max(smooth(0.62, 0.93, t), side > 0 ? 0.55 * smooth(0.28, 0.5, t) : 0)
      : 1 - smooth(0.07, 0.33, t)
    rings.push([(length + 0.116) * t - 0.058, r * 0.93, r, 0, 0, 1, taut])
  }
  const denim = cut(leg, fabric, 0x4b5d6f, rings, 0.056, 28)
  // Lay the two rows of topstitching directly on the folded twill.
  const p = denim.geometry.attributes.position
  const points = rings.slice(1, -1).map((_, i) => {
    const j = (i + 1) * 29 + (side > 0 ? 4 : 10)
    return [p.getX(j), p.getY(j), p.getZ(j)] as [number, number, number]
  })
  piping(leg, fabric, 0x29394d, points, 0.0026)
  for (const offset of [-0.002, 0.002])
    piping(leg, fabric, 0xb89560, points.map(([x, y, z]) =>
      [x + side * (0.001 + offset), y + 0.0015 - offset, z]), 0.0007)
  return sew(leg)
}

export function pilot(body: T.Group, fabric = finish(true), leather = finish(false)) {
  const lap = group(body)
  cut(lap, fabric, 0x384651, [[-0.17, 0.16, 0.04], [-0.11, 0.215, 0.105], [0, 0.204, 0.081],
    [0.056, 0.159, 0.051]], 0.038)
  // The shoulders are visible when checking the side windows. Bring
  // the coat up behind the sleeves, leaving the neck below the eye.
  const coat = group(lap, 0, 0, 0.143)
  coat.rotation.x = Math.PI / 2
  cut(coat, fabric, 0x847653, [
    [0.063, 0.172, 0.098], [0.101, 0.186, 0.118], [0.133, 0.187, 0.111],
    [0.161, 0.194, 0.12], [0.202, 0.187, 0.118], [0.278, 0.194, 0.121],
    [0.323, 0.205, 0.113], [0.37, 0.207, 0.102], [0.406, 0.219, 0.101],
    [0.435, 0.196, 0.092], [0.457, 0.122, 0.079], [0.46, 0.001, 0.001],
  ], 0.044, 36)
  for (const side of [-1, 1]) {
    piping(coat, fabric, 0x514736, [[side * 0.18, 0.056, -0.34], [side * 0.178, 0.059, -0.394],
      [side * 0.156, 0.065, -0.427], [side * 0.124, 0.045, -0.45]], 0.003)
    cut(coat, fabric, 0x695939, [[0.43, 0.064, 0.055, side * 0.056, -0.011],
      [0.455, 0.071, 0.079, side * 0.056], [0.475, 0.066, 0.06, side * 0.056],
      [0.482, 0.012, 0.011, side * 0.056]], 0.035)
  }
  piping(coat, fabric, 0x4a4035, [[0, -0.114, -0.093], [0, -0.121, -0.174],
    [0, -0.12, -0.29], [0, -0.106, -0.371], [0, -0.089, -0.441]], 0.009)
  const belt = group(body)
  dye(box(belt, leather, 0, 0.217, 0.038, 0.41, 0.022, 0.053), 0x302a23)
  dye(box(belt, leather, 0, 0.231, 0.038, 0.075, 0.014, 0.058), 0xbbb3a3)
  dye(box(belt, leather, 0, 0.24, 0.038, 0.048, 0.006, 0.041), 0x282420)
  sew(belt)
  sew(lap)
  lap.position.set(0, 0.114, 0)
  const legs = ([-1, 1] as const).map(side => {
    const thigh = jeans(fabric, side, true), shin = jeans(fabric, side, false), shoe = boot(leather)
    body.add(thigh, shin, shoe)
    const hip = new T.Vector3(), knee = new T.Vector3(), ankle = new T.Vector3(), dir = new T.Vector3()
    function pose() {
      ankle.set(0, 0.112, -0.021).applyQuaternion(shoe.quaternion).add(shoe.position)
      span(thigh, hip, knee, 0.436, dir)
      span(shin, knee, ankle, 0.32, dir)
    }
    function sit(travel = 0) {
      hip.set(side * 0.114, 0.119, 0.061)
      knee.set(side * 0.201, 0.112 + travel * 0.14, -0.343 + travel * 0.38)
    }
    sit()
    shoe.position.set(side * 0.125, -0.238, -0.455)
    shoe.rotation.set(0.52, 0, 0)
    pose()
    return { side, hip, knee, shoe, pose, sit }
  })
  return { lap, belt, legs }
}
