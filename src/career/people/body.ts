// A person as one skinned mesh in three materials: cloth and leather cut with the pilot's own
// tailoring (src/player/clothing), and bare skin. Bones live flat in the body's own space, feet at
// the origin and +Z forward, and `pose` solves them from where the feet and the eyes are.
import * as T from 'three'
import { clamp, smooth } from '../../land'
import { cut, dye, finish, type Ring } from '../../player/clothing'
import { head as sculpted, type Surface } from './head'
import type { Look } from './look'
import type { Foot } from './walk'

// Joints of the pattern body, metres above the sole.
const tall = 1.725 // crown of a bare head
const at = { ankle: 0.09, knee: 0.49, hip: 0.915, waist: 1.03, chest: 1.2, shoulder: 1.42, neck: 1.505, head: 1.61 }
const thigh = at.hip - at.knee, shin = at.knee - at.ankle, upper = 0.285, fore = 0.26
const ball = 0.105 // the ball of the foot, ahead of the ankle
const across = { hip: 0.092, shoulder: 0.183 }
const straight = 0.997 // of a limb's length, the most it ever reaches

enum B { hips, spine, chest, neck, head, thighL, thighR, shinL, shinR, footL, footR, upperL, upperR, foreL, foreR, handL, handR }
const bones = 17
type Weigh = (x: number, y: number, z: number) => [a: B, b: B, toB: number]

export interface Fabrics {
  cloth: T.MeshStandardMaterial
  leather: T.MeshStandardMaterial
  skin: T.MeshStandardMaterial
}
export function fabrics(): Fabrics & { dispose(): void } {
  const cloth = finish(true), leather = finish(false)
  const skin = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 })
  return {
    cloth, leather, skin,
    dispose() {
      for (const m of [cloth, leather]) {
        m.map?.dispose()
        m.normalMap?.dispose()
        m.dispose()
      }
      skin.dispose()
    },
  }
}

// Cloth is cut along -Z with +Y outward. These stand it up, hang it down or lay it along a foot.
const rising = new T.Matrix4().makeRotationX(Math.PI / 2)
const hanging = new T.Matrix4().makeBasis(new T.Vector3(-1, 0, 0), new T.Vector3(0, 0, 1), new T.Vector3(0, 1, 0))
const forward = new T.Matrix4().makeRotationY(Math.PI)

// Even stations through a few measured ones, close enough together to bend and to carry a pattern.
function stations(keys: Ring[], gap: number): Ring[] {
  const out: Ring[] = []
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1], n = Math.max(1, Math.round((b[0] - a[0]) / gap))
    for (let j = 0; j < n; j++) {
      const t = j / n, s = smooth(0, 1, t)
      const mix = (k: number, d = 0) => (a[k] ?? d) + ((b[k] ?? d) - (a[k] ?? d)) * (k ? s : t)
      out.push([mix(0), mix(1), mix(2), mix(3), mix(4), mix(5, 1), mix(6)])
    }
  }
  out.push(keys[keys.length - 1])
  return out
}

// Cut piece by piece: a caller with a frame to keep takes one stitch at a time.
function* tailor(look: Look): Generator<void, T.BufferGeometry> {
  const parts: Record<keyof Fabrics, T.BufferGeometry[]> = { cloth: [], leather: [], skin: [] }
  const bench = new T.Group(), plain = new T.MeshBasicMaterial(), move = new T.Matrix4()
  const w = look.build, f = look.sex === 'f'
  const joint = (y: number, soft: number, a: B, b: B): Weigh => (_x, h) => [a, b, 1 - smooth(y - soft, y + soft, h)] // b below
  function add(kind: keyof Fabrics, g: T.BufferGeometry, weigh: Weigh) {
    const p = g.attributes.position, n = p.count
    const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const [a, b, t] = weigh(p.getX(i), p.getY(i), p.getZ(i))
      index[i * 4] = a
      index[i * 4 + 1] = b
      weight[i * 4] = 1 - t
      weight[i * 4 + 1] = t
    }
    g.setAttribute('skinIndex', new T.BufferAttribute(index, 4))
    g.setAttribute('skinWeight', new T.BufferAttribute(weight, 4))
    parts[kind].push(g)
  }
  function piece(kind: keyof Fabrics, color: number, rings: Ring[], frame: T.Matrix4, to: [number, number, number], weigh: Weigh, pleat = 0.03, sides = 24,
    pattern?: (around: number, along: number) => number) {
    const m = cut(bench, plain, color, rings, pleat, sides), g = m.geometry
    if (pattern) {
      const c = g.attributes.color
      for (let i = 0; i < c.count; i++) {
        const k = pattern((i % (sides + 1)) / sides, rings[Math.floor(i / (sides + 1))][0])
        c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k)
      }
    }
    m.removeFromParent()
    add(kind, g.applyMatrix4(move.makeTranslation(...to).multiply(frame)), weigh)
  }
  function lump(kind: keyof Fabrics, g: T.BufferGeometry, color: number, weigh: Weigh) {
    add(kind, dye(new T.Mesh(g, plain), color).geometry, weigh)
  }
  const plaid = (around: number, along: number) => {
    const a = around * 14 % 1, b = Math.abs(along * 13) % 1
    return (a < 0.36 ? 0.55 : 1) * (b < 0.36 ? 0.55 : 1) * (Math.abs(a - 0.7) < 0.07 || Math.abs(b - 0.7) < 0.07 ? 1.6 : 1)
  }
  const zip = (around: number, dark: number) => (Math.abs(around - 0.25) < 0.014 ? dark : 1) // down the front
  const quilted = (_: number, along: number) => 0.72 + 0.38 * Math.abs(Math.sin(along * Math.PI / 0.062))

  const shoulders = f ? 0.93 : 1, waist = f ? 0.9 : 1

  // ── Legs: one trouser leg each, from the hip to the boot. ──
  const spine: Weigh = (_x, y) => (y < at.waist ? [B.spine, B.hips, 1 - smooth(at.hip, at.waist + 0.03, y)]
    : y < at.chest + 0.1 ? [B.chest, B.spine, 1 - smooth(at.waist, at.chest + 0.08, y)] : [B.chest, B.chest, 0])
  piece('cloth', look.trousers, stations([[-0.06, 0.02, 0.02], [-0.045, 0.13 * w, 0.09 * w], [0.03, 0.172 * w, 0.122 * w], [0.09, 0.15 * waist * w, 0.103 * waist * w], [0.14, 0.14 * waist * w, 0.09 * waist * w]], 0.03),
    rising, [0, at.hip - 0.02, 0], () => [B.hips, B.hips, 0], 0.02, 30)
  for (const s of [-1, 1] as const) {
    const [hipBone, kneeBone, footBone] = s < 0 ? [B.thighL, B.shinL, B.footL] : [B.thighR, B.shinR, B.footR]
    const x = s * across.hip
    piece('cloth', look.trousers, stations([
      [-0.05, 0.03, 0.04, s * 0.01], [-0.035, 0.07 * w, 0.085 * w, s * 0.006], [0.05, 0.08 * w, 0.094 * w], [0.2, 0.077 * w, 0.086 * w], [0.36, 0.066 * w, 0.07 * w],
      [thigh, 0.063 * w, 0.067 * w, 0, 0.006, 1.6, 0.6], [thigh + 0.09, 0.062 * w, 0.067 * w, 0, -0.008], [thigh + 0.2, 0.06 * w, 0.064 * w, 0, -0.012],
      [thigh + 0.31, 0.058, 0.062, 0, -0.004, 2], [thigh + 0.345, 0.062, 0.066, 0, 0, 2], [thigh + 0.35, 0.04, 0.044],
    ], 0.026), hanging, [x, at.hip, 0],
      (_x, y) => (y > at.hip - 0.09 ? [B.hips, hipBone, 1 - smooth(at.hip - 0.09, at.hip + 0.05, y)] : joint(at.knee, 0.06, hipBone, kneeBone)(_x, y, 0)), 0.045, 22)
    yield
    // Boots: shaft, upper and sole.
    piece('leather', 0x4a3323, stations([[-0.12, 0.045, 0.05, 0, -0.004], [-0.03, 0.045, 0.053], [0.02, 0.042, 0.05], [0.05, 0.03, 0.04]], 0.03), hanging, [x, at.ankle, 0],
      joint(at.ankle + 0.03, 0.05, kneeBone, footBone), 0.025, 18)
    const sole: Ring[] = [[-0.075, 0.018, 0.02], [-0.068, 0.034, 0.028], [-0.03, 0.041, 0.036], [0.03, 0.04, 0.038], [0.09, 0.047, 0.03], [0.14, 0.05, 0.026], [0.18, 0.04, 0.021], [0.195, 0.02, 0.014], [0.2, 0.001, 0.001]]
    piece('leather', 0x4a3323, stations(sole.map(([d, a, b]): Ring => [d, a, b, 0, b + 0.012]), 0.02), forward, [x, 0, 0], () => [footBone, footBone, 0], 0.02, 18)
    piece('leather', 0x1d1a17, sole.map(([d, a]): Ring => [d - 0.002, a + 0.004, 0.0115, 0, 0.0115]), forward, [x, 0, 0], () => [footBone, footBone, 0], 0, 14)
  }

  // ── The upper body. ──
  const heavy = look.wear === 'parka' ? 1.1 : look.wear === 'coat' ? 1.04 : 1
  const hip = (0.4 + 0.6 * w) * heavy // no narrower than the legs inside it
  const cx = w * heavy, cz = w * heavy, long = look.wear === 'parka' ? 0.13 : look.wear === 'coat' ? 0.07 : 0.02
  const torso = (grow = 0): Ring[] => stations([
    [-0.11 - long, 0.12 * hip, 0.08 * cz], [-0.105 - long, 0.21 * hip + grow, 0.138 * cz + grow, 0, 0, 1.5], [-0.02, (f ? 0.2 : 0.194) * hip + grow, 0.132 * cz + grow],
    [0.09, 0.166 * waist * cx + grow, 0.117 * waist * cz + grow, 0, 0, 1.6], [0.23, 0.178 * cx * (f ? 0.96 : 1) + grow, 0.122 * cz + grow, 0, f ? 0.007 : 0],
    [0.35, 0.194 * cx * shoulders + grow, (f ? 0.13 : 0.126) * cz + grow, 0, f ? 0.008 : 0.002], [0.44, 0.202 * cx * shoulders + grow, 0.108 * cz + grow, 0, -0.004],
    [0.485, 0.182 * cx * shoulders + grow, 0.092 * cz + grow, 0, -0.008], [0.515, 0.135 * cx + grow, 0.078 + grow, 0, -0.006], [0.54, 0.078, 0.068, 0, 0.002], [0.545, 0.05, 0.05],
  ], 0.02)
  const shirted = look.wear === 'flannel' || look.wear === 'vest'
  const main = shirted ? look.shirt : look.coat
  piece('cloth', main, torso(), rising, [0, at.hip, 0], spine, 0.03, 36, shirted ? (a, d) => plaid(a, d) * zip(a, 0.75) : (a) => zip(a, 0.3))
  yield
  if (look.wear === 'vest') piece('cloth', look.coat, torso(0.013).filter((r) => r[0] < 0.51 && r[0] > -0.1), rising, [0, at.hip, 0], spine, 0.02, 36, (a, d) => quilted(a, d) * zip(a, 0.3))
  yield
  // A collar.
  piece('cloth', main, stations([[0, 0.078, 0.076, 0, -0.002], [0.045, 0.071, 0.07, 0, 0.002], [0.05, 0.055, 0.054, 0, 0.002]], 0.02), rising, [0, 1.435, 0], () => [B.chest, B.neck, 0.35], 0.02, 24)
  if (look.wear === 'parka') // the hood lies folded behind the neck
    piece('cloth', look.coat, stations([[0, 0.03, 0.03, 0, -0.07], [0.012, 0.11, 0.055, 0, -0.07], [0.07, 0.115, 0.05, 0, -0.065], [0.1, 0.07, 0.02, 0, -0.06]], 0.02), rising, [0, 1.4, 0], () => [B.chest, B.chest, 0], 0.09, 24)
  for (const s of [-1, 1] as const) {
    const [upperBone, foreBone, handBone] = s < 0 ? [B.upperL, B.foreL, B.handL] : [B.upperR, B.foreR, B.handR]
    const x = s * across.shoulder * shoulders * (0.6 + 0.4 * w), y = at.shoulder
    const thick = (0.55 + 0.45 * w) * heavy
    piece('cloth', main, stations([
      [-0.022, 0.015, 0.02, s * 0.045], [-0.014, 0.045 * thick, 0.044 * thick, s * 0.034], [0.012, 0.062 * thick, 0.061 * thick, s * 0.015], [0.05, 0.064 * thick, 0.069 * thick, s * 0.004], [0.12, 0.06 * thick, 0.066 * thick], [upper, 0.051 * thick, 0.054 * thick, 0, 0, 1.7],
      [upper + 0.12, 0.048 * thick, 0.05 * thick, 0, 0, 1.2], [upper + fore - 0.035, 0.041 * thick, 0.042 * thick, 0, 0, 2.2], [upper + fore - 0.005, 0.043 * thick, 0.044 * thick], [upper + fore, 0.03, 0.03],
    ], 0.023), hanging, [x, y, 0],
      (_x, h) => (h > y - 0.04 ? [B.chest, upperBone, 1 - 0.55 * smooth(y - 0.04, y + 0.04, h)] : joint(y - upper, 0.045, upperBone, foreBone)(_x, h, 0)), 0.05, 20, shirted ? plaid : undefined)
    yield
    // A relaxed hand: palm in, fingers curled.
    const tone = look.gloves ? 0x7a5a35 : look.skin, kind = look.gloves ? 'leather' as const : 'skin' as const, fat = look.gloves ? 1.18 : f ? 0.9 : 1
    const wrist = y - upper - fore, own: Weigh = () => [handBone, handBone, 0]
    const place = (g: T.BufferGeometry, px: number, py: number, pz: number) => g.translate(x - s * px, wrist - py, pz)
    lump(kind, place(new T.SphereGeometry(1, 14, 12).scale(0.019 * fat, 0.052, 0.042 * fat), 0, 0.055, 0.004), tone, own)
    lump(kind, place(new T.CylinderGeometry(0.026 * fat, 0.024 * fat, 0.06, 12), 0, 0.005, 0), tone, own)
    for (let i = 0; i < 4; i++) {
      const z = (1.5 - i) * 0.019 * fat, r = (0.0088 - 0.0007 * i) * fat, l = [0.034, 0.038, 0.035, 0.028][i]
      lump(kind, place(new T.CapsuleGeometry(r, l, 3, 8).rotateZ(-s * 0.32), 0.006, 0.108, z), tone, own)
      lump(kind, place(new T.CapsuleGeometry(r * 0.92, l * 0.75, 3, 8).rotateZ(-s * 1.0), 0.024, 0.138 + (l - 0.034) * 1.2, z), tone, own)
    }
    lump(kind, place(new T.CapsuleGeometry(0.0105 * fat, 0.04, 3, 8).rotateX(-0.55).rotateZ(-s * 0.3), 0.012, 0.062, 0.043 * fat), tone, own)
  }

  // ── Neck and head. ──
  piece('skin', look.skin, stations([[0, 0.05, 0.052, 0, -0.004], [0.08, f ? 0.047 : 0.055, 0.055, 0, 0.002], [0.13, 0.05, 0.055, 0, 0.008]], 0.02), rising, [0, 1.42, 0],
    (_x, y) => [B.neck, B.head, smooth(at.neck - 0.02, at.neck + 0.05, y)], 0, 20)
  yield
  const skull = yield* sculpted(look)
  const wear = function* (kind: keyof Fabrics, list: Surface[]): Generator<void> {
    for (const s of list) {
      yield
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(s.positions, 3))
      g.setAttribute('normal', new T.Float32BufferAttribute(s.normals, 3))
      g.setAttribute('color', new T.Float32BufferAttribute(s.colors, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(s.positions.flatMap((_, i) => (i % 3 ? [] : [s.positions[i] * 9 + s.positions[i + 2] * 5, s.positions[i + 1] * 9])), 2))
      g.setIndex(s.index)
      add(kind, g.translate(0, at.head, 0), () => [B.head, B.head, 0])
    }
  }
  yield* wear('skin', skull.skin)
  yield* wear('cloth', skull.hair)
  yield* wear('cloth', skull.cloth)
  plain.dispose()
  yield

  // Loose pieces into one mesh with a draw for each material, one attribute at a time.
  const all = [parts.cloth, parts.leather, parts.skin], list = all.flat()
  const count = list.reduce((n, g) => n + g.attributes.position.count, 0)
  const whole = new T.BufferGeometry()
  for (const [name, size, kind] of [['position', 3, Float32Array], ['normal', 3, Float32Array], ['uv', 2, Float32Array], ['color', 3, Float32Array],
    ['skinIndex', 4, Uint16Array], ['skinWeight', 4, Float32Array]] as const) {
    const data = new kind(count * size)
    let o = 0
    for (const g of list) {
      data.set(g.attributes[name].array, o)
      o += g.attributes[name].array.length
    }
    whole.setAttribute(name, new T.BufferAttribute(data, size))
    yield
  }
  const index = new Uint32Array(list.reduce((n, g) => n + g.index!.count, 0))
  let from = 0, base = 0
  all.forEach((set, m) => {
    const start = from
    for (const g of set) {
      const own = g.index!.array
      for (let i = 0; i < own.length; i++) index[from++] = base + own[i]
      base += g.attributes.position.count
    }
    whole.addGroup(start, from - start, m)
  })
  whole.setIndex(new T.BufferAttribute(index, 1))
  for (const g of list) g.dispose()
  return whole
}

export interface Pose {
  feet: readonly Foot[] // in the world
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  chair: boolean // in the airplane, not on their feet
  down: number // 0 standing to 1 sitting on the ground
  time: number
  phase: number // so a crowd doesn't breathe together
  headYaw: number // from straight ahead, already limited to what a neck does
  headPitch: number
  limp: number
  hold: number // an arm nursed against the chest, 0 to 1
}

const up = new T.Vector3(0, 1, 0)
const turnOf = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
export class Body {
  readonly mesh: T.SkinnedMesh
  readonly mouth = new T.Vector3() // in the world, after the last pose
  private readonly bone: T.Bone[] = []
  private readonly size: number
  private readonly bind: T.Vector3[]
  private readonly shoulder: number
  private readonly rig = new T.Group()
  // Scratch, so posing never allocates.
  private readonly v = Array.from({ length: 8 }, () => new T.Vector3())
  private readonly m = new T.Matrix4()
  private readonly q = new T.Quaternion()
  private readonly e = new T.Euler()
  private readonly balls = [new T.Vector3(), new T.Vector3()]
  private readonly ankles = [new T.Vector3(), new T.Vector3()]

  /** Makes a body a little at a time. Run it to the end to have one now. */
  static *sew(look: Look, cloth: Fabrics): Generator<void, Body> {
    return new Body(look, cloth, yield* tailor(look))
  }
  static now(look: Look, cloth: Fabrics) {
    const work = Body.sew(look, cloth)
    for (;;) {
      const r = work.next()
      if (r.done) return r.value
    }
  }

  private constructor(look: Look, cloth: Fabrics, geometry: T.BufferGeometry) {
    this.size = look.height / tall
    const w = look.sex === 'f' ? 0.93 : 1
    const sx = (this.shoulder = across.shoulder * w * (0.6 + 0.4 * look.build)), sy = at.shoulder
    this.bind = []
    const set = (b: B, x: number, y: number, z = 0) => (this.bind[b] = new T.Vector3(x, y, z))
    set(B.hips, 0, at.hip)
    set(B.spine, 0, at.waist)
    set(B.chest, 0, at.chest)
    set(B.neck, 0, 1.44)
    set(B.head, 0, at.neck)
    for (const s of [-1, 1]) {
      const i = s < 0 ? 0 : 1
      set(B.thighL + i, s * across.hip, at.hip)
      set(B.shinL + i, s * across.hip, at.knee)
      set(B.footL + i, s * across.hip, at.ankle)
      set(B.upperL + i, s * sx, sy)
      set(B.foreL + i, s * sx, sy - upper)
      set(B.handL + i, s * sx, sy - upper - fore)
    }
    for (let i = 0; i < bones; i++) {
      const b = new T.Bone()
      this.bone.push(b)
      this.rig.add(b)
    }
    this.mesh = new T.SkinnedMesh(geometry, [cloth.cloth, cloth.leather, cloth.skin])
    this.mesh.name = 'person'
    this.mesh.bindMode = T.DetachedBindMode
    this.mesh.bind(new T.Skeleton(this.bone, this.bind.map((p) => new T.Matrix4().makeTranslation(-p.x, -p.y, -p.z))), new T.Matrix4())
    this.mesh.scale.setScalar(this.size)
    this.mesh.castShadow = this.mesh.receiveShadow = true
    this.mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.95, 0), 1.35)
    // The use dot tests a simple upright shape, not every stitch.
    const box = new T.Box3(), inverse = new T.Matrix4(), ray = new T.Ray(), hit = new T.Vector3()
    this.mesh.raycast = (caster, hits) => {
      ray.copy(caster.ray).applyMatrix4(inverse.copy(this.mesh.matrixWorld).invert())
      box.min.set(-0.3, 0, -0.3)
      box.max.set(0.3, tall, 0.3)
      if (!ray.intersectBox(box, hit)) return
      hit.applyMatrix4(this.mesh.matrixWorld)
      const distance = hit.distanceTo(caster.ray.origin)
      if (distance >= caster.near && distance <= caster.far) hits.push({ distance, point: hit.clone(), object: this.mesh })
    }
  }

  // A limb from one joint to the next. `front` is the way its forward side faces.
  private limb(b: B, from: T.Vector3, to: T.Vector3, front: T.Vector3) {
    const [, , , , , x, y, z] = this.v
    y.subVectors(from, to).normalize()
    z.copy(front).addScaledVector(y, -front.dot(y)).normalize()
    x.crossVectors(y, z)
    this.bone[b].position.copy(from)
    this.bone[b].quaternion.setFromRotationMatrix(this.m.makeBasis(x, y, z))
  }
  // The middle joint of two bones, bent toward `pole`.
  private bend(from: T.Vector3, to: T.Vector3, a: number, b: number, pole: T.Vector3, out: T.Vector3) {
    const [, , , , , , , z] = this.v
    const d = Math.min(from.distanceTo(to), (a + b) * straight)
    z.subVectors(to, from).normalize()
    const along = (a * a - b * b + d * d) / (2 * d), out2 = Math.sqrt(Math.max(0, a * a - along * along))
    out.copy(pole).addScaledVector(z, -pole.dot(z)).normalize().multiplyScalar(out2).addScaledVector(z, along).add(from)
    return out
  }

  pose(p: Pose) {
    const { bone, bind, v, q, e, balls, ankles } = this
    const [hipAt, kneeAt, front, tmp] = v
    const k = 1 / this.size, s = Math.sin(p.yaw), c = Math.cos(p.yaw)
    const sit = p.chair ? 1 : smooth(0, 1, p.down), up1 = 1 - sit
    const breath = Math.sin(p.time * 1.55 + p.phase), rest = clamp(1 - p.speed / 0.5)
    const sway = up1 * (rest * 0.022 * Math.sin(p.time * 0.31 + p.phase * 3) + rest * 0.008 * Math.sin(p.time * 0.83 + p.phase))
    // Where the feet are in the body's own space, and the ankles above them as the heels come up.
    let stride = 0
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1
      const b = balls[i], a = ankles[i], foot = bone[B.footL + i]
      let yaw = 0, roll = 0
      if (!p.chair) {
        const f = p.feet[i], dx = (f.x - p.x) * k, dz = (f.z - p.z) * k
        b.set(dx * c - dz * s, (f.y - p.y + f.lift) * k, dx * s + dz * c)
        yaw = turnOf(f.yaw - p.yaw) * up1
        roll = f.roll * up1
        stride += side * b.z * up1
      }
      if (sit) b.lerp(tmp.set(side * 0.115, b.y, (p.chair ? 0.46 : i ? 0.62 : 0.5) + ball), sit)
      foot.quaternion.setFromEuler(e.set(roll, yaw + side * 0.09, 0, 'YXZ'))
      a.set(0, at.ankle, -ball).applyQuaternion(foot.quaternion).add(b)
      foot.position.copy(a)
    }
    // The hips ride as high as both legs allow, so no planted foot is ever stretched for.
    let hips = at.hip - 0.012 - 0.03 * p.limp
    const lead = up1 * clamp(p.speed / 2.3) * 0.02
    const shift = sway + up1 * -p.limp * 0.02
    for (let i = 0; i < 2; i++) {
      const a = ankles[i], dx = a.x - ((i ? 1 : -1) * across.hip + shift), dz = a.z - lead
      const r = (thigh + shin) * straight
      hips = Math.min(hips, a.y + Math.sqrt(Math.max(0.09, r * r - dx * dx - dz * dz)))
    }
    hips += ((p.chair ? 0.42 : 0.1) - hips) * sit
    const twist = up1 * clamp(stride * 0.22, -0.16, 0.16)
    const lean = up1 * (0.02 + clamp(p.speed / 2.3) * 0.07 + 0.05 * p.limp) + sit * (p.chair ? -0.12 : 0.12) + 0.5 * sit * up1
    const tilt = -shift * 1.6 + 0.05 * p.limp
    const spine = (b: B, below: B, pitch: number, yaw: number, roll: number) => {
      tmp.subVectors(bind[b], bind[below]).applyQuaternion(bone[below].quaternion)
      bone[b].position.copy(bone[below].position).add(tmp)
      bone[b].quaternion.setFromEuler(e.set(pitch, yaw, roll, 'YXZ'))
    }
    bone[B.hips].position.set(shift, hips, lead)
    bone[B.hips].quaternion.setFromEuler(e.set(-0.18 * sit, -twist * 0.6, tilt * 0.5, 'YXZ'))
    spine(B.spine, B.hips, lean * 0.6, -twist * 0.2, 0)
    spine(B.chest, B.spine, lean + 0.006 * breath, twist, -tilt * 0.3)
    bone[B.chest].scale.set(1 + 0.004 * breath, 1, 1 + 0.013 * breath)
    spine(B.neck, B.chest, lean * 0.6 + 0.08, twist * 0.4 + p.headYaw * 0.35, 0)
    spine(B.head, B.neck, p.headPitch, p.headYaw, p.headYaw * 0.04)

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1
      tmp.set(side * across.hip, 0, 0).applyQuaternion(bone[B.hips].quaternion)
      hipAt.copy(bone[B.hips].position).add(tmp)
      // Knees go the way the toes point.
      front.set(side * (0.06 + 0.06 * sit), 0.05 + 0.75 * sit, 1).applyQuaternion(q.setFromAxisAngle(up, up1 * turnOf(p.feet[i].yaw - p.yaw) * 0.6))
      this.bend(hipAt, ankles[i], thigh, shin, front, kneeAt)
      this.limb(B.thighL + i, hipAt, kneeAt, front)
      this.limb(B.shinL + i, kneeAt, ankles[i], front)
    }

    const chest = bone[B.chest]
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1
      const [shoulderAt, elbowAt, pole, wristAt, dir] = v
      const swing = up1 * clamp(-balls[i].z + 0.1, -0.5, 0.5) * clamp(p.speed / 0.6) * (1 - 0.5 * p.limp)
      shoulderAt.set(side * this.shoulder, at.shoulder - bind[B.chest].y + 0.004 * breath, 0).applyQuaternion(chest.quaternion).add(chest.position)
      {
        // Hanging, swinging against the leg on the same side, the elbow bending as it comes through.
        const a = swing * 1.15 + 0.03 * Math.sin(p.time * 0.7 + p.phase + i) * rest
        const reach = (upper + fore) * (0.985 - 0.035 * clamp(p.speed / 1.4) - 0.06 * Math.max(0, a))
        dir.set(side * 0.1, -Math.cos(a), Math.sin(a) + 0.09).normalize().applyQuaternion(q.setFromAxisAngle(up, twist))
        wristAt.copy(shoulderAt).addScaledVector(dir, reach)
        // Sitting, hands rest on the knees.
        if (sit) wristAt.lerp(dir.set(side * 0.13, p.chair ? hips + 0.16 : 0.42, p.chair ? 0.3 : 0.27), sit)
      }
      if (!i && p.hold) {
        dir.set(0.07, -0.02, 0.21).applyQuaternion(chest.quaternion).add(chest.position)
        wristAt.lerp(dir, p.hold)
      } else if (i && p.hold) {
        dir.set(0.02, -0.09, 0.24).applyQuaternion(chest.quaternion).add(chest.position)
        wristAt.lerp(dir, p.hold * 0.9)
      }
      const far = (upper + fore) * straight, away = wristAt.distanceTo(shoulderAt)
      if (away > far) wristAt.sub(shoulderAt).multiplyScalar(far / away).add(shoulderAt)
      pole.set(side * (0.35 + 0.5 * p.hold), -0.2, -1).applyQuaternion(chest.quaternion)
      this.bend(shoulderAt, wristAt, upper, fore, pole, elbowAt)
      pole.set(0, 0, 1).applyQuaternion(chest.quaternion) // sleeves keep their front to the front
      pole.y += 0.8 * Math.max(sit, p.hold)
      this.limb(B.upperL + i, shoulderAt, elbowAt, pole)
      this.limb(B.foreL + i, elbowAt, wristAt, pole)
      bone[B.handL + i].position.copy(wristAt)
      bone[B.handL + i].quaternion.copy(bone[B.foreL + i].quaternion)
    }
    this.rig.updateMatrixWorld(true)
    this.mouth.set(0, 0.04, 0.1).applyQuaternion(bone[B.head].quaternion).add(bone[B.head].position)
  }

  /** The planted point of a foot in the body's own space, from the bones themselves. */
  ball(i: 0 | 1, out: T.Vector3) {
    return out.set(0, -at.ankle, ball).applyQuaternion(this.bone[B.footL + i].quaternion).add(this.bone[B.footL + i].position)
  }
  /** How far a shin ends from its foot: zero unless a leg was asked to stretch. */
  gap(i: 0 | 1, out: T.Vector3) {
    out.set(0, -shin, 0).applyQuaternion(this.bone[B.shinL + i].quaternion).add(this.bone[B.shinL + i].position)
    return out.distanceTo(this.bone[B.footL + i].position)
  }
  /** Eye height, for whoever wants to look back. */
  get eye() {
    return this.size * (at.head + 0.01)
  }
  dispose() {
    this.mesh.removeFromParent()
    this.mesh.skeleton.dispose()
    this.mesh.geometry.dispose()
  }
}
