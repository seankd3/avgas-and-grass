// A head sculpted once as a shape function, then worn by everything that sits on it: skin, hair,
// beard and hat are the same surface pushed outward, so nothing floats or sinks. Metres about the
// middle of the skull, +Z out through the face.
import * as T from 'three'
import { noise, smooth } from '../../land'
import type { Look } from './look'

const bump = (d: number, r: number) => Math.exp(-(d * d) / (r * r))
const away = (x: number, y: number, cx: number, cy: number) => Math.hypot(x - cx, y - cy)

function sculpt(n: T.Vector3, look: Look, out: T.Vector3) {
  const f = look.sex === 'f' ? 1 : 0
  let x = 0.0755 * n.x, y = (n.y > 0 ? 0.113 : 0.116) * n.y, z = (n.z > 0 ? 0.095 : 0.1) * n.z
  const front = smooth(0, 0.6, n.z), side = Math.abs(x)
  // The jaw narrows to the chin, and the back of the skull curves in to the neck.
  x *= 1 - (0.3 + 0.08 * f) * smooth(-0.025, -0.112, y) * smooth(-0.35, 0.5, n.z)
  z += 0.012 * smooth(-0.05, -0.1, y) * front
  z -= 0.02 * smooth(-0.02, -0.1, y) * smooth(0.1, -0.7, n.z)
  // The face is flatter than an egg.
  z -= 0.007 * front * bump(x, 0.05) * smooth(0.05, 0.01, Math.abs(y - 0.03))
  const s = Math.sign(x) || 1
  const face = (cx: number, cy: number, r: number) => front * bump(away(x, y, s * cx, cy), r)
  z += (0.0055 - 0.003 * f) * front * bump(y - 0.027, 0.011) * smooth(0.056, 0.04, side) // brow
  z -= 0.0125 * face(0.0315, 0.008, 0.0165) // sockets
  z += 0.0045 * face(0.043, -0.02, 0.02) // cheekbones
  z -= 0.004 * face(0.042, -0.055, 0.02)
  // The nose: a ridge that grows to the tip, then turns under. Wings either side.
  const run = smooth(0.02, -0.03, y) * smooth(-0.047, -0.037, y)
  z += front * (0.0205 - 0.003 * f) * run * bump(x, 0.0095 + 0.0045 * run)
  z += 0.007 * face(0.0125, -0.0335, 0.0075)
  // Lips, the line between them, and the chin.
  const mouth = smooth(0.029, 0.014, side) * front
  z += mouth * (0.005 * bump(y + 0.0545, 0.0052) + 0.0062 * bump(y + 0.0655, 0.006) - 0.0045 * bump(y + 0.0598, 0.0022))
  z += (0.009 - 0.003 * f) * front * bump(away(x, y, 0, -0.094), 0.017)
  return out.set(x, y, z)
}

export interface Surface {
  positions: number[]
  normals: number[]
  colors: number[]
  index: number[]
}
const surface = (): Surface => ({ positions: [], normals: [], colors: [], index: [] })

// Rows crowd toward the features and columns toward the front, where people look.
const rows = 50, cols = 52
type Layer = (n: T.Vector3, p: T.Vector3, color: T.Color) => number // how far out, or less than 0 for nothing here
function* shell(look: Look, layer: Layer, closed: boolean): Generator<void, Surface> {
  const s = surface()
  const grid: T.Vector3[] = [], shown: boolean[] = [], tints: T.Color[] = []
  const n = new T.Vector3(), d = new T.Vector3()
  for (let i = 0; i <= rows; i++) {
    if (i % 6 === 5) yield
    for (let j = 0; j < cols; j++) {
      const v = i / rows, u = j / cols
      const polar = Math.PI * (v - 0.07 * Math.sin(2 * Math.PI * v))
      const around = 2 * Math.PI * u + 0.42 * Math.sin(2 * Math.PI * u) * -1
      n.set(Math.sin(polar) * Math.sin(around), Math.cos(polar), Math.sin(polar) * Math.cos(around))
      const p = sculpt(n, look, new T.Vector3()), color = new T.Color()
      const out = layer(n, p, color)
      d.copy(n).lerp(d.set(p.x * 1.6, p.y, p.z), 0.4).normalize()
      grid.push(p.addScaledVector(d, Math.max(-0.002, out)))
      shown.push(out >= 0)
      tints.push(color)
    }
  }
  yield
  const at = (i: number, j: number) => i * cols + ((j + cols) % cols)
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), e = at(i + 1, j + 1)
      if (!closed && !(shown[a] || shown[b] || shown[c] || shown[e])) continue
      if (i) s.index.push(a, c, b)
      if (i < rows - 1) s.index.push(b, c, e)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(grid.flatMap((p) => [p.x, p.y, p.z]), 3))
  g.setIndex(s.index)
  g.computeVertexNormals()
  s.positions = [...g.attributes.position.array]
  s.normals = [...g.attributes.normal.array]
  s.colors = tints.flatMap((c) => [c.r, c.g, c.b])
  return s
}

const eyeAt = (look: Look) => {
  const p = sculpt(new T.Vector3(0.41, 0.07, 0.91).normalize(), look, new T.Vector3())
  return new T.Vector3(0.0315, 0.0075, p.z - 0.0068)
}

function skin(look: Look) {
  const base = new T.Color(look.skin), red = new T.Color(0xa8432f), hair = new T.Color(look.hair)
  const f = look.sex === 'f'
  return shell(look, (_, p, c) => {
    const side = Math.abs(p.x), front = smooth(0.03, 0.07, p.z)
    c.copy(base).multiplyScalar(0.93 + 0.14 * noise(p.x * 160 + 7, p.y * 160 + p.z * 90))
    // Weather and blood: nose, cheeks, ears.
    c.lerp(red, 0.13 * front * (bump(away(side, p.y, 0.038, -0.022), 0.022) + bump(away(side, p.y, 0, -0.028), 0.014)))
    c.lerp(red, (f ? 0.42 : 0.26) * front * smooth(0.026, 0.019, side) * smooth(-0.0735, -0.067, p.y) * smooth(-0.049, -0.053, p.y))
    c.multiplyScalar(1 - 0.5 * front * smooth(0.025, 0.018, side) * bump(p.y + 0.0598, 0.0018)) // the line of the mouth
    c.multiplyScalar(1 - 0.24 * front * bump(away(side, p.y, 0.0315, 0.009), 0.017)) // sockets
    c.multiplyScalar(1 - 0.5 * front * bump(away(side, p.y, 0.0075, -0.0415), 0.0036)) // nostrils
    const arch = p.y - (0.0285 + 0.006 * bump(side - 0.036, 0.014))
    c.lerp(hair, 0.85 * front * bump(arch, f ? 0.003 : 0.0046) * smooth(0.012, 0.018, side) * smooth(0.056, 0.049, side)) // brows
    if (look.beard) {
      const jaw = beard(p)
      if (jaw > 0) c.lerp(hair, (look.beard < 1 ? 0.3 : 0.75) * jaw)
    }
    return 0
  }, true)
}
// Where whiskers grow: along the jaw, the chin and round the mouth.
function beard(p: T.Vector3) {
  const side = Math.abs(p.x)
  const cheek = -0.036 - 0.022 * smooth(0.055, 0.02, side) + 0.03 * smooth(0.05, 0.068, side)
  const lips = smooth(0.021, 0.026, Math.hypot(p.x * 0.82, (p.y + 0.06) * 1.75))
  return smooth(cheek + 0.006, cheek - 0.007, p.y) * lips * smooth(-0.012, 0.012, p.z)
}
function hairline(p: T.Vector3) {
  // Down to the nape behind, over the ears at the sides, up off the forehead in front.
  const temple = smooth(0.05, 0.068, Math.abs(p.x))
  const line = p.z > 0 ? 0.066 - 0.056 * temple * smooth(0.075, 0.03, p.z) : 0.01 - 0.085 * smooth(0, -0.06, p.z)
  return p.y - line
}
const strand = (p: T.Vector3) => noise(p.x * 420 + 5, p.z * 300 + p.y * 40)

function hair(look: Look) {
  const base = new T.Color(look.hair)
  const bald = look.style === 'bald'
  const full = look.style === 'short' ? 0.009 : 0.013
  return shell(look, (_, p, c) => {
    const s = strand(p)
    c.copy(base).multiplyScalar(0.62 + 0.75 * s)
    const over = hairline(p) + (s - 0.5) * 0.008
    if (look.hat !== 'none' && p.y > brim(look, p) + 0.006) return -1 // flattened under the hat
    if (over < 0 || (bald && p.y > 0.045 + 0.02 * s)) return -1
    return full * smooth(-0.002, 0.02, over) + 0.004 * s
  }, false)
}
function whiskers(look: Look) {
  const base = new T.Color(look.hair)
  return shell(look, (_, p, c) => {
    const s = strand(p), b = beard(p)
    c.copy(base).multiplyScalar(0.55 + 0.75 * s)
    return b < 0.12 ? -1 : (0.011 + 0.01 * smooth(-0.075, -0.11, p.y)) * b + 0.004 * s
  }, false)
}
const brim = (look: Look, p: T.Vector3) => 0.045 + 0.022 * smooth(-0.02, 0.07, p.z) - (look.hat === 'knit' ? 0.018 : 0)
function hat(look: Look) {
  const base = new T.Color(look.hatColor), knit = look.hat === 'knit'
  return shell(look, (_, p, c) => {
    const rib = knit ? 0.5 + 0.5 * Math.sin(Math.atan2(p.x, p.z) * 46) : 0
    const over = p.y - brim(look, p)
    c.copy(base).multiplyScalar(0.8 + 0.25 * rib + 0.12 * noise(p.x * 300, p.z * 300 + p.y * 200))
    if (over < -0.001) return -1
    if (!knit) return 0.012 + 0.016 * smooth(0.02, 0.05, over)
    return (over < 0.032 ? 0.018 : 0.012) + 0.0016 * rib + 0.012 * smooth(0.03, 0.06, over)
  }, false)
}

// Every hard or hairy thing on a head, positioned about its middle.
export function* head(look: Look): Generator<void, { skin: Surface[]; hair: Surface[]; cloth: Surface[] }> {
  const bare: Surface[] = [yield* skin(look)], hairy: Surface[] = [], cloth: Surface[] = []
  const add = (list: Surface[], g: T.BufferGeometry, tint: (i: number, c: T.Color) => void) => {
    const c = new T.Color(), colors: number[] = [], p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      tint(i, c)
      colors.push(c.r, c.g, c.b)
    }
    list.push({ positions: [...p.array], normals: [...g.attributes.normal.array], colors, index: [...g.index!.array] })
    g.dispose()
  }
  const eye = eyeAt(look), iris = look.skin === 0xe0b08c || look.skin === 0xd39f78 ? 0x51646a : 0x3a2517
  for (const s of [-1, 1]) {
    // Pole forward, so the iris is a ring of vertices.
    const ball = new T.SphereGeometry(0.0118, 18, 20).rotateX(Math.PI / 2)
    const p = ball.attributes.position
    const white = [...p.array]
    ball.translate(s * eye.x, eye.y, eye.z)
    add(bare, ball, (i, c) => {
      const r = Math.hypot(white[i * 3], white[i * 3 + 1])
      c.set(white[i * 3 + 2] < 0 ? 0x9a8f85 : r < 0.0021 ? 0x050505 : r < 0.0054 ? iris : 0xcfc8bd)
    })
    // Lids: part of a slightly larger ball, open where the eye looks out.
    for (const [from, size] of [[0, 1.27], [1.98, Math.PI - 1.98]]) {
      const lid = new T.SphereGeometry(0.0134, 18, 10, 0, Math.PI, from, size).translate(s * eye.x, eye.y, eye.z)
      add(bare, lid, (i, c) => {
        c.set(look.skin).multiplyScalar(0.8)
        const rim = from ? lid.attributes.position.getY(i) - eye.y > -0.0062 : lid.attributes.position.getY(i) - eye.y < 0.0043
        if (rim) c.multiplyScalar(0.45)
      })
    }
    const ear = new T.TorusGeometry(0.0195, 0.0062, 8, 16).scale(0.72, 1.28, 1)
    const cup = new T.SphereGeometry(0.018, 10, 8).scale(0.7, 1.2, 0.22)
    for (const g of [ear, cup]) {
      g.rotateY(s * 1.25).rotateX(-0.14).translate(s * 0.0745, -0.006, -0.008)
      add(bare, g, (_, c) => c.set(look.skin).multiplyScalar(g === cup ? 0.72 : 0.98))
    }
  }
  yield
  hairy.push(yield* hair(look))
  yield
  if (look.beard === 1) hairy.push(yield* whiskers(look))
  if (look.style === 'bun' && look.hat === 'none') {
    const bun = new T.SphereGeometry(0.036, 16, 12).scale(1.1, 0.95, 0.85).translate(0, 0.03, -0.122)
    add(hairy, bun, (i, c) => c.set(look.hair).multiplyScalar(0.6 + 0.6 * noise(i * 0.7, 3)))
  }
  if (look.style === 'long') {
    // A fall of hair behind the ears to the shoulders.
    const g = new T.CylinderGeometry(0.083, 0.058, 0.2, 28, 8, true, Math.PI * 0.56, Math.PI * 0.88).translate(0, -0.1, 0)
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const k = 1 + 0.05 * Math.sin(Math.atan2(p.getX(i), p.getZ(i)) * 21)
      p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k * 1.06 - 0.012)
    }
    g.computeVertexNormals()
    // Seen from both sides.
    const inner = g.clone(), turn = inner.index!, n = inner.attributes.normal
    for (let i = 0; i < turn.count; i += 3) {
      const a = turn.getX(i)
      turn.setX(i, turn.getX(i + 1))
      turn.setX(i + 1, a)
    }
    for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i))
    add(hairy, inner, (_, c) => c.set(look.hair).multiplyScalar(0.4))
    add(hairy, g, (i, c) => c.set(look.hair).multiplyScalar(0.55 + 0.7 * noise(Math.atan2(p.getX(i), p.getZ(i)) * 30, 2)))
  }
  yield
  if (look.hat !== 'none') cloth.push(yield* hat(look))
  if (look.hat === 'cap') {
    const bill = new T.CylinderGeometry(0.082, 0.082, 0.004, 24, 1, false, -1.05, 2.1).scale(0.86, 1, 1.05)
    const p = bill.attributes.position
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 7 * p.getX(i) ** 2 - 0.22 * Math.max(0, p.getZ(i) - 0.03))
    bill.translate(0, 0.071, 0.068).computeVertexNormals()
    add(cloth, bill, (_, c) => c.set(look.hatColor).multiplyScalar(0.8))
  }
  return { skin: bare, hair: hairy, cloth }
}
