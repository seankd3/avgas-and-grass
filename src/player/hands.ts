import * as T from 'three'
import { smooth } from '../land'
import { mesh } from '../shapes'
import { cut, dye, limb, sew, span, stitch, type Ring } from './clothing'
import { glove } from './glove'

const canvas = 0x938461, cuffs = 0x625439

// Rounded rolls with tight creases between them, where the cloth stacks above a cuff.
const rolls = (z: number) => 0.003 + 0.0034 * (2 * Math.abs(Math.sin(z * Math.PI / 0.019 + 1.1 * Math.sin(z * 97))) - 1)

// The forearm alone, for hands seen from behind the eyes.
function sleeve(m: T.Material) {
  const cloth = new T.Group()
  const rings: Ring[] = []
  for (let i = 0; i <= 42; i++) {
    const z = 0.344 * i / 42 - 0.045
    const bunch = smooth(0.12, 0.19, z) * (1 - smooth(0.214, 0.229, z))
    // Under the cuff the cloth is gathered in flat, clear of the band sewn round it.
    const sewn = smooth(0.218, 0.231, z)
    const r = (0.066 - 0.044 * (z + 0.045)) * (1 - 0.05 * sewn) + bunch * rolls(z)
    const taper = i === 0 || i === 42 ? 0.005 : i === 1 || i === 41 ? 0.69 : 1
    rings.push([z, r * taper, r * taper * 0.97, 0, 0, (1 + 0.75 * bunch) * (1 - sewn)])
  }
  cut(cloth, m, canvas, rings, 0.073, 36)
  const band: Ring[] = [[0.228, 0.049, 0.049], [0.232, 0.059, 0.059], [0.235, 0.0605, 0.0605],
    [0.265, 0.0595, 0.0595], [0.2685, 0.058, 0.058], [0.272, 0.05, 0.05], [0.28, 0.044, 0.044]]
  stitch(cut(cloth, m, cuffs, band, 0, 36), 14, i => [1000 * (band[Math.floor(i / 37)][0] - 0.25), i % 37 * 10.4])
  dye(mesh(cloth, new T.CylinderGeometry(0.007, 0.008, 0.004, 12), m, 0, 0.06, -0.25), 0x423422)
  return sew(cloth)
}

/** The whole sleeve, set into the coat inside the shoulder. */
function coatSleeve(m: T.MeshStandardMaterial, side: 1 | -1, shoulder: T.Vector3, elbow: T.Vector3, wrist: T.Vector3) {
  const stub = new T.Vector3(side * 0.1, shoulder.y - 0.012, shoulder.z + 0.01)
  return limb(m, stub, [shoulder, elbow, wrist], {
    color: canvas, up: new T.Vector3(0, 1, 0), seam: side > 0 ? 2.6 : 0.5, pleat: 0.085,
    hem: [0.07, 0.0668, 0.0665, 0.065, 0.062, 0.03, 0.026, 0.0245, 0.021, 0.004, -0.006],
    shape(s, [top, bent, end]) {
      const short = end - s
      if (short < 0.0667) {
        const r = short > 0.0652 ? 0.0565 : short > 0.0255 ? 0.0585 : short > 0.024 ? 0.0565 : short > 0.02 ? 0.05 : 0.042
        return { r, cuff: 1000 * (0.0455 - short) }
      }
      const t = smooth(top - 0.02, end - 0.07, s), bunch = smooth(0.17, 0.1, short) * smooth(0.0668, 0.078, short)
      return {
        r: 0.069 - 0.017 * t - 0.006 * (1 - smooth(0, 0.07, s)) + 0.55 * bunch * rolls(s),
        gather: 0.8 + 1.1 * bunch + 0.5 * Math.exp(-(((s - bent) / 0.09) ** 2)),
      }
    },
  })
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

// The grip is the origin. Mirror the cut of the glove, never the elbow solve. `coat` is the cloth of
// a whole sleeve, fitted to the first pose it is dressed in.
export function arm(leather: T.Material, fabric: T.Material, side: 1 | -1, coat?: T.MeshStandardMaterial) {
  const root = new T.Group()
  const { palm, cuff, flex } = glove(leather)
  const mirror = new T.Group()
  mirror.scale.x = side
  mirror.add(palm)
  root.add(mirror)
  const assembly = new T.Group()
  const forearm = coat ? null : sleeve(fabric)
  let whole: ReturnType<typeof coatSleeve> | undefined
  assembly.add(root)
  if (forearm) assembly.add(forearm)
  const wrist = new T.Vector3(), direction = new T.Vector3()
  /** `body` is how the coat has moved since the first pose. */
  function dress(elbow: T.Vector3, shoulder?: T.Vector3, body?: T.Matrix4) {
    if (forearm) forearm.visible = root.visible
    if (whole) whole.part.visible = root.visible
    if (!root.visible) return
    wrist.set(0.035, -0.009, 0.118).multiply(cuff.scale).applyQuaternion(cuff.quaternion).add(cuff.position)
    wrist.x = (wrist.x + palm.position.x) * side
    wrist.applyQuaternion(root.quaternion).add(root.position)
    if (forearm) {
      // The bent glove and the sleeve share the same wrist socket. Seat the
      // sleeve inside the cuff even when the wrist bends across the forearm,
      // as it does while carrying a box or aiming.
      forearm.scale.x = forearm.scale.y = 1 - (1 - cuff.scale.x) * 1.9
      wrist.lerp(elbow, -0.055)
      span(forearm, elbow, wrist, bone, direction)
    }
    if (!coat || !shoulder || !body) return
    bend(shoulder, elbow, wrist)
    if (!whole) assembly.add((whole = coatSleeve(coat, side, shoulder, elbow, wrist)).part)
    whole.pose(body, shoulder, elbow, wrist)
  }
  return { assembly, root, dress, flex }
}
