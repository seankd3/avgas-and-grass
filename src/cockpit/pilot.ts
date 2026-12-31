import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { smooth } from '../land'
import { group, mesh, rod } from '../shapes'
import { loft, type Point } from '../airframe/skin'
import { bolt, cut, dye, finish, fold, joinNormals, limb, piping, sew, stitch, type Ring } from '../player/clothing'

// The chart lies on the right thigh, under the stick arm, and lifts up to be read. The day's
// work orders are strapped to the left one, where only the throttle hand passes.
export function lapPose(board: T.Group, lift: number, side = 1) {
  board.position.set(side * (0.154 - lift * 0.03), 0.254 + lift * 0.29, -0.212 - lift * 0.13)
  board.rotation.set(-1.49 + lift * 0.92, side * (-0.08 - lift * 0.18), side * (0.025 - lift * 0.02))
}

export function boot(leather: T.Material) {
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

const denim = 0x56697c, canvas = 0x938461, corduroy = 0x5c422d

/** `inside` is where the leg starts under the coat, and `front` the way its front faces there. */
export function trouserLeg(cloth: T.MeshStandardMaterial, side: number, inside: T.Vector3, front: T.Vector3, hip: T.Vector3, knee: T.Vector3, ankle: T.Vector3) {
  return limb(cloth, inside, [hip, knee, ankle], {
    color: denim, up: front, seam: side > 0 ? 0.12 : Math.PI - 0.12, pleat: 0.052,
    hem: [-0.004, -0.02, -0.03, -0.034, -0.033, -0.02],
    shape(s, [top, bent, end]) {
      const thigh = smooth(0, bent, s), shin = smooth(bent - 0.05, end, s), hem = s > end + 0.031 ? 0.004 : 0
      return {
        r: 0.096 - 0.021 * thigh - 0.009 * shin - 0.02 * (1 - smooth(0, 0.08, s)) - hem,
        // Drawn over the bent knee and under whatever is strapped to the thigh.
        taut: Math.max(0.5 * smooth(top, top + 0.1, s), smooth(bent - 0.16, bent - 0.03, s)) * (1 - smooth(bent + 0.05, bent + 0.17, s)),
        gather: 0.85 + 0.9 * Math.exp(-(((s - top) / 0.07) ** 2)) + 0.8 * smooth(end - 0.12, end, s),
      }
    },
    faded: (s, a, [top, bent]) => 0.8 * Math.max(0, Math.sin(a)) ** 1.5 * smooth(top - 0.02, top + 0.13, s) * (1 - smooth(bent + 0.07, bent + 0.22, s)),
  })
}

// The seat of the trousers: how far forward, half width, half depth and height. It sinks between the
// thighs to the fork, and the vinyl shows past it.
const seat: Ring[] = [[-0.17, 0.16, 0.04], [-0.11, 0.215, 0.105], [-0.04, 0.212, 0.095], [0, 0.198, 0.083, 0, -0.002], [0.03, 0.165, 0.07, 0, -0.01],
  [0.055, 0.125, 0.055, 0, -0.022], [0.075, 0.09, 0.04, 0, -0.036], [0.09, 0.05, 0.024, 0, -0.05], [0.096, 0.004, 0.004, 0, -0.058]]
function trouserSeat(parent: T.Group, m: T.MeshStandardMaterial) {
  const rings: Ring[] = [], sides = 36
  seat.slice(1).forEach((b, i) => {
    const a = seat[i], n = i < 2 ? 1 : Math.ceil((b[0] - a[0]) / 0.0125)
    for (let k = 0; k < n; k++) rings.push([0, 1, 2, 3, 4].map(c => (a[c] ?? 0) + ((b[c] ?? 0) - (a[c] ?? 0)) * k / n) as unknown as Ring)
  })
  rings.push(seat[seat.length - 1])
  const part = cut(parent, m, denim, rings, 0.075, sides), at = part.geometry.attributes.position, color = part.geometry.attributes.color
  // Worn pale over the top like the thighs, and dark down in the fork.
  for (let i = 0; i < at.count; i++) {
    const deep = 1.28 - 0.75 * smooth(0.035, 0.095, -at.getZ(i))
    color.setXYZ(i, color.getX(i) * deep, color.getY(i) * deep, color.getZ(i) * deep)
  }
  // The fly.
  stitch(part, 2.6, i => [1000 * at.getX(i), 1000 * at.getZ(i)])
}

// The coat's outline from the hips up over the shoulders to the neck: height, half width, half depth.
const coatRings: [number, number, number][] = [
  [0.04, 0.15, 0.1], [0.055, 0.17, 0.112], [0.08, 0.178, 0.119], [0.105, 0.183, 0.121], [0.13, 0.187, 0.122], [0.16, 0.19, 0.124],
  [0.19, 0.192, 0.126], [0.22, 0.194, 0.127], [0.25, 0.196, 0.127], [0.28, 0.197, 0.126], [0.31, 0.198, 0.124], [0.34, 0.198, 0.12],
  [0.37, 0.196, 0.116], [0.4, 0.191, 0.111], [0.425, 0.184, 0.106], [0.445, 0.174, 0.101], [0.462, 0.16, 0.096], [0.476, 0.143, 0.091],
  [0.488, 0.124, 0.086], [0.499, 0.105, 0.081], [0.509, 0.088, 0.077], [0.517, 0.076, 0.073], [0.524, 0.069, 0.07],
]
const neck = coatRings[coatRings.length - 1]
/** The same coat on a pilot who is standing, down over the hips. */
export const hanging: typeof coatRings = [[-0.17, 0.203, 0.142], [-0.165, 0.207, 0.146], [-0.1, 0.203, 0.141], [-0.03, 0.196, 0.133], [0.05, 0.19, 0.126], ...coatRings.slice(3)]

const p = new T.Vector3()
/** A point on the coat, `a` radians round from the left hip through the front. */
function at(y: number, w: number, d: number, a: number, rise = 0) {
  const cos = Math.cos(a), sin = Math.sin(a), chest = Math.max(0, sin) * smooth(0.2, 0.32, y) * (1 - smooth(0.34, 0.45, y))
  // Nobody is an ellipse. The back is broad and flat and the chest stands forward of the belly.
  const flat = (v: number, n: number) => Math.sign(v) * Math.abs(v) ** n
  return p.set(w * flat(cos, 0.88), y, 0.143 - (d + 0.008 * chest) * flat(sin, 0.9) - (sin > 0 ? rise * 0.001 : 0))
}

export function coat(parent: T.Group, m: T.MeshStandardMaterial, leather: T.Material, outline = coatRings) {
  // The fly stands proud over the zip, so the front has a column at each of its edges.
  const fly: [mm: number, rise: number][] = [[-27, 0], [-24.5, 0], [-24, 1.4], [-12, 1.7], [0, 1.8], [12, 2.2], [24, 2.6], [24.6, 0], [28, 0]]
  const around: { a: number; mm?: number; rise: number }[] = []
  for (let j = 0; j <= 56; j++) {
    const a = (j / 56 - 0.25) * 2 * Math.PI
    if (Math.abs(a - Math.PI / 2) > 0.24) around.push({ a, rise: 0 })
    else if (j === 28) for (const [mm, rise] of fly) around.push({ a, mm, rise })
  }
  const cols = around.length
  // Subdivide the outline so folds have somewhere to go.
  const rows: [number, number, number][] = []
  outline.slice(1).forEach((b, i) => {
    const a = outline[i], n = Math.ceil((b[0] - a[0]) / 0.0085)
    for (let k = 0; k < n; k++) rows.push([0, 1, 2].map(c => a[c] + (b[c] - a[c]) * k / n) as [number, number, number])
  })
  rows.push(neck)
  const shade: number[] = [], seam: [number, number][] = [], tile = m.userData.tile ?? 0.1
  const cloth = loft(parent, m, rows.length, cols, (i, j) => {
    const [y, w, d] = rows[i], { a, mm = 0, rise } = around[j]
    const angle = a + mm / 1000 / w, front = Math.exp(-(((a - Math.PI / 2) / 0.35) ** 2))
    // Sitting folds the coat across the belly. It hangs in long drags from the shoulders and lies smooth over them.
    const belly = Math.max(0, Math.sin(a)) * (1 - smooth(0.1, 0.24, y))
    const wave = (0.05 + 0.04 * belly) * (1 - 0.8 * smooth(0.36, 0.46, y)) * (1 - 0.6 * front) * fold(y * 0.9 + 0.06 * Math.sin(2 * a), a)
    const v = at(y, w * (1 + wave), d * (1 + wave), angle, rise)
    shade.push(Math.max(0.35, 0.9 + 4 * wave) * (mm === -24.5 || mm === 24.6 ? 0.5 : 1) * (0.72 + 0.28 * smooth(0.04, 0.12, y)) * (1 - 0.35 * smooth(0.508, 0.522, y)))
    seam.push([(a - Math.PI / 2) * w * 1000 + mm, y * 1000])
    return [v.x, v.y, v.z, (a + mm / 1000 / w) * Math.round(1.05 / tile) / (2 * Math.PI), y / tile]
  }, true)
  joinNormals(cloth.geometry, cols - 1)
  dye(cloth, canvas, i => shade[i])
  stitch(cloth, 18.5, i => seam[i])
  for (const y of [0.115, 0.205, 0.295, 0.385, 0.465]) {
    const { w, d } = widths(y), v = at(y, w, d, Math.PI / 2, 2.4)
    const snap = dye(mesh(parent, new T.SphereGeometry(0.0068, 16, 8), leather, v.x, v.y, v.z), 0x66543a)
    snap.scale.z = 0.34
  }
  // A yoke seam from sleeve to sleeve across the back.
  const yoke: Point[] = []
  for (let j = 0; j <= 14; j++) {
    const { w, d } = widths(0.405), v = at(0.405, w, d, -Math.PI / 2 + (j / 7 - 1) * 1.15)
    yoke.push([v.x, v.y, v.z + 0.0004])
  }
  piping(parent, m, 0x5d5238, yoke, 0.0016)
  collar(parent, m)
}
function widths(y: number) {
  const i = Math.max(1, coatRings.findIndex(r => r[0] >= y)), [y0, w0, d0] = coatRings[i - 1], [y1, w1, d1] = coatRings[i]
  const t = (y - y0) / (y1 - y0)
  return { w: w0 + (w1 - w0) * t, d: d0 + (d1 - d0) * t }
}

// Up the neck, over and down again: how far out from the neckline and how high, and how light falls in it.
const roll: [out: number, up: number, light: number][] = [
  [-0.012, -0.02, 0.2], [-0.007, 0, 0.35], [-0.003, 0.018, 0.6], [0, 0.031, 0.85], [0.004, 0.0385, 1.05], [0.01, 0.041, 1.1],
  [0.016, 0.038, 1.08], [0.021, 0.03, 1], [0.027, 0.016, 0.98], [0.034, 0.002, 1], [0.041, -0.009, 1.02], [0.043, -0.0125, 0.8],
  [0.04, -0.012, 0.45], [0.028, -0.001, 0.3],
]
function collar(parent: T.Group, m: T.MeshStandardMaterial) {
  const [height, w, d] = neck, cols = 45, gap = 0.2, shade: number[] = []
  const leaf = loft(parent, m, roll.length, cols, (i, j) => {
    const [out, up, light] = roll[i], u = j / (cols - 1), a = Math.PI / 2 + gap + u * 2 * (Math.PI - gap)
    const front = Math.max(0, Math.sin(a)), tip = Math.max(0, 1 - Math.min(u, 1 - u) / 0.12)
    // It dips toward the throat, falls open there and ends in a point.
    const fall = smooth(0.018, 0.043, out), wide = out * (1 + 0.25 * front) + 0.004 * front + 0.012 * tip * fall
    const y = height + up - 0.016 * front * front - 0.014 * tip * fall + 0.0014 * Math.sin(9 * a) * smooth(0, 0.02, out)
    // The wale of the corduroy runs up and over.
    shade.push(light * (0.9 + 0.16 * (j % 2)))
    return [(w + wide) * Math.cos(a), y, 0.143 - (d + wide) * Math.sin(a), u * 6, i * 0.12]
  })
  dye(leaf, corduroy, i => shade[i])
  // One row, 7 mm in from the edge of the fall.
  const at = leaf.geometry.attributes.position, a = new T.Vector3(), b = new T.Vector3(), edge = 11
  const between = (i: number, j: number) => 1000 * a.fromBufferAttribute(at, i).distanceTo(b.fromBufferAttribute(at, j))
  stitch(leaf, 0.12, i => {
    const j = i % cols
    let across = 0, along = 0
    for (let k = Math.floor(i / cols); k < edge; k++) across += between(k * cols + j, (k + 1) * cols + j)
    for (let k = 0; k < j; k++) along += between((edge - 1) * cols + k, (edge - 1) * cols + k + 1)
    return [across - 7, along]
  })
  // The wool jersey under it.
  const knit: [number, number, number][] = [[-0.03, 0.066, 0.5], [0.012, 0.062, 0.7], [0.034, 0.058, 0.95], [0.043, 0.054, 1.05], [0.047, 0.049, 1.05],
    [0.045, 0.044, 0.85], [0.036, 0.041, 0.45], [0.015, 0.038, 0.16], [-0.01, 0.034, 0.05], [-0.012, 0.001, 0.03]]
  const wool: number[] = []
  const jersey = loft(parent, m, knit.length, 73, (i, j) => {
    const [up, r, light] = knit[i], a = j / 72 * 2 * Math.PI, rib = j % 3 ? 0.0008 : -0.0012
    wool.push(light * (j % 3 ? 1.08 : 0.6))
    return [(r + rib) * Math.cos(a), height + up - 0.012 * Math.max(0, Math.sin(a)), 0.143 - (r * 1.04 + rib) * Math.sin(a), j / 72 * 4, i * 0.15]
  }, true)
  joinNormals(jersey.geometry, 72)
  dye(jersey, 0x5a2a22, i => wool[i])
}

// Webbing drawn round the hips, low at the sides, with a lift-latch buckle in front.
function lapBelt(parent: T.Group, m: T.MeshStandardMaterial) {
  const ends = 41, section = [[-24, 0], [-24, 1.6], [-21, 2.4], [21, 2.4], [24, 1.6], [24, 0]], rise = new T.Vector3(), out = new T.Vector3()
  const strap = loft(parent, m, ends, section.length, (i, j) => {
    const a = (i / (ends - 1) * 1.16 - 0.08) * Math.PI, [across, thick] = section[j], front = Math.max(0, Math.sin(a))
    const y = 0.05 + 0.045 * front, { w, d } = widths(y)
    at(y, w + 0.004, d + 0.004 + 0.006 * front, a)
    out.set(Math.cos(a), 0.5 * front, -Math.sin(a)).normalize()
    rise.set(0, 1, 0).addScaledVector(out, -out.y).normalize()
    p.addScaledVector(rise, across / 1000).addScaledVector(out, thick / 1000 + 0.0012 * Math.sin(5 * a) * front)
    return [p.x, p.y + seated.y, p.z, across / 80, a * 2.4]
  }, true)
  dye(strap, 0x37342e, i => section[i % section.length][1] ? 0.9 + 0.12 * (i % 2) : 0.5)
  stitch(strap, 19, i => [section[i % section.length][0], Math.floor(i / section.length) * 17])
  const steel = new T.MeshStandardMaterial({ color: 0xb4b2ab, metalness: 0.85, roughness: 0.36 })
  const y = 0.095, { w, d } = widths(y), buckle = group(parent)
  buckle.position.copy(at(y, w, d + 0.013, Math.PI / 2)).y += seated.y
  buckle.rotation.x = 0.46 - Math.PI / 2
  mesh(buckle, new RoundedBoxGeometry(0.064, 0.006, 0.054, 3, 0.0028), steel)
  mesh(buckle, new RoundedBoxGeometry(0.047, 0.005, 0.043, 3, 0.0024), steel, 0.004, 0.0052, 0).rotation.z = 0.04
  rod(buckle, steel, [-0.022, 0.004, -0.026], [-0.022, 0.004, 0.026], 0.0042, 0.0042, 14)
}

const seated = new T.Vector3(0, 0.114, 0)
export function pilot(body: T.Group, fabric = finish(true), leather = finish(false), cloth = bolt(fabric)) {
  const lap = group(body), torso = group(lap), hips = group(lap)
  trouserSeat(hips, fabric)
  coat(torso, fabric, leather)
  torso.name = 'Coat'
  const belt = group(body)
  lapBelt(belt, fabric)
  sew(belt)
  sew(hips)
  sew(torso)
  lap.position.copy(seated)
  const home = new T.Matrix4().makeTranslation(-seated.x, -seated.y, -seated.z), sway = new T.Matrix4()
  /** How the hips and the coat have moved from the seat. */
  function moved() {
    lap.updateMatrix()
    return sway.multiplyMatrices(lap.matrix, home)
  }
  const waist = new T.Vector3(0, 0.086, 0.12), spine = 0.44, upright = new T.Vector3(0, 0.999, 0.052).normalize()
  const back = new T.Vector3(), lean = new T.Matrix4()
  /** Bends the coat from the waist to bring the neck over a place in the airplane, going `much` of the way, and tells how it has moved. */
  function bow(x: number, z: number, much: number) {
    lap.updateMatrix()
    back.set(x, 0, z).applyMatrix4(lean.copy(lap.matrix).invert())
    back.sub(waist).divideScalar(spine).lerp(upright, 1 - much).setY(0).clampLength(0, 0.8)
    back.y = Math.sqrt(1 - back.lengthSq())
    torso.quaternion.setFromUnitVectors(upright, back)
    torso.position.copy(waist).applyQuaternion(torso.quaternion).negate().add(waist)
    torso.updateMatrix()
    return lean.multiplyMatrices(lap.matrix, torso.matrix).multiply(home)
  }
  const legs = ([-1, 1] as const).map(side => {
    const shoe = boot(leather)
    body.add(shoe)
    const hip = new T.Vector3(), knee = new T.Vector3(), ankle = new T.Vector3()
    function sit(travel = 0) {
      hip.set(side * 0.114, 0.119, 0.061)
      knee.set(side * 0.201, 0.112 + travel * 0.14, -0.343 + travel * 0.38)
    }
    const heel = () => ankle.set(0, 0.112, -0.021).applyQuaternion(shoe.quaternion).add(shoe.position)
    sit()
    shoe.position.set(side * 0.125, -0.238, -0.455)
    shoe.rotation.set(0.52, 0, 0)
    heel()
    const leg = trouserLeg(cloth, side, new T.Vector3(side * 0.095, 0.112, 0.15), new T.Vector3(0, 1, 0), hip, knee, ankle)
    body.add(leg.part)
    function pose() {
      heel()
      leg.pose(moved(), hip, knee, ankle)
    }
    pose()
    return { side, hip, knee, shoe, pose, sit }
  })
  return { lap, belt, legs, moved, bow }
}
