import * as T from 'three'
import { loft, type Point } from '../airframe/skin'
import { clamp, random, smooth } from '../land'
import { bake, mesh } from '../shapes'
import { wearField } from './finishes'

// Cut pieces share one finish per joint. The dye, rubbed edges and occlusion
// in the folds are baked into the vertex colours before the pieces are joined.
export function finish(woven: boolean) {
  const n = woven ? 256 : 128
  const rng = random(woven ? 933 : 349)
  const patches = wearField(rng, 5, 4), grain = wearField(rng, woven ? 64 : 24, woven ? 9 : 32)
  const height = new Float32Array(n * n)
  const pixels = new Uint8Array(n * n * 4)
  const normals = new Uint8Array(pixels.length)
  const at = (x: number, y: number) => height[(y & (n - 1)) * n + (x & (n - 1))]
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n, fibre = grain(u, v)
      const wear = smooth(-0.24, 0.44, patches(u, v) + 0.65 * fibre)
      const grit = rng() - 0.5
      // Long slubs interrupt the twill, one yarn to three texels. On boot leather the
      // low channels between pebbles hold dirt even where the tops rub flat.
      const tooth = woven
        ? 0.34 * Math.cos((x + y) * Math.PI / 4 + fibre) + 0.2 * Math.cos(y * Math.PI / 2) + 0.9 * Math.max(0, fibre - 0.15)
        : 0.26 - 0.76 * (1 - smooth(0, 0.15, Math.abs(fibre + grit * 0.12)))
      const relief = (grit * 0.68 + tooth) * (1 - (woven ? 0.22 : 0.58) * wear)
      height[y * n + x] = relief
      // A linear multiplier for both dye and roughness. Oil darkens and
      // smooths leather while exposed cloth fades to a lighter nap.
      const l = Math.round((woven ? 209 + 13 * wear : 233 - 39 * wear) + relief * (woven ? 38 : 30))
      pixels.set([l, l, l, 255], 4 * (y * n + x))
    }
  const v = new T.Vector3()
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = 4 * (y * n + x)
      v.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 3.8).normalize()
      normals.set([128 + 127 * v.x, 128 + 127 * v.y, 128 + 127 * v.z, 255], k)
    }
  function tile(data: Uint8Array) {
    const t = new T.DataTexture(data, n, n)
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const map = tile(pixels)
  const m = new T.MeshStandardMaterial({
    vertexColors: true, map, normalMap: tile(normals), roughnessMap: map, roughness: woven ? 1 : 0.69,
  })
  if (woven) {
    m.userData.tile = 0.08
    topstitched(m)
  }
  return m
}

// Two rows of waxed thread along a seam. `seam` holds the distance across the seam and along it,
// and how far each row stands from its middle, all in mm. Cloth without one has none.
function topstitched(m: T.MeshStandardMaterial) {
  m.customProgramCacheKey = () => 'topstitch'
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 seam;\nvarying vec3 vSeam;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvSeam = seam;')
    shader.fragmentShader = 'varying vec3 vSeam;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if(vSeam.z > .05){
        float off = abs(abs(vSeam.x)-vSeam.z), pixel = max(fwidth(vSeam.x),.05);
        float row = 1.-smoothstep(.36-.5*pixel,.36+.5*pixel+.2,off);
        float run = abs(fract(vSeam.y/3.4)-.5)*3.4, blur = max(fwidth(vSeam.y),.05);
        float thread = row*smoothstep(.35-.5*blur,.35+.5*blur+.15,run);
        // Each stitch pulls the cloth down round it.
        diffuseColor.rgb *= 1.-.3*smoothstep(1.9,.3,off)*(1.-thread);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.4,.25,.09),.8*thread);
      }
    `)
  }
}

/** Another of the same cloth. A material that dresses both plain and skinned meshes would swap programs every frame. */
export function bolt(cloth: T.MeshStandardMaterial) {
  const m = cloth.clone()
  if (m.userData.tile) topstitched(m)
  return m
}

export function dye(part: T.Mesh, color: number, shade?: (i: number) => number) {
  const c = new T.Color(color)
  const count = part.geometry.attributes.position.count
  const data = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const s = shade?.(i) ?? 1
    data[3 * i] = c.r * s
    data[3 * i + 1] = c.g * s
    data[3 * i + 2] = c.b * s
  }
  part.geometry.setAttribute('color', new T.BufferAttribute(data, 3))
  return part
}

// The duplicate column keeps the UV cut but should share its lighting.
export function joinNormals(g: T.BufferGeometry, sides: number, n = new T.Vector3(), other = new T.Vector3()) {
  const normals = g.attributes.normal
  for (let i = 0; i < normals.count; i += sides + 1) {
    n.fromBufferAttribute(normals, i).add(other.fromBufferAttribute(normals, i + sides)).normalize()
    normals.setXYZ(i, n.x, n.y, n.z)
    normals.setXYZ(i + sides, n.x, n.y, n.z)
  }
}

// Cloth does not ripple evenly. A fold starts somewhere, runs a short way round the limb on a
// slant and dies out, with a hollow on either side of it. About -1 to 1.5 at `z` metres along and `a` around.
const pitch = 0.036
export const fold = (() => {
  const rng = random(61)
  const folds = Array.from({ length: 128 }, (_, k) => ({
    at: rng(), around: (k % 2 + 0.7 * rng()) * Math.PI, lean: (rng() - 0.5) * 0.05,
    reach: 0.6 + 0.8 * rng(), width: 0.009 + 0.007 * rng(), rise: 0.55 + 0.75 * rng(),
  }))
  return (z: number, a: number) => {
    const band = Math.floor(z / pitch)
    let sum = 0
    for (let b = band - 1; b <= band + 1; b++) for (let k = 0; k < 2; k++) {
      const f = folds[((2 * b + k) % 128 + 128) % 128]
      let d = (a - f.around) % (2 * Math.PI)
      if (d > Math.PI) d -= 2 * Math.PI
      else if (d < -Math.PI) d += 2 * Math.PI
      const x = ((z - (b + f.at) * pitch - f.lean * d) / f.width) ** 2, run = d / f.reach
      if (x < 6) sum += f.rise * (1 - 1.7 * x) * Math.exp(-x - run * run)
    }
    return sum
  }
})()

// Stations down -Z. A seam follows the outside of the pattern, and extra
// fabric gathers on the inside of the bend. Gather scales the folds where
// cloth stacks against something, as a sleeve does above the cuff. Taut
// draws the +Y face flat and pale over a bent knee or under the lap board,
// and pushes its slack into deeper folds on the -Y face.
export type Ring = [distance: number, width: number, depth: number, x?: number, y?: number, gather?: number, taut?: number]
export function cut(parent: T.Group, m: T.Material, color: number, rings: Ring[], pleat = 0, sides = 24) {
  const shade: number[] = []
  const tile = m.userData.tile as number | undefined
  const girth = Math.PI * Math.max(...rings.map(([, w, h]) => w + h))
  const repeats = tile ? Math.max(1, Math.round(girth / tile)) : 4
  const part = loft(parent, m, rings.length, sides + 1, (i, j) => {
    const [z, w, h, x = 0, y = 0, gather = 1, taut = 0] = rings[i]
    const a = j * Math.PI * 2 / sides
    const s = Math.sin(a), outside = Math.max(0, s), inside = Math.max(0, -s)
    const wrinkle = pleat && fold(z, a)
    const depth = pleat * gather * (1 - taut * outside + 0.9 * taut * inside)
    const r = 1 + depth * wrinkle
    // Lower the crown and square its shoulders, so the stretched face reads as a plane.
    const lift = s > 0 ? s ** (1 - 0.3 * taut) * (1 - 0.14 * taut) : s
    const tone = 0.86 + depth * 3.1 * wrinkle + taut * (0.2 * outside * outside - 0.1 * inside)
    shade.push(Math.min(1.25, Math.max(0.35, tone)) * (j === sides / 2 && pleat ? 0.75 : 1))
    return [x + w * r * Math.cos(a), y + h * r * lift, -z, j * repeats / sides, z / (tile ?? 0.1)]
  })
  joinNormals(part.geometry, sides)
  return dye(part, color, i => shade[i])
}

type Trio = [root: T.Vector3, upper: T.Vector3, lower: T.Vector3]
const turn = new T.Quaternion(), slide = new T.Matrix4(), stretch = new T.Matrix4(), across = new T.Vector3()
/** The move that takes a bone lying from `a` along `rest` to where it now lies from `c` to `d`, turned by `out`'s rotation. */
function carry(out: T.Matrix4, a: T.Vector3, length: number, c: T.Vector3, d: T.Vector3, rest: T.Vector3) {
  const k = c.distanceTo(d) / length - 1, { x, y, z } = rest
  stretch.set(1 + k * x * x, k * x * y, k * x * z, 0, k * x * y, 1 + k * y * y, k * y * z, 0, k * x * z, k * y * z, 1 + k * z * z, 0, 0, 0, 0, 1)
  return out.setPosition(c).multiply(stretch).multiply(slide.makeTranslation(-a.x, -a.y, -a.z))
}
const wrung = 6 // places along the upper bone that turn by themselves
/** A bone's own axes, with the pin of its hinge square to it. */
function hinged(out: T.Matrix4, along: T.Vector3, pin: T.Vector3) {
  return out.makeBasis(along, pin, across.crossVectors(along, pin))
}

export interface Tailoring {
  color: number
  /** Which way the fabric's top faces where it leaves the body. */
  up: T.Vector3
  /** Where the outseam runs, as an angle from the side toward the top. */
  seam: number
  pleat: number
  /** The cloth `s` metres along, given how far along both joints and the end are. Gather and taut as for `cut`; `cuff` is mm from the middle of one. */
  shape: (s: number, joints: [number, number, number]) => { r: number; gather?: number; taut?: number; cuff?: number }
  /** How far the dye has gone, 0 to 1. */
  faded?: (s: number, a: number, joints: [number, number, number]) => number
  /** Stations past the evenly spaced ones, as metres short of the end. */
  hem: number[]
}
const easy = 1.1 // radians a joint is bent as the cloth is cut
/** The same limb with its joint eased, if it is bent further than cloth can be laid round without turning inside out. */
function eased([a, b, c]: Trio): Trio {
  const upper = b.clone().sub(a).normalize(), lower = c.clone().sub(b), over = easy - upper.angleTo(lower)
  if (over < 0) lower.applyAxisAngle(upper.clone().cross(lower).normalize(), over)
  return [a.clone(), b.clone(), lower.add(b)]
}
/**
 * A sleeve or a trouser leg in one piece, cut to a body at rest from `stub` inside the coat through
 * a shoulder and an elbow to the wrist, or the same for a leg. It then bends with the bones, on the graphics card.
 */
export function limb(m: T.MeshStandardMaterial, stub: T.Vector3, worn: Trio, tailor: Tailoring, columns = 32) {
  const rest = eased(worn)
  const points = [stub, ...rest], dirs = [0, 1, 2].map(i => points[i + 1].clone().sub(points[i]).normalize())
  const along = [0]
  for (let i = 0; i < 3; i++) along.push(along[i] + points[i + 1].distanceTo(points[i]))
  const joints = along.slice(1) as [number, number, number], end = joints[2]
  const stations: number[] = []
  const last = end - tailor.hem[0], count = Math.round(last / 0.0098)
  for (let i = 0; i < count; i++) stations.push(last * i / count)
  for (const h of tailor.hem) stations.push(end - h)

  // A felled seam stands a millimetre proud. The cloth is cut on the far side of it, where nobody looks.
  const girth = 2 * Math.PI * Math.max(...stations.map(s => tailor.shape(s, joints).r)), tile = m.userData.tile ?? 0.1
  const lap: [mm: number, rise: number][] = [[-10, 0], [-6.6, 0], [-6, 1.3], [-0.6, 1.1], [0.4, 0]]
  const angles: { a: number; mm?: number; rise: number }[] = []
  for (let j = 0; j <= columns; j++) {
    const off = (j / columns - 0.5) * 2 * Math.PI
    if (Math.abs(off) > 0.25) angles.push({ a: off, rise: 0 })
    else if (j === columns / 2) for (const [mm, rise] of lap) angles.push({ a: 0, mm, rise })
  }
  const stride = angles.length
  const pos: number[] = [], uv: number[] = [], color: number[] = [], seam: number[] = [], bones: number[] = [], weight: number[] = [], index: number[] = []
  const p = new T.Vector3(), t = new T.Vector3(), up = tailor.up.clone(), side = new T.Vector3(), before = dirs[0].clone(), q = new T.Quaternion()
  const bends = [0, 1].map(k => dirs[k + 1].clone().sub(dirs[k]))
  const cloth = new T.Color(tailor.color), pale = cloth.clone().lerp(new T.Color(0x9fabb4), 0.34), shade = new T.Color()
  up.addScaledVector(before, -up.dot(before)).normalize()
  stations.forEach((s, i) => {
    const bone = s < joints[0] ? 0 : s < joints[1] ? 1 : 2
    p.copy(points[bone]).addScaledVector(t.copy(dirs[bone]), s - along[bone])
    let lower = +(bone === 2)
    for (let k = 0; k < 2; k++) {
      const soft = 0.052, x = (s - joints[k] + soft) / (2 * soft)
      if (x <= 0 || x >= 1) continue
      const corner = points[k + 1], a = corner.clone().addScaledVector(dirs[k], -soft), b = corner.clone().addScaledVector(dirs[k + 1], soft)
      p.copy(a).multiplyScalar((1 - x) ** 2).addScaledVector(corner, 2 * x * (1 - x)).addScaledVector(b, x * x)
      t.copy(dirs[k]).lerp(dirs[k + 1], x).normalize()
      // It goes over to the lower bone as fast as it turns, so that straightened out no fold is left lying over the next.
      if (k) lower = t.angleTo(dirs[1]) / (dirs[2].angleTo(dirs[1]) || 1)
    }
    up.applyQuaternion(q.setFromUnitVectors(before, t))
    before.copy(t)
    side.crossVectors(t, up)
    const { r, gather = 1, taut = 0, cuff } = tailor.shape(s, joints)
    const upper = smooth(joints[0] - 0.02, joints[0] + 0.1, s)
    const turned = (wrung - 1) * clamp((s - joints[0]) / (joints[1] - 0.05 - joints[0])), place = Math.min(wrung - 2, Math.floor(turned)), share = turned - place
    for (const [j, { a: off, mm, rise }] of angles.entries()) {
      const a = tailor.seam + off + (mm ?? 0) / 1000 / r, cos = Math.cos(a), sin = Math.sin(a)
      const outside = Math.max(0, sin)
      let depth = tailor.pleat * gather * (1 - taut * outside + 0.6 * taut * Math.max(0, -sin)) * (cuff === undefined ? 1 : 0.25)
      let crush = 0, drawn = 0
      for (let k = 0; k < 2; k++) {
        const bent = bends[k].length()
        if (bent < 0.2) continue
        const inner = (cos * bends[k].dot(side) + sin * bends[k].dot(up)) / bent, near = Math.exp(-(((s - joints[k]) / 0.05) ** 2)) * Math.min(1, bent)
        // The bend stacks the cloth inside it in tight rolls and draws the outside smooth.
        crush += near * Math.max(0, inner) ** 1.5 * (2 * Math.abs(Math.sin((s - joints[k]) * Math.PI / 0.026 + 0.5 * Math.sin(3 * a))) - 1.25)
        drawn = Math.max(drawn, near * Math.max(0, -inner))
      }
      depth *= 1 - 0.75 * drawn
      const wave = depth * fold(s, a) + 0.075 * crush
      const height = r * (1 + wave) + (cuff === undefined ? rise * 0.001 : 0)
      const lift = sin > 0 ? sin ** (1 - 0.3 * taut) * (1 - 0.14 * taut) : sin
      pos.push(p.x + (side.x * cos + up.x * lift) * height, p.y + (side.y * cos + up.y * lift) * height, p.z + (side.z * cos + up.z * lift) * height)
      uv.push((off + (mm ?? 0) / 1000 / r + Math.PI) / (2 * Math.PI) * Math.round(girth / tile), s / tile)
      const fade = Math.min(1, (tailor.faded?.(s, a, joints) ?? 0) * (0.75 + 5 * wave) + 0.35 * drawn)
      shade.copy(cloth).lerp(pale, Math.max(0, fade)).multiplyScalar(Math.min(1.2, Math.max(0.3, 0.9 + 3.2 * wave)) * (mm === -6.6 || mm === 0.4 ? 0.66 : 1) * (cuff === undefined ? 1 : 0.68))
      color.push(shade.r, shade.g, shade.b)
      // Round a cuff the rows run the other way.
      if (cuff !== undefined) seam.push(cuff, a * r * 1000, 14)
      else seam.push((off * r) * 1000 + (mm ?? 0) + 3.3, s * 1000, 1.9)
      bones.push(0, 1 + place, 2 + place, 1 + wrung)
      weight.push(1 - upper, upper * (1 - lower) * (1 - share), upper * (1 - lower) * share, upper * lower)
      const k = i * stride + j
      if (i && j) index.push(k - stride - 1, k - 1, k, k - stride - 1, k, k - stride)
    }
  })
  const g = new T.BufferGeometry()
  const attribute = (name: string, data: number[], n: number) => g.setAttribute(name, new T.Float32BufferAttribute(data, n))
  attribute('position', pos, 3)
  attribute('uv', uv, 2)
  attribute('color', color, 3)
  attribute('seam', seam, 3)
  attribute('skinWeight', weight, 4)
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(bones, 4))
  g.setIndex(index)
  g.computeVertexNormals()
  joinNormals(g, stride - 1)
  const part = new T.SkinnedMesh(g, m)
  // Posed within the airplane, where a millimetre is still a millimetre twenty kilometres from home.
  const skeleton = new T.Skeleton(Array.from({ length: wrung + 2 }, () => new T.Bone()))
  skeleton.update = () => {}
  part.bindMode = 'detached'
  part.bind(skeleton, new T.Matrix4())
  part.frustumCulled = false
  part.receiveShadow = true
  part.userData.pilot = true
  part.userData.joints = rest
  g.addEventListener('dispose', () => skeleton.dispose())
  // The body, the upper bone from its root to its hinge, and the lower one. A hinge turns both its bones about one pin,
  // and the twist that asks of the upper one is spread along it, since cloth wrung in one place pinches shut.
  const moves = skeleton.bones.map(() => new T.Matrix4())
  const [a0, b0, c0] = rest, long = [a0.distanceTo(b0), b0.distanceTo(c0)]
  const pin = new T.Vector3().crossVectors(dirs[1], dirs[2]).normalize(), nowPin = new T.Vector3(), led = new T.Vector3()
  const upperNow = new T.Vector3(), lowerNow = new T.Vector3(), lowerCut = hinged(new T.Matrix4(), dirs[2], pin).transpose()
  const swing = new T.Quaternion(), body = new T.Quaternion()
  let twisted = 0
  function pose(root: T.Matrix4, a: T.Vector3, b: T.Vector3, c: T.Vector3) {
    upperNow.subVectors(b, a).normalize()
    lowerNow.subVectors(c, b).normalize()
    moves[0].copy(root)
    body.setFromRotationMatrix(root)
    swing.setFromUnitVectors(led.copy(dirs[1]).applyQuaternion(body), upperNow).multiply(body)
    led.copy(pin).applyQuaternion(swing)
    nowPin.crossVectors(upperNow, lowerNow)
    if (nowPin.lengthSq() < 1e-6) nowPin.copy(led).addScaledVector(lowerNow, -led.dot(lowerNow)) // dead straight
    nowPin.normalize()
    let twist = Math.atan2(across.crossVectors(led, nowPin).dot(upperNow), led.dot(nowPin))
    // Past half a turn it goes on the way it was going, or the whole sleeve would flick round.
    const onward = twist - Math.sign(twist) * 2 * Math.PI
    if (Math.abs(onward - twisted) < Math.abs(twist - twisted) && Math.abs(onward) < 4) twist = onward
    twisted = twist
    for (let i = 0; i < wrung; i++) {
      moves[i + 1].makeRotationFromQuaternion(turn.setFromAxisAngle(upperNow, twist * i / (wrung - 1)).multiply(swing))
      carry(moves[i + 1], a0, long[0], a, b, dirs[1])
    }
    carry(hinged(moves[wrung + 1], lowerNow, nowPin).multiply(lowerCut), b0, long[1], b, c, dirs[2])
    moves.forEach((move, i) => skeleton.bones[i].matrixWorld.copy(move).toArray(skeleton.boneMatrices!, 16 * i))
    if (skeleton.boneTexture) skeleton.boneTexture.needsUpdate = true
  }
  pose(moves[0].clone(), a0, b0, c0)
  return { part, pose }
}

export function piping(parent: T.Group, m: T.Material, color: number, points: Point[], radius = 0.001) {
  const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)))
  return dye(mesh(parent, new T.TubeGeometry(path, points.length * 2, radius, 5), m), color)
}

/** Sew rows of thread `half` mm either side of a line. `at` gives a vertex's distance across it and along it, mm. */
export function stitch(part: T.Mesh, half: number, at: (i: number) => [across: number, along: number]) {
  if (!(part.material as T.Material).userData.tile) return part
  const seam: number[] = []
  for (let i = 0; i < part.geometry.attributes.position.count; i++) seam.push(...at(i), half)
  part.geometry.setAttribute('seam', new T.Float32BufferAttribute(seam, 3))
  return part
}

export function sew(root: T.Group) {
  root.traverse(o => {
    if (o instanceof T.Mesh && !o.geometry.attributes.seam) stitch(o, 0, () => [0, 0])
  })
  bake(root, true)
  root.traverse(o => {
    o.castShadow = false
    o.userData.pilot = true
  })
  return root
}

const forward = new T.Vector3(0, 0, -1)
export function span(part: T.Group, from: T.Vector3, to: T.Vector3, length: number, direction: T.Vector3) {
  part.position.copy(from)
  direction.subVectors(to, from)
  part.scale.z = direction.length() / length
  part.quaternion.setFromUnitVectors(forward, direction.normalize())
}
