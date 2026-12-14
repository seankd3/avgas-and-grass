import * as T from 'three'
import { loft, type Point } from '../airframe/skin'
import { mesh, rod } from '../shapes'
import { cut, dye, piping, sew, span, type Ring } from './clothing'

const hide = 0xb47a46, edge = 0xd6a86f, binding = 0x673b21, canvas = 0x847653
// Padded fingers swept through the knuckles, with shallow compression
// creases at the joints. The index can straighten to touch a small switch.
function finger(parent: T.Group, m: T.Material, path: Point[], radius: number) {
  const line = new T.CatmullRomCurve3(path.map(p => new T.Vector3(...p)))
  const profile = [0.72, 1.06, 1, 0.94, 1.02, 0.94, 0.88, 0.96, 0.9, 0.85, 0.69, 0.38, 0.001]
  const part = loft(parent, m, profile.length, 13, (i, j) => {
    const t = i / (profile.length - 1)
    const p = line.getPointAt(t), d = line.getTangentAt(t)
    const across = new T.Vector3(-d.z, 0, d.x).normalize()
    const up = across.clone().cross(d)
    const a = Math.PI * j / 6
    const r = radius * profile[i]
    p.addScaledVector(across, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r * 0.91)
    return [p.x, p.y, p.z, j / 16, t]
  })
  return dye(part, hide, k => (k % 13 === 3 ? 1.24 : k % 13 === 4 || k % 13 === 9 ? 0.64 : 1) *
    (0.58 + profile[Math.floor(k / 13)] * 0.42))
}

function glove(m: T.Material) {
  const palm = new T.Group()
  cut(palm, m, hide, [
    [-0.096, 0.028, 0.034, 0.034, -0.009], [-0.072, 0.032, 0.041, 0.035, -0.008],
    [-0.054, 0.029, 0.044, 0.032, -0.005], [-0.04, 0.027, 0.048, 0.031],
    [-0.018, 0.021, 0.052, 0.036], [0.002, 0.019, 0.051, 0.038],
    [0.015, 0.017, 0.046, 0.036], [0.021, 0.009, 0.035, 0.032], [0.023, 0.001, 0.025, 0.031],
  ], 0.031)
  // Welted thumb gusset and the three raised stays on the back.
  finger(palm, m, [[0.036, 0.018, 0.065], [0.016, 0.033, 0.043], [-0.013, 0.04, 0.029],
    [-0.03, 0.046, 0.013], [-0.034, 0.049, -0.012]], 0.016)
  piping(palm, m, edge, [[0.047, 0.024, 0.067], [0.038, 0.038, 0.042], [0.012, 0.048, 0.034],
    [-0.011, 0.054, 0.027], [-0.03, 0.059, 0.012]])
  for (const k of [-1, 0, 1])
    piping(palm, m, edge, [[0.057, k * 0.011, 0.043], [0.056, k * 0.014, 0.024],
      [0.057 - Math.abs(k) * 0.002, k * 0.019, 0.004], [0.051, k * 0.021, -0.014]], 0.0013)

  // Gathered gauntlet with bound edges, a leather cinch and brass stud.
  cut(palm, m, binding, [
    [-0.148, 0.001, 0.001, 0.036, -0.01], [-0.141, 0.034, 0.034, 0.036, -0.01],
    [-0.124, 0.05, 0.052, 0.036, -0.01], [-0.12, 0.051, 0.054, 0.036, -0.01],
    [-0.086, 0.04, 0.045, 0.036, -0.009], [-0.064, 0.033, 0.042, 0.035, -0.007],
    [-0.058, 0.03, 0.036, 0.035, -0.006]], 0.026)
  for (const z of [0.069, 0.084, 0.119]) {
    const r = z > 0.09 ? 0.052 : z > 0.08 ? 0.041 : 0.037
    cut(palm, m, z > 0.09 ? hide : edge, [[-z - 0.002, r, r + 0.004, 0.036, -0.009],
      [-z, r + 0.001, r + 0.005, 0.036, -0.009], [-z + 0.002, r, r + 0.004, 0.036, -0.009]])
  }
  dye(rod(palm, m, [0.048, 0.031, 0.076], [0.049, 0.036, 0.076], 0.006, 0.005, 12), 0xb99451)
  let index!: T.Mesh
  for (let i = 0; i < 4; i++) {
    const y = 0.034 - 0.023 * i, z = i === 3 ? 0.01 : 0
    const part = finger(palm, m, [[0.038, y, 0.004 + z], [0.032, y, -0.021 + z],
      [0.01, y, -0.034 + z], [-0.016, y, -0.031 + z], [-0.031, y, -0.014 + z],
      [-0.031, y, 0.009 - i * 0.003]], i === 3 ? 0.0115 : 0.013)
    if (i === 0) index = part
  }
  index.removeFromParent()
  sew(palm)
  const straight = finger(new T.Group(), m, [[0.038, 0.034, 0.004], [0.036, 0.036, -0.028],
    [0.03, 0.038, -0.066], [0.024, 0.035, -0.102]], 0.013)
  for (const attr of ['position', 'normal'] as const)
    index.geometry.morphAttributes[attr] = [straight.geometry.attributes[attr]]
  straight.geometry.dispose()
  index.updateMorphTargets()
  index.castShadow = false
  index.userData.pilot = true
  palm.add(index)
  return { palm, index }
}

function sleeve(m: T.Material, upper: boolean) {
  const cloth = new T.Group()
  const rings: Ring[] = []
  for (let i = 0; i <= 32; i++) {
    const t = i / 32
    const fold = 0.004 * Math.sin(37 * t) * (1 - t)
    const r = (upper ? 0.078 - 0.014 * t : 0.067 - 0.015 * t) + fold
    const taper = i === 0 || i === 32 ? 0.005 : i === 1 || i === 31 ? 0.69 : 1
    rings.push([(upper ? 0.38 : 0.344) * t - 0.045, r * taper, r * taper * 0.97])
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

// The grip is the origin. Mirror the cut of the glove, never the elbow solve.
export function arm(leather: T.Material, fabric: T.Material, side: 1 | -1, full = false) {
  const root = new T.Group()
  const { palm, index } = glove(leather)
  palm.scale.x = side
  root.add(palm)
  const assembly = new T.Group()
  const forearm = sleeve(fabric, false), upper = full ? sleeve(fabric, true) : null
  assembly.add(root, forearm)
  if (upper) assembly.add(upper)
  const wrist = new T.Vector3(), direction = new T.Vector3()
  function dress(elbow: T.Vector3, shoulder?: T.Vector3, point = 0) {
    forearm.visible = root.visible
    if (upper) upper.visible = root.visible && !!shoulder
    if (!root.visible) return
    index.morphTargetInfluences![0] = point
    wrist.set(0.036 * side, -0.009, 0.118).applyQuaternion(root.quaternion).add(root.position)
    span(forearm, elbow, wrist, 0.29, direction)
    if (upper && shoulder) span(upper, shoulder, elbow, 0.29, direction)
  }
  return { assembly, root, dress }
}
