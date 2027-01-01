import * as T from 'three'
import { noise, random, smooth } from '../land'
import { bone, limb, type Frame, type Shape } from './bones'
import { Coat } from './coat'
import type { Clay, Paint, Point, Skin } from './sculpt'

// The parts of an animal that are not muscle: eyes, ears, hooves and horn, and the paint they share.

/** One sex or age of a species: how common it is, how it is built and which horns and antlers it carries. */
export type Form = { share: number; scale: number; shape: Shape; name: 'bull' | 'cow' | 'calf' }
export const forms = (list: Form[]) => list
/** Marks a part as belonging to these forms of the species only, by their places in its list. */
export const only = (...at: number[]) => at.reduce((mask, i) => mask | (1 << i), 0)

export type Design = {
  frame: Frame
  forms: Form[]
  /** How many hairs the close skin grows. */
  hair: number
  sculpt(out: Skin): void
}

const scratch = new T.Color()
export const mix = (c: T.Color, hex: number, t: number) => void c.lerp(scratch.set(hex), Math.max(0, Math.min(1, t)))
/** Broken, blotchy edges for markings, and uneven colour within them. */
export const mottle = (p: T.Vector3, scale = 14) => noise(p.x * scale + p.y * scale * 0.7, p.z * scale - p.y * scale * 0.4) - 0.5

/** An eyeball set in its socket, looking outward. `slit` lies a grazer's pupil flat. */
export function eye(out: Skin, at: Point, radius: number, iris: number, slit = 2.2) {
  const g = new T.SphereGeometry(radius, 20, 14).rotateZ(-Math.PI / 2), { position } = g.attributes
  const color = new Float32Array(position.count * 3), surface = new Float32Array(position.count * 2)
  const outer = new T.Color(iris), c = new T.Color()
  for (let i = 0; i < position.count; i++) {
    const away = Math.hypot(position.getY(i) * slit, position.getZ(i)) / radius, front = position.getX(i) > 0 ? 1 : 0
    const ring = Math.hypot(position.getY(i), position.getZ(i)) / radius
    c.copy(outer).multiplyScalar(front * smooth(0.3, 0.5, away) * smooth(0.86, 0.62, ring)).addScalar(0.004)
    c.toArray(color, i * 3)
    surface[i * 2] = 1
  }
  g.setAttribute('color', new T.BufferAttribute(color, 3)).setAttribute('surface', new T.BufferAttribute(surface, 2))
  g.deleteAttribute('uv')
  // It looks forward as much as out.
  g.rotateY(-0.42).translate(...at)
  out.add(g.clone(), bone.head).add(g, bone.head, 0, true)
}

/**
 * A pair of ears: a cupped leaf rolled at its root, dark hide within and long pale hairs across the
 * opening. It grows along `up` and opens toward `open`.
 */
export function ears(out: Skin, frame: Frame, { long, wide, up, open, back, inner, rim, tip = back, fur = 0.018, round = 0 }: {
  long: number; wide: number; up: Point; open: Point; back: number; inner: number; rim: number; tip?: number; fur?: number; round?: number
}) {
  const y = new T.Vector3(...up).normalize(), z = new T.Vector3(...open), x = new T.Vector3()
  z.addScaledVector(y, -z.dot(y)).normalize()
  x.crossVectors(y, z)
  const place = new T.Matrix4().makeBasis(x, y, z).setPosition(...frame.ear)
  const across = 14, along = 16, rng = random(77)
  const position: number[] = [], color: number[] = [], index: number[] = [], hair: number[] = [], surface: number[] = []
  const at = (v: number, s: number, inside: number) => {
    // Widest below the middle, rolled into a tube at the root.
    const half = wide / 2 * (round ? Math.sqrt(Math.max(0, 1 - Math.max(0, (v - 0.45) / 0.56) ** 2)) * (0.72 + 0.28 * smooth(0, 0.3, v)) : Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * v) ** 0.82) ** 0.75 * 0.98 + 0.02)
    const roll = 1.9 - 1.1 * smooth(0, 0.55, v), turned = s * roll, r = half / Math.max(0.6, Math.sin(Math.min(1.57, roll)))
    const thick = 0.1 * wide * (1 - s * s * 0.8) * (1 - 0.7 * v)
    return new T.Vector3(Math.sin(turned) * r, v * long - 0.16 * long * (1 - v), (1 - Math.cos(turned)) * r - half * 0.6 + (inside ? 0 : -thick) - 0.14 * long * v * v)
  }
  const c = new T.Color()
  for (const inside of [0, 1]) for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
    const v = j / along, s = (i / across) * 2 - 1, p = at(v, s, inside)
    position.push(p.x, p.y, p.z)
    if (inside) {
      c.set(inner)
      mix(c, rim, smooth(0.55, 0.95, Math.abs(s)) + smooth(0.75, 1, v))
      c.multiplyScalar(0.35 + 0.65 * smooth(0.05, 0.75, v))
    } else {
      c.set(back)
      mix(c, tip, smooth(0.66, 0.95, v))
    }
    color.push(c.r, c.g, c.b)
    surface.push(0, 0)
  }
  const row = across + 1, sheet = (along + 1) * row
  for (const inside of [0, 1]) for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) {
    const a = inside * sheet + j * row + i, b = a + 1, d = a + row, e = d + 1
    if (inside) index.push(a, b, e, a, e, d)
    else index.push(a, e, b, a, d, e)
  }
  // Close the rim all the way round.
  const edge: number[] = []
  for (let j = 0; j <= along; j++) edge.push(j * row)
  for (let i = 1; i <= across; i++) edge.push(along * row + i)
  for (let j = along - 1; j >= 0; j--) edge.push(j * row + across)
  for (let i = 1; i < edge.length; i++) index.push(edge[i - 1], edge[i] + sheet, edge[i], edge[i - 1], edge[i - 1] + sheet, edge[i] + sheet)
  const skin = index.length
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  const normals = Array.from(g.attributes.normal.array)
  const strand = (root: T.Vector3, way: T.Vector3, n: T.Vector3, long: number, hex: number) => {
    const w = new T.Vector3().crossVectors(way, n).normalize().multiplyScalar(0.0007), b = position.length / 3
    c.set(hex).multiplyScalar(0.7 + 0.5 * rng())
    for (const p of [root.clone().add(w), root.clone().sub(w), root.clone().addScaledVector(way, long)]) {
      position.push(p.x, p.y, p.z)
      normals.push(n.x, n.y, n.z)
      color.push(c.r, c.g, c.b)
      surface.push(0, p.distanceTo(root) > 0.004 ? 0.25 : 0)
    }
    hair.push(b, b + 1, b + 2)
  }
  const n = new T.Vector3()
  for (let k = 0; k < 420; k++) {
    // Along the rim, and growing in from it over the opening.
    const v = rng() ** 0.8, side = rng() < 0.5 ? -1 : 1, s = side * (0.5 + 0.5 * rng()), root = at(v, s, 1)
    n.set(-s * 0.7, 0.1, 0.7).normalize()
    strand(root, new T.Vector3(-side * (0.3 + 0.7 * rng()), 0.7 + 0.6 * rng(), 0.35 * rng() + 0.1).normalize(), n, fur * (0.6 + 0.8 * rng()) * (1.1 - 0.5 * v), rim)
  }
  for (let k = 0; k < 700; k++) {
    const v = rng(), s = rng() * 2 - 1, root = at(v, s, 0)
    n.set(s * 0.8, 0, -0.7).normalize()
    strand(root, new T.Vector3(s * 0.3 + (rng() - 0.5) * 0.4, 1, -0.22).normalize(), n, fur * (0.35 + 0.5 * rng()), v > 0.7 ? tip : back)
  }
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.setAttribute('surface', new T.Float32BufferAttribute(surface, 2))
  g.setIndex([...index, ...hair])
  g.applyMatrix4(place)
  const user = { skin }
  const other = g.clone()
  g.userData = other.userData = user
  out.add(g, bone.ear, 0, false, 0.92).add(other, bone.ear - 1, 0, true, 0.92)
}

/** Two dark claws and a pair of dewclaws on each foot, at the scale of the foot. */
export function hooves(out: Skin, frame: Frame, size: number, color = 0x2a231e, dew = 1) {
  for (const f of [0, 1]) {
    const [x, y, z] = (f ? frame.fore : frame.hind)[2], coat = new Coat()
    for (const s of [-1, 1]) {
      const claw = new T.CapsuleGeometry(size * 0.33, size * 0.72, 6, 14)
      // A wedge: tall and blunt at the heel, low at the toe, and flat below.
      claw.rotateX(2.02)
      const p = claw.attributes.position
      for (let i = 0; i < p.count; i++) {
        const u = p.getZ(i) / size
        p.setXYZ(i, p.getX(i) * (1 - 0.25 * smooth(0.1, 0.8, u)) * 0.92 + s * size * 0.31 * (1 - 0.18 * smooth(0.2, 0.9, u)), Math.max(0, p.getY(i) + size * 0.36), p.getZ(i))
      }
      claw.computeVertexNormals()
      coat.part(claw.translate(x, 0, z + size * 0.42), color, 0.42)
      if (dew) coat.oval([x + s * size * 0.26, y * 0.66, z - size * 0.26], [size * 0.12, size * 0.2, size * 0.13], color, -0.5, 0, 0.35, [8, 6])
    }
    const g = coat.geometry()
    out.add(g.clone(), limb(f * 2 + 1, 2)).add(g, limb(f * 2, 2), 0, true)
  }
}

type Sizes = { arm: number; wrist: number; cannon: number; joint: number; flat?: number }
/** The bones and sinews below the body of a hoofed animal. Shoulder and haunch belong to its own file. */
export function shanks(clay: Clay, { fore, hind }: Frame, elbow: Point, stifle: Point, front: Sizes, rear: Sizes) {
  const lay = (leg: number, [top, knee, ankle]: Point[], middle: Point, r: Sizes, f: boolean) => {
    const upper = limb(leg, 0), lower = limb(leg, 1), foot = limb(leg, 2), flat = r.flat ?? 0.86
    const [kx, ky, kz] = knee, [ax, ay, az] = ankle, long = ky - ay
    void top
    clay.rod(upper, middle, [kx, ky + r.wrist, kz], r.arm, r.wrist * 0.95, r.arm * 0.5, flat)
    if (f) clay.rod(upper, [middle[0], middle[1] + 0.02, middle[2] - r.arm * 0.4], [kx, ky + long * 0.42, kz - r.wrist * 0.4], r.arm * 0.82, r.wrist * 0.75, r.arm * 0.5, flat)
    // The knobbly wrist or hock: broad in front, with the tendon standing off behind.
    clay.ball([upper, lower], [kx, ky, kz + (f ? r.wrist * 0.18 : 0)], [r.wrist * 0.95, r.wrist * 1.25, r.wrist * 1.02], r.wrist * 0.5)
    if (!f) {
      clay.rod([upper, lower], [kx, ky + r.wrist * 1.9, kz - r.wrist * 1.05], [kx, ky - r.wrist * 0.6, kz - r.wrist * 0.62], r.wrist * 0.4, r.wrist * 0.42, r.wrist * 0.8, 0.8)
      // The string of the hock runs up into the ham.
      clay.rod(upper, [kx, ky + r.wrist * 1.8, kz - r.wrist * 1.0], [middle[0], middle[1] - r.arm * 0.2, middle[2] - r.arm * 1.5], r.wrist * 0.36, r.arm * 0.5, r.wrist, 0.8)
    }
    clay.rod(lower, [kx, ky, kz], [ax, ay, az], r.cannon * 1.08, r.cannon * 0.9, r.wrist * 0.6, 0.86)
    clay.rod(lower, [kx, ky - r.wrist, kz - r.cannon * 0.75], [ax, ay + 0.01, az - r.cannon * 0.6], r.cannon * 0.62, r.cannon * 0.62, r.cannon * 0.5, 0.8)
    clay.ball([lower, foot], [ax, ay, az - r.joint * 0.12], [r.joint * 0.98, r.joint * 1.1, r.joint * 1.12], r.joint * 0.5)
    // The pastern slopes forward into the hoof.
    clay.rod(foot, [ax, ay, az], [ax, ay * 0.42, az + ay * 0.32], r.cannon * 0.98, r.cannon * 1.2, r.cannon * 0.5, 0.95)
    clay.ball(foot, [ax, ay * 0.36, az + ay * 0.36], [r.joint * 1.08, ay * 0.24, r.joint * 1.2], r.cannon * 0.4)
  }
  lay(3, fore, elbow, front, true)
  lay(1, hind, stifle, rear, false)
}

/** Darken one small place, such as a nostril or the line of the mouth. */
export const spot = (p: T.Vector3, [x, y, z]: Point, r: number) => smooth(r, r * 0.45, Math.hypot(Math.abs(p.x) - x, p.y - y, p.z - z))
/** Toes, and claws that curve out of them, on a foot that walks on its sole. */
export function paws(out: Skin, frame: Frame, size: number, toe: number, claw: number, claws: [fore: number, hind: number]) {
  for (const f of [0, 1]) {
    const [x, , z] = (f ? frame.fore : frame.hind)[2], coat = new Coat(), long = claws[1 - f]
    for (let i = -2; i <= 2; i++) {
      const at = x + i * size * 0.36, front = z + size * (1.42 - i * i * 0.075)
      coat.sweep([[at, size * 0.36, front - size * 0.1], [at + i * long * 0.03, size * 0.42, front + long * 0.42], [at + i * long * 0.05, size * 0.27, front + long * 0.8], [at + i * long * 0.06, size * 0.03, front + long]],
        [size * 0.1, size * 0.085, size * 0.055, size * 0.008], claw, 0, 0.3, undefined, 8, 7)
      coat.oval([at, size * 0.1, front - size * 0.18], [size * 0.17, size * 0.1, size * 0.24], toe, 0, 0, 0.12, [8, 6])
    }
    coat.oval([x, size * 0.09, z + size * 0.35], [size * 0.75, size * 0.09, size * 0.7], toe, 0, 0, 0.12, [14, 6])
    const g = coat.geometry()
    out.add(g.clone(), limb(f * 2 + 1, 2)).add(g, limb(f * 2, 2), 0, true)
  }
}

export type Painter = (p: T.Vector3, n: T.Vector3, paint: Paint) => void
