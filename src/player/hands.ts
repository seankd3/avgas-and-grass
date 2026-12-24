import * as T from 'three'
import { smooth } from '../land'
import { mesh } from '../shapes'
import { cut, dye, sew, span, type Ring } from './clothing'
import { glove } from './glove'

const canvas = 0x847653

function sleeve(m: T.Material, upper: boolean) {
  const cloth = new T.Group()
  const rings: Ring[] = []
  const length = upper ? 0.38 : 0.344
  // Keep the original 33 stations; on the forearm cluster them around the cuff
  // bunching zone (z ≈ 0.12–0.23 m) so folds stay crisp without adding triangles.
  const warp = (u: number) => u - 0.095 * Math.sin(Math.PI * 2 * (u - 0.65)) * Math.exp(-(((u - 0.65) / 0.32) ** 2))
  const w0 = warp(0), w1 = warp(1)
  for (let i = 0; i <= 32; i++) {
    const u = i / 32
    const t = upper ? u : (warp(u) - w0) / (w1 - w0)
    const z = length * t - 0.045
    const bunch = upper ? 0 : smooth(0.12, 0.19, z) * (1 - smooth(0.214, 0.229, z))
    // Rounded rolls with tight creases between them.
    const ridge = 2 * Math.abs(Math.sin(z * Math.PI / 0.019 + 1.1 * Math.sin(z * 97))) - 1
    const fold = 0.004 * Math.sin(37 * t) * (1 - t) * (1 - bunch) + bunch * (0.003 + 0.0034 * ridge)
    const r = (upper ? 0.078 - 0.014 * t : 0.067 - 0.015 * t) + fold
    const taper = i === 0 || i === 32 ? 0.005 : i === 1 || i === 31 ? 0.69 : 1
    rings.push([z, r * taper, r * taper * 0.97, 0, 0, 1 + 0.75 * bunch])
  }
  cut(cloth, m, canvas, rings, 0.073, 28)
  if (!upper) {
    cut(cloth, m, 0x574a34, [[0.228, 0.049, 0.049], [0.234, 0.06, 0.06],
      [0.266, 0.059, 0.059], [0.272, 0.05, 0.05], [0.28, 0.044, 0.044]])
    for (const z of [0.239, 0.261])
      cut(cloth, m, 0xb4a07c, [[z, 0.0605, 0.0605], [z + 0.0015, 0.0605, 0.0605]])
    dye(mesh(cloth, new T.CylinderGeometry(0.007, 0.008, 0.004, 12), m, 0, 0.06, -0.25), 0x423422)
  }
  return sew(cloth)
}

// Shoulder to elbow and elbow to wrist as the sleeves are cut, m.
export const bone = 0.29
const straightest = 0.97 // of the arm's full length: an elbow never locks, and never snaps as it nears it
const along = new T.Vector3(),
  pole = new T.Vector3()
/** Places `elbow` so both bones keep their length, bending toward where it already is. A wrist out of
 * reach brings the shoulder after it, as leaning into the panel does. */
export function bend(shoulder: T.Vector3, elbow: T.Vector3, wrist: T.Vector3) {
  along.subVectors(wrist, shoulder)
  let reach = along.length()
  if (reach > 1e-6) along.divideScalar(reach)
  else along.set(0, 0, -1)
  const most = 2 * bone * straightest
  if (reach > most) {
    shoulder.addScaledVector(along, reach - most)
    reach = most
  }
  pole.subVectors(elbow, shoulder)
  pole.addScaledVector(along, -pole.dot(along))
  if (pole.lengthSq() < 1e-8) pole.set(0, -1, 0).addScaledVector(along, along.y)
  if (pole.lengthSq() < 1e-8) pole.set(1, 0, 0)
  elbow.copy(shoulder).addScaledVector(along, reach / 2)
    .addScaledVector(pole.normalize(), Math.sqrt(Math.max(0, bone * bone - reach * reach / 4)))
}

// The grip is the origin. Mirror the cut of the glove, never the elbow solve.
export function arm(leather: T.Material, fabric: T.Material, side: 1 | -1, full = false) {
  const root = new T.Group()
  const { palm, cuff, flex } = glove(leather)
  const mirror = new T.Group()
  mirror.scale.x = side
  mirror.add(palm)
  root.add(mirror)
  const assembly = new T.Group()
  const forearm = sleeve(fabric, false), upper = full ? sleeve(fabric, true) : null
  assembly.add(root, forearm)
  if (upper) assembly.add(upper)
  const wrist = new T.Vector3(), direction = new T.Vector3()
  function dress(elbow: T.Vector3, shoulder?: T.Vector3) {
    forearm.visible = root.visible
    if (upper) upper.visible = root.visible && !!shoulder
    if (!root.visible) return
    // The bent glove and the sleeve share the same wrist socket.
    forearm.scale.x = forearm.scale.y = 1 - (1 - cuff.scale.x) * 1.9
    wrist.set(0.035, -0.009, 0.118).multiply(cuff.scale).applyQuaternion(cuff.quaternion).add(cuff.position)
    wrist.x = (wrist.x + palm.position.x) * side
    wrist.applyQuaternion(root.quaternion).add(root.position)
    // Seat the sleeve inside the cuff even when the wrist bends across
    // the forearm, as it does while carrying a box or aiming.
    if (!full) wrist.lerp(elbow, -0.055)
    if (upper && shoulder) bend(shoulder, elbow, wrist)
    span(forearm, elbow, wrist, bone, direction)
    if (upper && shoulder) span(upper, shoulder, elbow, bone, direction)
  }
  return { assembly, root, dress, flex }
}
