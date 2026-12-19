import * as T from 'three'
import { loft, type Point } from '../airframe/skin'
import { blend, noise, smooth } from '../land'
import { mesh } from '../shapes'
import { dye, joinNormals, sew } from './clothing'

// Millimetres about the centre of the handle, +X out through the back of
// the right hand, +Y up the handle, -Z along the extended fingers.
type Bend = [proximal: number, middle: number, distal: number]
type Grip = {
  back: number
  bend: Bend[]
  thumb: [Point, Point, Point]
  indexLift?: number
  wristBend?: number
  wristTurn?: number
  spread?: number
  split?: number
}
const round = (radius: number): Grip => ({
  back: radius + 16,
  bend: [[27, 83, 118], [29, 86, 126], [29, 85, 125], [29, 69, 110]].map(
    ([a, b, c]) => [a + (23 - radius) * 0.55, b + (23 - radius) * 2, c + (23 - radius) * 2.4]),
  thumb: [[2, 35, radius + 16], [-radius - 9, 41, radius + 8], [-radius - 15, 38, -10]],
})
const grips = {
  stick: round(23),
  toolbox: round(13),
  rope: round(11),
  // Side of the palm against the wood. Keep the thumb on this side of
  // the comb and let the first finger extend separately from the fist.
  wrist: {
    wristBend: 1.03,
    indexLift: 0.12,
    back: 38, bend: [[1, 9, 53], [4, 73, 123], [7, 73, 128], [11, 75, 141]],
    thumb: [[24, 44, 38], [29, 58, 8], [32, 58, -23]],
  },
  pistol: {
    wristBend: 0.86,
    indexLift: 0.07,
    back: 37, bend: [[2, 51, 95], [9, 76, 126], [12, 78, 128], [22, 84, 126]],
    thumb: [[2, 34, 32], [-29, 39, 20], [-32, 37, -10]],
  },
  cup: {
    wristBend: 0.86,
    back: 57, bend: [[1, 51, 90], [7, 47, 96], [12, 50, 97], [17, 56, 106]],
    thumb: [[42, 44, 17], [43, 54, -14], [37, 56, -46]],
  },
  forend: {
    wristTurn: 0.72,
    ...round(22),
    thumb: [[0, 35, 40], [-19, 48, 31], [-28, 63, 26]],
  },
  shell: {
    back: 39, bend: [[0, 34, 107], [-4, 32, 100], [15, 63, 118], [25, 78, 128]],
    thumb: [[5, 35, 18], [-23, 31, -21], [-35, 23, -58]],
  },
  loader: {
    back: 39, indexLift: 0.1,
    bend: [[-7, 21, 75], [24, 88, 136], [29, 101, 146], [27, 100, 154]],
    thumb: [[5, 40, 22], [-10, 30, -17], [-13, 26, -43]],
  },
  lever: round(20),
  post: round(17),
  ball: {
    back: 53,
    bend: [[35, 81, 124], [26, 62, 98], [24, 59, 99], [30, 73, 117]],
    thumb: [[11, 40, 46], [-19, 47, 26], [-33, 37, -4]],
    spread: 0.04,
  },
  strut: {
    back: 39, bend: [[8, 46, 101], [9, 55, 110], [8, 46, 102], [4, 34, 86]],
    thumb: [[0, 35, 59], [-27, 40, 42], [-35, 38, 11]],
  },
  sill: {
    back: 31, bend: [[22, 44, 90], [23, 55, 98], [22, 45, 94], [22, 37, 82]],
    thumb: [[5, 34, 47], [-21, 41, 36], [-48, 40, 29]],
  },
  handle: {
    back: 24, bend: [[23, 110, 168], [23, 116, 177], [23, 111, 171], [25, 93, 153]],
    split: 6,
    thumb: [[3, 43, 36], [-20, 48, 20], [-22, 50, -9]],
  },
  pinch: {
    back: 39, bend: [[-7, 25, 76], [24, 88, 136], [29, 101, 146], [27, 100, 154]],
    thumb: [[5, 40, 22], [-10, 37, -17], [-15, 35, -54]],
  },
  point: {
    back: 39, bend: [[6, 10, 14], [25, 82, 134], [29, 95, 141], [28, 96, 151]],
    thumb: [[4, 34, 28], [-14, 36, 4], [-18, 29, -23]],
  },
  open: {
    back: 39, bend: [[-4, 4, 10], [0, 9, 16], [5, 16, 26], [10, 22, 34]],
    thumb: [[9, 44, 32], [-6, 63, 6], [-13, 76, -23]],
    spread: 0.13,
  },
} satisfies Record<string, Grip>
export type Grasp = keyof typeof grips

const tan = 0xd59553, oxblood = 0x804329, welt = 0xb87038, oil = 0xa8673a
const rubbed = new T.Color(0xefbe83), oiled = new T.Color(oil)
const studY = 6, studZ = 80
function gauntlet(m: T.Material) {
  const palm = new T.Group()
  // Distance from the knuckles, dorsal thickness, span, centre, atlas row.
  const stations = [
    [118, 1, 1, 35, 4], [128, 42, 42, 35, 9], [130, 50, 52, 35, 14],
    [126, 53, 55, 35, 17], [124, 53, 55, 35, 20], [122, 50, 52, 35, 23],
    [112, 46, 49, 35, 35], [96, 40, 44, 35, 51], [92, 38, 43, 35, 56],
    [90, 40, 45, 35, 59], [87, 40, 45, 35, 62], [74, 36, 42, 35, 85],
    [69, 35, 41, 35, 94], [67, 32, 39, 35, 97], [64, 31, 38, 35, 100],
    [60, 32, 40, 35, 104], [54, 28, 41, 35, 112], [48, 26, 42, 35, 123],
    [39, 23, 45, 36, 143], [27, 20, 47, 38, 169], [15, 18, 48, 40, 193],
    [5, 16, 47, 40, 211], [-3, 14, 46, 40, 226], [-9, 10, 42, 40, 237],
    [-12, 6, 37, 40, 244], [-13, 0.1, 32, 40, 249],
  ]
  const sides = 48
  const colors: number[] = []
  const c = new T.Color()
  const shell = loft(palm, m, stations.length, sides + 1, (i, j) => {
    const [z, w, h, x, v] = stations[i]
    const u = j / sides, a = (u - 0.5) * 2 * Math.PI
    const hand = T.MathUtils.smoothstep(v, 105, 200)
    const shape = (n: number) => Math.sign(n) * Math.abs(n) ** (1 - hand * 0.34)
    const y = shape(Math.sin(a))
    const fold = Math.sin(v * 0.31 + 3 * Math.sin(3 * a)) + 0.64 * Math.sin(v * 0.17 + 7 * a)
    const r = 1 + fold * (v > 96 ? 0.026 : 0.009)
    const height = h * y * r - 8 * (1 - hand), depth = z + hand * (7 * y * y - 3 * y)
    const pigment = v < 14 ? 0x3e251b : v < 23 || (v >= 59 && v <= 94) ? oxblood : v < 100 ? welt : tan
    // Raised edges lose dye first. The grip leaves a darker patch across the
    // heel of the palm and a narrow shadow sits under the press stud.
    const across = Math.cos(a), mottling = noise(7 * y, v / 18 + 3 * across)
    const rim = v === 20 || v === 62 || v === 94
    const knuckles = Math.max(0, across) * smooth(169, 211, v) * (1 - smooth(211, 237, v))
    const heel = Math.max(0, -across) * smooth(104, 169, v)
    const stud = across > 0 ? 1 - smooth(6, 14, Math.hypot(height - studY, depth - studZ)) : 0
    const shade = v === 56 || v === 97 || v === 23 ? 0.46 : 0.95
    c.setHex(pigment).lerp(oiled, heel * (0.38 + 0.4 * mottling))
      .lerp(rubbed, mottling * (rim ? 0.14 : 0.42 * knuckles))
      .multiplyScalar((shade + fold * 0.06) * (1 - stud * 0.54))
    colors.push(c.r, c.g, c.b)
    return [(x + w * shape(across) * r) / 1000, height / 1000, depth / 1000, u, 0.5 + v / 512]
  })
  joinNormals(shell.geometry, sides)
  shell.geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  // Rolled brass press stud on the cinch.
  for (const [r, x, color] of [[8, 71, 0x43261b], [6.8, 72, 0xd6a253], [4.7, 73, 0x986731]]) {
    const cap = dye(mesh(palm, new T.SphereGeometry(r / 1000, 18, 8), m, x / 1000, studY / 1000, studZ / 1000), color)
    cap.scale.x = 0.39
    cap.rotation.z = 0.3
    const uv = cap.geometry.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + uv.getX(i) * 0.09, 0.42 + uv.getY(i) * 0.04)
  }
  return sew(palm)
}

// Each row is a station along the three phalanges. Round the outside of
// each joint and compress the inside. The final rows close over the nail.
const rows = [
  [-0.36, 0.55], [-0.2, 1.03], [0, 1.12], [0.16, 1.1], [0.35, 1.01], [0.55, 0.97],
  [0.67, 0.95], [0.76, 0.98], [0.84, 1.01], [0.92, 1.045], [1, 1.06], [1.08, 1.03],
  [1.16, 0.98], [1.25, 0.93], [1.38, 0.91], [1.55, 0.9], [1.69, 0.88], [1.8, 0.91],
  [1.9, 0.95], [2, 0.97], [2.1, 0.95], [2.22, 0.91], [2.36, 0.87], [2.6, 0.86],
  [2.85, 0.86], [3, 0.84], [3.16, 0.8], [3.31, 0.68], [3.43, 0.49], [3.5, 0.27], [3.53, 0.002],
]
const digits = [
  // Height, setback, radius, bone lengths.
  [34, 0, 11.9, 38, 25, 18], [11, -2, 12.1, 41, 27, 19],
  [-12, 0, 11.6, 38, 26, 18], [-33, 2, 10.3, 33, 22, 16],
  [19, 56, 15],
]
const sides = 20, stride = sides + 1
const circle = Array.from({ length: stride }, (_, j) => {
  const angle = (j / sides - 0.5) * 2 * Math.PI
  const shape = (s: number) => Math.sign(s) * Math.abs(s) ** 0.84
  return [shape(Math.cos(angle)), shape(Math.sin(angle))]
})

export function glove(m: T.Material) {
  const palm = new T.Group(), cuff = gauntlet(m)
  palm.add(cuff)
  const skin = new T.BufferGeometry()
  const count = rows.length * digits.length * stride
  const pos = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage)
  const uv = new T.BufferAttribute(new Float32Array(count * 2), 2)
  const index: number[] = []
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / stride) % rows.length, j = i % stride
    const t = rows[row][0]
    const v = t < 1 ? 99 + 69 * (t - 1) : t < 2 ? 99 + 71 * (t - 1) : 170 + 53 * (t - 2)
    uv.setXY(i, j / sides, v / 512)
    if (row && j) index.push(i - stride - 1, i - 1, i, i - stride - 1, i, i - stride)
  }
  skin.setIndex(index)
  skin.setAttribute('position', pos)
  skin.setAttribute('uv', uv)
  // Oil and handling darken the deerskin where it works the controls: the
  // pads and tips of the fingers and the whole thumb. Each knuckle creases
  // on its palm side.
  const colors = new Float32Array(count * 3)
  const c = new T.Color()
  for (let i = 0; i < count; i++) {
    const digit = Math.floor(i / stride / rows.length), row = Math.floor(i / stride) % rows.length
    const s = rows[row][0], [x, y] = circle[i % stride]
    const edge = digit === 4 || (digit === 0 && y > 0) || (digit === 3 && y < 0)
    const pad = Math.max(0, -x)
    const polish = digit === 4 ? 0.35 + 0.45 * smooth(1.2, 2.6, s) * (0.5 + 0.5 * pad)
      : smooth(2.1, 2.8, s) * (0.4 + 0.6 * pad)
    const joint = Math.exp(-(((s - 1) / 0.16) ** 2)) + Math.exp(-(((s - 2) / 0.14) ** 2))
    const crease = pad * joint
    // Each finger takes a different print even though they share the sewn
    // pattern. The outer joint scuffs pale while oil sinks into the pad.
    const rub = noise(9 * digit + 2 * y, 4 * s + x)
    const contact = pad * smooth(0, 0.6, s) * (0.18 + 0.48 * rub)
    const shade = (edge ? 1 : 1 - 0.52 * Math.abs(y) ** 4) * (0.9 + 0.12 * x + (row > 22 ? 0.06 : 0)) * (1 - 0.3 * crease)
    c.setHex(tan).lerp(oiled, polish + (1 - polish) * contact)
      .lerp(rubbed, Math.max(0, x) * joint * (0.1 + 0.54 * rub))
      .multiplyScalar(shade).toArray(colors, 3 * i)
  }
  skin.setAttribute('color', new T.BufferAttribute(colors, 3))
  const fingers = mesh(palm, skin, m)
  fingers.userData.pilot = true
  fingers.castShadow = false
  fingers.name = 'Articulated leather'
  const bones = Array.from({ length: 4 }, () => new T.Vector3())
  const point = new T.Vector3(), d = new T.Vector3(), radial = new T.Vector3(), lateral = new T.Vector3()
  const a = new T.Vector3(), b = new T.Vector3()
  const up = new T.Vector3(0, 1, 0), socket = new T.Vector3()
  function onPalm(point: T.Vector3) {
    return point.multiply(cuff.scale).applyQuaternion(cuff.quaternion).addScaledVector(cuff.position, 1000)
  }
  let lastFrom: Grasp | Grip, lastTo: Grasp | Grip, lastT: number
  function flex(from: Grasp | Grip, to: Grasp | Grip = from, t = 0) {
    if (from === lastFrom && to === lastTo && t === lastT) return
    lastFrom = from
    lastTo = to
    lastT = t
    const start: Grip = typeof from === 'string' ? grips[from] : from
    const end: Grip = typeof to === 'string' ? grips[to] : to
    const back = blend(start.back, end.back, t)
    const split = blend(start.split ?? 0, end.split ?? 0, t)
    palm.position.x = (back - 39) / 1000
    // Bend at the knuckles, with the finger roots still inside the
    // leather. The fingertips and their prop contacts remain independent.
    const bend = blend(start.wristBend ?? 0, end.wristBend ?? 0, t)
    const turn = blend(start.wristTurn ?? 0, end.wristTurn ?? 0, t)
    cuff.rotation.set(bend, turn, 0)
    const taper = 1 - 0.11 * (bend + turn)
    cuff.scale.set(taper, taper, 1)
    const pivot = 0.033 - 0.025 * turn
    cuff.position.set(0, 0, -pivot).applyQuaternion(cuff.quaternion).z += pivot
    let k = 0
    for (const [digit, [y, z, radius, ...length]] of digits.entries()) {
      const thumb = digit === 4
      bones[0].set(thumb ? 30 : 39, y, z)
      if (thumb) onPalm(bones[0])
      onPalm(socket.set(38, thumb ? 10 : y * 0.9, thumb ? 59 : 20))
      for (let i = 0; i < 3; i++) {
        if (thumb) {
          bones[i + 1].set(...start.thumb[i]).lerp(a.set(...end.thumb[i]), t).x += 39 - back
        } else {
          const bend = blend(start.bend[digit][i], end.bend[digit][i], t) * Math.PI / 180
          let spread = (1.5 - digit) * blend(start.spread ?? 0, end.spread ?? 0, t)
          if (!digit) spread += blend(start.indexLift ?? 0, end.indexLift ?? 0, t)
          bones[i + 1].set(-Math.sin(bend), spread, -Math.cos(bend)).setLength(length[i]).add(bones[i])
          // The can has a central web between the middle and ring fingers.
          if (i === 0) bones[i + 1].y += Math.sign(y) * split
        }
      }
      for (const [s, size] of rows) {
        const joint = Math.round(s)
        const segment = Math.max(0, Math.min(2, Math.floor(s)))
        d.subVectors(bones[segment + 1], bones[segment])
        point.copy(bones[segment]).addScaledVector(d, s - segment)
        if ((joint === 1 || joint === 2) && Math.abs(s - joint) < 0.42) {
          const f = (s - joint + 0.42) / 0.84
          const center = bones[joint]
          a.copy(center).lerp(bones[joint - 1], 0.42).lerp(center, f)
          b.copy(center).lerp(bones[joint + 1], 0.42 * f)
          point.lerpVectors(a, b, f)
          d.subVectors(b, a)
        }
        if (s > 3) point.copy(bones[3]).addScaledVector(d.normalize(), (s - 3) * 1.62 * radius)
        radial.crossVectors(d, up).normalize()
        lateral.crossVectors(radial, d).normalize()
        const base = thumb && s < 1 ? 1.06 + 0.4 * (1 - s) : 1
        if (s < 0) point.lerp(socket, -s * 2.45)
        for (const [x, y] of circle) {
          const w = x * radius * size * base, h = y * radius * size * base * 0.96
          pos.setXYZ(k++, (point.x + radial.x * w + lateral.x * h) / 1000,
            (point.y + lateral.y * h) / 1000, (point.z + radial.z * w + lateral.z * h) / 1000)
        }
      }
    }
    pos.needsUpdate = true
    skin.computeVertexNormals()
    joinNormals(skin, sides, a, b)
    skin.computeBoundingSphere()
    skin.computeBoundingBox()
  }
  flex('stick')
  return { palm, cuff, flex }
}
