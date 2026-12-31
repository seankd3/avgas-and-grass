import * as T from 'three'
import type { Plane } from '../flight'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { clamp, random, smooth } from '../land'
import { cloth } from './finish'
import { windshield } from './fuselage'
import { propeller as disc } from '../sim/gear'
import type { Dent, State } from '../sim/damage'

// What the damage looks like on N72AK (src/sim/damage holds what it is). Dents push the skin's
// own vertices in where something hit, buckling it into creased facets; the
// propeller's blades curl back from where they struck; torn fabric flaps in the slipstream and
// taped tears show their tape; a cracked windshield shows its cracks. The gear legs bend and fold
// in src/airframe/gear.ts. Aircraft axes are x right, y up, z aft: body axes (forward, up, right)
// map to (right, up, −forward).
const toModel = (b: readonly number[], out = new T.Vector3()) => out.set(b[2], b[1], -b[0])

// Silver cloth tape: a plastic face over a coarse scrim, ruckled where it was pulled on, its edges
// grey with the dirt they collect.
function ductTape() {
  const c = canvas(256, 128), rng = random(61)
  c.fillStyle = '#c3c5c5'
  c.fillRect(0, 0, 256, 128)
  for (let x = 0; x < 256; x += 4) {
    c.fillStyle = x % 8 ? '#7f838514' : '#ffffff16'
    c.fillRect(x, 0, 1.5, 128)
  }
  for (let y = 0; y < 128; y += 6) {
    c.fillStyle = '#7f838512'
    c.fillRect(0, y, 256, 1.5)
  }
  for (let i = 0; i < 26; i++) {
    const x = rng() * 256, y = rng() * 128, l = 10 + rng() * 40
    for (const [d, ink] of [[0, '#5d616466'], [1.6, '#ffffff70']] as const) {
      c.strokeStyle = ink
      c.lineWidth = 1.4
      c.beginPath()
      c.moveTo(x, y + d)
      c.quadraticCurveTo(x + rng() * 8, y + l * 0.5, x + (rng() - 0.5) * 14, y + l + d)
      c.stroke()
    }
  }
  for (const y of [0, 124]) {
    c.fillStyle = '#4a443a66'
    c.fillRect(0, y, 256, 4)
  }
  const map = texture(c)
  map.wrapS = T.RepeatWrapping
  return new T.MeshStandardMaterial({ map, roughness: 0.46, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 })
}

type Skin = {
  mesh: T.Mesh
  position: Float32Array // as built
  normal?: Float32Array
  box: T.Box3
}

export function damageView(root: T.Group, body: T.Group, m: Finishes) {
  const skins: Skin[] = []
  // Meshes the moving-parts batch drew copies of: tell it when their vertices move.
  const view = { batches: undefined as { reshape(mesh: T.Mesh): void; repose(): void } | undefined }
  const reshape = (mesh: T.Mesh) => view.batches?.reshape(mesh)
  // The fixed airframe is baked into a few big meshes by paint (and a shadow-caster copy).
  function collect() {
    skins.length = 0
    for (const o of body.children) {
      if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh) continue
      const g = o.geometry as T.BufferGeometry
      const position = g.getAttribute('position')
      if (!(position instanceof T.BufferAttribute) || position.itemSize !== 3) continue
      g.computeBoundingBox()
      skins.push({
        mesh: o,
        position: Float32Array.from(position.array as ArrayLike<number>),
        normal: g.getAttribute('normal') ? Float32Array.from(g.getAttribute('normal').array as ArrayLike<number>) : undefined,
        box: g.boundingBox!.clone(),
      })
    }
  }
  collect()

  // A crushed nose carries the propeller back with it.
  const blades = root.getObjectByName('Propeller blades')
  const hub = blades?.parent, hubRest = new T.Vector3()
  if (hub) hubRest.copy(hub.position)

  // How far a dent has moved a point of the skin as built. The skin goes in as a wide bowl, never
  // steeper than sheet can fold, and what the bowl gathers up buckles in and out across the push
  // in broad creased facets. It depends on the place alone, so parts that met still meet.
  const centre = new T.Vector3(),
    push = new T.Vector3(),
    v = new T.Vector3(),
    a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const spread = (d: Dent, depth: number) => Math.max(d.radius, 1.7 * depth)
  const crease = (t: number) => Math.asin(Math.sin(t)) / (Math.PI / 2)
  // The welded cage round the seats gives far less than the sheet and cloth outside it, and what is
  // bolted to the panel moves with the panel alone.
  const cage = new T.Box3(new T.Vector3(-0.42, -0.4, -0.95), new T.Vector3(0.42, 1.08, 1))
  const give = (x: number, y: number, z: number) => {
    const out = Math.hypot(Math.max(0, Math.abs(x) - cage.max.x), Math.max(0, cage.min.y - y, y - cage.max.y), Math.max(0, cage.min.z - z, z - cage.max.z))
    return out > 0.5 ? 1 : (0.3 + 0.7 * smooth(0, 0.5, out)) * (1 - fascia(x, y, z))
  }
  function crush(x: number, y: number, z: number, reach: number, depth: number, sign: number, out: T.Vector3) {
    const rx = x - centre.x, ry = y - centre.y, rz = z - centre.z
    const q = (rx * rx + ry * ry + rz * rz) / (reach * reach)
    if (depth <= 0 || q >= 1) return
    const share = give(x, y, z), w = share * (1 - q) ** 2
    const along = rx * push.x + ry * push.y + rz * push.z
    const sx = rx - along * push.x, sy = ry - along * push.y, sz = rz - along * push.z
    const folds = 0.6 * crease(x * 9 + z * 24 + y * 6) + 0.4 * crease(y * 31 - x * 23 + z * 15)
    const buckle = Math.min(0.055, 0.3 * depth) * share * (1 - q) * (folds - 0.3)
    const aside = (sign * buckle) / (Math.hypot(sx, sy, sz) + 0.1)
    const inward = sign * depth * w
    out.x += push.x * inward + sx * aside
    out.y += push.y * inward + sy * aside
    out.z += push.z * inward + sz * aside
  }
  // Deepen one dent from `was` to its depth now, creasing the triangles it moves to their own faces.
  function press(d: Dent, was: number) {
    toModel(d.at, centre)
    toModel(d.dir, push).normalize()
    const before = spread(d, was), after = spread(d, d.depth)
    const sphere = new T.Sphere(centre, after)
    if (hub) {
      crush(hubRest.x, hubRest.y, hubRest.z, after, d.depth, 1, hub.position)
      crush(hubRest.x, hubRest.y, hubRest.z, before, was, -1, hub.position)
    }
    for (const s of skins) {
      if (!s.box.intersectsSphere(sphere)) continue
      const g = s.mesh.geometry as T.BufferGeometry
      const pos = g.getAttribute('position') as T.BufferAttribute
      const arr = pos.array as Float32Array, rest = s.position
      const normals = g.getAttribute('normal') as T.BufferAttribute | undefined
      const moved = new Set<number>()
      for (let i = 0; i < pos.count; i++) {
        const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2]
        if ((x - centre.x) ** 2 + (y - centre.y) ** 2 + (z - centre.z) ** 2 >= after * after) continue
        v.set(0, 0, 0)
        crush(x, y, z, after, d.depth, 1, v)
        crush(x, y, z, before, was, -1, v)
        arr[i * 3] += v.x
        arr[i * 3 + 1] += v.y
        arr[i * 3 + 2] += v.z
        moved.add(i - (i % 3))
      }
      if (!moved.size) continue
      pos.needsUpdate = true
      if (normals && !g.index)
        for (const t of moved) {
          a.fromArray(arr, t * 3)
          b.fromArray(arr, t * 3 + 3)
          c.fromArray(arr, t * 3 + 6)
          v.subVectors(b, a).cross(c.sub(a)).normalize()
          // What was carried along whole keeps its own smooth shading.
          a.fromArray(rest, t * 3)
          b.fromArray(rest, t * 3 + 3).sub(a)
          c.fromArray(rest, t * 3 + 6).sub(a)
          if (v.dot(b.cross(c).normalize()) > 0.985) continue
          for (let j = 0; j < 3; j++) normals.setXYZ(t + j, v.x, v.y, v.z)
        }
      if (normals) normals.needsUpdate = true
      g.computeBoundingSphere()
      reshape(s.mesh)
    }
  }

  // A nose or roof crushed hard enough shoves the instrument panel back and down at the pilot, skewed on
  // its mounts. The dash behind it stretches between the panel and the firewall.
  const seat = new T.Vector3(0, 0.449, -0.565), lean = 0.39
  function fascia(x: number, y: number, z: number) {
    const ry = y - seat.y, rz = z - seat.z
    const up = ry * Math.cos(lean) - rz * Math.sin(lean), off = ry * Math.sin(lean) + rz * Math.cos(lean)
    return smooth(0.397, 0.386, Math.abs(x)) * smooth(-0.3, -0.21, up) * smooth(0.44, 0.33, up) * smooth(-0.32, -0.05, off) * smooth(0.15, 0.08, off)
  }
  let shoved = 0
  const still = new T.Quaternion(), knocked = new T.Quaternion()
  const skewed = (hard: number) => new T.Quaternion().setFromEuler(new T.Euler(-0.28 * hard, 0.08 * hard, 0.13 * hard))
  const shoveTo = (hard: number, skew: T.Quaternion, x: number, y: number, z: number, out: T.Vector3) => {
    out.set(x, y, z).sub(seat).applyQuaternion(skew).add(seat)
    out.x += 0.015 * hard
    out.y -= 0.05 * hard
    out.z += 0.16 * hard
    return out.sub(a.set(x, y, z)).multiplyScalar(fascia(x, y, z))
  }
  const to = new T.Vector3(), from = new T.Vector3()
  function shove(hard: number) {
    const now = skewed(hard), was = skewed(shoved)
    for (const s of skins) {
      if (!s.box.intersectsBox(cage)) continue
      const pos = s.mesh.geometry.getAttribute('position') as T.BufferAttribute
      const arr = pos.array as Float32Array, rest = s.position
      let any = false
      for (let i = 0; i < rest.length; i += 3) {
        const x = rest[i], y = rest[i + 1], z = rest[i + 2]
        if (z > -0.2 || z < -1 || y < 0.1 || y > 1 || Math.abs(x) > 0.397 || fascia(x, y, z) <= 0) continue
        shoveTo(hard, now, x, y, z, to).sub(shoveTo(shoved, was, x, y, z, from))
        arr[i] += to.x
        arr[i + 1] += to.y
        arr[i + 2] += to.z
        any = true
      }
      if (!any) continue
      pos.needsUpdate = true
      s.mesh.geometry.computeBoundingSphere()
      reshape(s.mesh)
    }
    shoved = hard
  }
  // Needles, switches, levers and what hangs or is clamped in the cabin go where the cabin round them
  // went. The fittings are posed every frame, so each stands in a frame of its own that moves. The rest,
  // clamped on over the airplane, are knocked loose as well.
  const carriers = new Map<T.Object3D, { frame: T.Object3D; at: T.Vector3; loose: boolean }>()
  function carry(d: State) {
    root.updateWorldMatrix(true, true)
    const box = new T.Box3()
    const add = (o: T.Object3D, loose: boolean) => {
      if (carriers.has(o)) return
      const at = o.position.clone()
      if (!box.setFromObject(o).isEmpty()) root.worldToLocal(box.getCenter(at))
      if (!cage.containsPoint(at) || at.z > 0.7) return
      let frame = o
      if (!loose) {
        frame = new T.Group()
        frame.name = 'Damage: shoved'
        root.add(frame)
        frame.add(o)
      }
      carriers.set(o, { frame, at, loose })
    }
    for (const o of [...root.children]) {
      if (o === body || o === tearGroup || o === crack || o === hub || o instanceof T.BatchedMesh || o.name === 'Damage: shoved') continue
      if (o.userData.interior) add(o, false)
      else if (o.type === 'Group' && !o.position.lengthSq())
        for (const part of o.children) if (!box.setFromObject(part).isEmpty() && fascia(...root.worldToLocal(box.getCenter(from)).toArray()) > 0.3) add(part, true)
    }
    const skew = skewed(shoved)
    for (const { frame, at, loose } of carriers.values()) {
      const w = fascia(at.x, at.y, at.z)
      frame.quaternion.slerpQuaternions(still, skew, w)
      if (loose) frame.quaternion.multiply(knocked.setFromEuler(new T.Euler(0.12 * shoved * w, -0.16 * shoved * w, 0.42 * shoved * w)))
      // Turned about its own middle, then moved with the place it stood.
      v.set(0, 0, 0)
      for (const dent of d.dents) {
        toModel(dent.at, centre)
        toModel(dent.dir, push).normalize()
        crush(at.x, at.y, at.z, spread(dent, dent.depth), dent.depth, 1, v)
      }
      v.add(shoveTo(shoved, skew, at.x, at.y, at.z, to))
      if (loose) v.y -= 0.03 * shoved * w
      frame.position.copy(at).add(v).sub(from.copy(at).applyQuaternion(frame.quaternion))
    }
    // The cracked sheet stays in its bent frame.
    const corners = shield.getAttribute('position')
    for (let i = 0; i < corners.count; i++) {
      at.fromArray(sheet, i * 3)
      v.set(0, 0, 0)
      for (const dent of d.dents) {
        toModel(dent.at, centre)
        toModel(dent.dir, push).normalize()
        crush(at.x, at.y, at.z, spread(dent, dent.depth), dent.depth, 1, v)
      }
      corners.setXYZ(i, at.x + v.x, at.y + v.y, at.z + v.z)
    }
    corners.needsUpdate = true
    view.batches?.repose()
  }
  function restoreSkins() {
    shoved = 0
    hub?.position.copy(hubRest)
    for (const s of skins) {
      const g = s.mesh.geometry as T.BufferGeometry
      ;(g.getAttribute('position').array as Float32Array).set(s.position)
      g.getAttribute('position').needsUpdate = true
      if (s.normal && g.getAttribute('normal')) {
        ;(g.getAttribute('normal').array as Float32Array).set(s.normal)
        g.getAttribute('normal').needsUpdate = true
      }
      g.computeBoundingSphere()
      reshape(s.mesh)
    }
  }

  // The propeller: blades along ±y in its own frame, z aft. A struck blade curls back and twists
  // from about a third of the way out; the other blade, which hit later in the turn, half as much.
  const bladeMesh = blades?.children.find((o): o is T.Mesh => o instanceof T.Mesh)
  const bladeRest = bladeMesh ? Float32Array.from(bladeMesh.geometry.getAttribute('position').array as ArrayLike<number>) : undefined
  let bentTo = 0
  function bend(amount: number) {
    if (!bladeMesh || !bladeRest || Math.abs(amount - bentTo) < 0.005) return
    bentTo = amount
    const pos = bladeMesh.geometry.getAttribute('position') as T.BufferAttribute
    const arr = pos.array as Float32Array
    const R = disc.radius
    for (let i = 0; i < pos.count; i++) {
      const x = bladeRest[i * 3],
        y = bladeRest[i * 3 + 1],
        z = bladeRest[i * 3 + 2]
      const t = clamp((Math.abs(y) - 0.3 * R) / (0.7 * R))
      const share = y > 0 ? 1 : 0.45
      const curl = amount * share * t * t
      // Curl aft (+z) and in toward the cowl as it bends (src/sim/damage takes 40 % off the reach
      // of a fully bent blade); twist the section toward flat.
      const angle = curl * 1.4
      arr[i * 3] = x * (1 - 0.3 * curl)
      arr[i * 3 + 1] = Math.sign(y) * (Math.abs(y) - Math.abs(y) * (1 - Math.cos(angle)) * 0.6)
      arr[i * 3 + 2] = z + Math.abs(y) * Math.sin(angle) * 0.45
    }
    pos.needsUpdate = true
    bladeMesh.geometry.computeBoundingSphere()
    reshape(bladeMesh)
  }

  // Torn fabric: a flap of doped linen peeled back from a dark hole, beating in the slipstream.
  // Taped, two strips of silver duct tape rubbed down over the hole instead.
  const tearGroup = new T.Group()
  tearGroup.name = 'Damage: tears'
  root.add(tearGroup)
  const hole = new T.MeshStandardMaterial({ color: 0x0b0a08, roughness: 1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 })
  const tape = ductTape()
  const linen = m.linen.clone()
  linen.side = T.DoubleSide
  type Flap = { pivot: T.Group; phase: number; wing: boolean }
  // What stands on the skin for each tear in the record, in its order.
  type Patch = { tear?: State['tears'][number]; taped: boolean; pieces: T.Object3D[]; flap?: Flap }
  const patches: Patch[] = []
  // The skin's own cloth as it stands now round a tear, seen square on from outside: from above for a
  // wing, from the side for the fuselage. Finds the outermost sheet at a place on that view.
  const at = new T.Vector3(), out = new T.Vector3()
  function facing(centre: T.Vector3, wing: boolean, reach: number) {
    const side = wing ? 1 : Math.sign(centre.x) || 1
    const [iu, iv, ih] = wing ? [0, 2, 1] : [2, 1, 0]
    const cu = centre.getComponent(iu), cv = centre.getComponent(iv)
    const floor = wing ? centre.y - 0.4 : 0.02
    // Each triangle's bounds on the view, its height and slope, and what places a point inside it.
    const near: number[] = [], stride = 13
    const sphere = new T.Sphere(centre, reach * 1.5 + 0.4)
    for (const { mesh, box } of skins) {
      if ((mesh.material as T.Material).name !== cloth || !box.intersectsSphere(sphere)) continue
      const p = mesh.geometry.getAttribute('position').array as Float32Array
      for (let i = 0; i < p.length; i += 9) {
        const au = p[i + iu], bu = p[i + 3 + iu], du = p[i + 6 + iu]
        const u0 = Math.min(au, bu, du), u1 = Math.max(au, bu, du)
        if (u0 > cu + reach || u1 < cu - reach) continue
        const av = p[i + iv], bv = p[i + 3 + iv], dv = p[i + 6 + iv]
        const v0 = Math.min(av, bv, dv), v1 = Math.max(av, bv, dv)
        if (v0 > cv + reach || v1 < cv - reach) continue
        const ah = p[i + ih] * side, bh = p[i + 3 + ih] * side - ah, dh = p[i + 6 + ih] * side - ah
        const e = bu - au, f = bv - av, g = du - au, h = dv - av, d = e * h - g * f
        // It must face out, and not nearly edge on like a rib's end. The view is mirrored but for the left side.
        if ((wing || side > 0 ? -d : d) < 0.5 * Math.hypot(f * dh - bh * h, bh * g - e * dh, d) || Math.abs(d) < 1e-9) continue
        near.push(u0, u1, v0, v1, au, av, ah, (bh * h - dh * f) / d, (dh * e - bh * g) / d, h / d, -g / d, -f / d, e / d)
      }
    }
    // Puts the place in `at` and the way the sheet faces in `out`, or says there is no skin there.
    return (u: number, v: number) => {
      let best = -1, high = floor
      for (let i = 0; i < near.length; i += stride) {
        if (u < near[i] - 1e-6 || u > near[i + 1] + 1e-6 || v < near[i + 2] - 1e-6 || v > near[i + 3] + 1e-6) continue
        const x = u - near[i + 4], y = v - near[i + 5]
        const s = x * near[i + 9] + y * near[i + 10], t = x * near[i + 11] + y * near[i + 12]
        if (s < -1e-4 || t < -1e-4 || s + t > 1.0001) continue
        const h = near[i + 6] + x * near[i + 7] + y * near[i + 8]
        if (h > high) (high = h), (best = i)
      }
      if (best < 0) return false
      at.setComponent(iu, u).setComponent(iv, v).setComponent(ih, high * side)
      out.setComponent(iu, -near[best + 7]).setComponent(iv, -near[best + 8]).setComponent(ih, side).normalize()
      return true
    }
  }
  // A strip laid on the skin from its middle out. It is cut off along the skin's edge, or where the
  // skin steps up or down too sharply to follow.
  const last = new T.Vector3(), lastOut = new T.Vector3()
  function strip(skinAt: ReturnType<typeof facing>, u: number, v: number, long: number, wide: number, turn: number, lift: number, mirrored: boolean) {
    const cols = 17, rows = 5, cos = Math.cos(turn), sin = Math.sin(turn)
    const lay = (a: number, b: number) => skinAt(u + a * cos - b * sin, v + a * sin + b * cos)
    if (!lay(0, 0)) return undefined
    // From the point just laid toward another: how far the same sheet carries on, as a share of the way.
    const carry = (a: number, b: number, a1: number, b1: number) => {
      last.copy(at)
      lastOut.copy(out)
      const on = (f: number) =>
        lay(a + (a1 - a) * f, b + (b1 - b) * f) &&
        Math.abs((at.x - last.x) * lastOut.x + (at.y - last.y) * lastOut.y + (at.z - last.z) * lastOut.z) < 0.02
      if (on(1)) return 1
      let low = 0, high = 1
      for (let k = 0; k < 6; k++) {
        const f = (low + high) / 2
        if (on(f)) low = f
        else high = f
      }
      return low
    }
    // How far along its middle line the strip gets each way.
    const along: number[] = [0]
    for (const way of [-1, 1]) {
      lay(0, 0)
      for (let k = 1, a = 0; k <= (cols - 1) / 2; k++) {
        const next = (way * k * long) / (cols - 1), f = carry(a, 0, next, 0)
        a += (next - a) * f
        if (f > 0) way < 0 ? along.unshift(a) : along.push(a)
        if (f < 1) break
      }
    }
    if (along.length < 2) return undefined
    const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    const places: number[] = [] // along and across the strip
    along.forEach((a, i) => {
      // Then out from the middle line to both edges.
      const across = [0, 0, 0, 0, 0]
      for (const way of [-1, 1]) {
        lay(a, 0)
        for (let k = 1, b = 0, f = 1; k <= 2; k++) {
          if (f === 1) {
            const next = (way * k * wide) / (rows - 1)
            f = carry(a, b, a, next)
            b += (next - b) * f
          }
          across[2 + way * k] = b
        }
      }
      across.forEach((b, j) => {
        lay(a, b)
        // Tape bridges the weave and lifts in small ruckles where it was pulled on.
        at.addScaledVector(out, lift + 0.0007 * Math.sin((a / long) * 38 + j * 0.9 + turn * 5))
        position.push(at.x, at.y, at.z)
        normal.push(out.x, out.y, out.z)
        uv.push(a / 0.2, 0.5 + b / wide)
        places.push(a, b)
        const k = i * rows + j
        if (!i || !j) return
        if (mirrored) index.push(k - rows - 1, k, k - 1, k - rows - 1, k - rows, k)
        else index.push(k - rows - 1, k - 1, k, k - rows - 1, k, k - rows)
      })
    })
    // Pulled tight over a crease it rides on the ridge, so the skin never stands through between points.
    const raise = new Float32Array(normal.length / 3)
    const clear = (p: number, q: number) => {
      if (!lay((places[p * 2] + places[q * 2]) / 2, (places[p * 2 + 1] + places[q * 2 + 1]) / 2)) return
      let gap = 0
      for (let c = 0; c < 3; c++) gap += ((position[p * 3 + c] + position[q * 3 + c]) / 2 - at.getComponent(c)) * out.getComponent(c)
      const up = Math.min(0.006, 2 * (0.6 * lift - gap))
      raise[p] = Math.max(raise[p], up)
      raise[q] = Math.max(raise[q], up)
    }
    for (let k = 0; k < raise.length; k++) {
      if (k % rows) clear(k - 1, k)
      if (k >= rows) clear(k - rows, k)
      if (k % rows && k >= rows) clear(k - rows - 1, k)
    }
    for (let i = 0; i < position.length; i++) position[i] += normal[i] * raise[Math.floor(i / 3)]
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.setIndex(index)
    const piece = new T.Mesh(g, tape)
    piece.receiveShadow = true
    return piece
  }
  function strike(patch: Patch) {
    for (const o of patch.pieces) {
      tearGroup.remove(o)
      o.traverse((x) => (x as T.Mesh).geometry?.dispose())
    }
    patch.pieces = []
    patch.flap = undefined
  }
  function buildTear(t: State['tears'][number], n: number): Patch {
    const patch: Patch = { tear: t, taped: t.taped, pieces: [] }
    const centre = toModel(t.at)
    const wing = Math.abs(t.at[2]) > 0.6
    const skinAt = facing(centre, wing, 0.7 * t.size + (wing ? 0.06 : 0.6))
    // The record says roughly where. Put it on the skin, higher up the side if the belly has curved away.
    const u = wing ? centre.x : centre.z
    let v = wing ? centre.z : centre.y, on = skinAt(u, v)
    if (!wing) {
      for (let k = 0; !on && k < 12; k++) on = skinAt(u, (v += 0.04))
      for (let k = 0; on && k < 3 && skinAt(u, v + 0.05) && !skinAt(u, v - 0.12); k++) v += 0.05
      on = skinAt(u, v)
    }
    const spot = new T.Group()
    if (on) spot.position.copy(at)
    else {
      spot.position.copy(centre)
      out.set(wing ? 0 : Math.sign(t.at[2]), wing ? 1 : 0, 0)
    }
    spot.position.addScaledVector(out, 0.004)
    // Its own y runs forward on a wing and up on a side, along the skin.
    const y = new T.Vector3(0, wing ? 0 : 1, wing ? -1 : 0).addScaledVector(out, wing ? out.z : -out.y).normalize()
    spot.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(out), y, out))
    if (t.taped) {
      const turn = (n % 3) * 0.4 - 0.4
      for (const [long, wide, angle, lift] of [[1.15, 0.36, turn, 0.0016], [0.9, 0.3, turn + 1.2, 0.0034]]) {
        const piece = strip(skinAt, u, v, t.size * long, Math.min(0.12, t.size * wide), angle, lift, wing || centre.x > 0)
        if (piece) patch.pieces.push(piece)
      }
      return patch
    }
    patch.pieces.push(spot)
    const gap = new T.Mesh(new T.CircleGeometry(t.size * 0.42, 13), hole)
    gap.scale.y = 0.6
    const ragged = gap.geometry.getAttribute('position')
    for (let i = 1; i < ragged.count; i++) {
      const f = 0.8 + 0.2 * Math.sin(i * 2.7 + n)
      ragged.setXY(i, ragged.getX(i) * f, ragged.getY(i) * f)
    }
    spot.add(gap)
    // The flap is hinged on its forward edge so the air lifts and beats it.
    const pivot = new T.Group()
    pivot.position.set(0, t.size * 0.25, 0.002)
    spot.add(pivot)
    const piece = new T.Mesh(new T.PlaneGeometry(t.size * 0.8, t.size * 0.55, 6, 5), linen)
    piece.position.y = -t.size * 0.27
    const g = piece.geometry.getAttribute('position') as T.BufferAttribute
    const rng = random(77 + n)
    for (let i = 0; i < g.count; i++) {
      const free = 0.5 - g.getY(i) / (t.size * 0.55)
      // Frayed along the free edge, and curled where the dope has let go.
      g.setXYZ(i, g.getX(i) * (1 - 0.35 * free), g.getY(i) + free * rng() * 0.09 * t.size, 0.16 * t.size * free * free + (rng() - 0.5) * 0.012)
    }
    piece.geometry.computeVertexNormals()
    piece.castShadow = true
    pivot.add(piece)
    patch.flap = { pivot, phase: n * 1.7, wing }
    return patch
  }
  // Only what is new or newly taped is built, one a frame: a hard crash tears many places at once.
  function mend(tears: State['tears']) {
    while (patches.length > tears.length) strike(patches.pop()!)
    const n = tears.findIndex((t, i) => patches[i]?.tear !== t || patches[i].taped !== t.taped)
    if (n < 0) return
    if (patches[n]) strike(patches[n])
    patches[n] = buildTear(tears[n], n)
    if (patches[n].pieces.length) tearGroup.add(...patches[n].pieces)
  }

  // The windshield's cracks. Acrylic breaks in a few long, smooth runs that wander off from the blow,
  // fork, and end in the sheet or at its edge. A crack is a sliver of air through the thickness of the
  // sheet. Its face leans now one way and now the other: broad and silvery where it lies across the
  // view, a hair where it stands on edge.
  const size = 1536, cracks = canvas(size), rng = random(4051)
  type Spot = [x: number, y: number]
  // A band beside a path, from one offset across it to another. Drawn whole, so it has no joints.
  const band = (path: Spot[], ink: string, near: (k: number) => number, far: (k: number) => number) => {
    const side = (k: number, off: number): Spot => {
      const a = path[Math.max(0, k - 1)], b = path[Math.min(path.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      return [path[k][0] - ((b[1] - a[1]) / l) * off, path[k][1] + ((b[0] - a[0]) / l) * off]
    }
    cracks.fillStyle = ink
    cracks.beginPath()
    for (let k = 0; k < path.length; k++) cracks.lineTo(...side(k, near(k)))
    for (let k = path.length - 1; k >= 0; k--) cracks.lineTo(...side(k, far(k)))
    cracks.closePath()
    cracks.fill()
  }
  // `wide`: how broad its face can show, in pixels of half a millimetre.
  const vein = (path: Spot[], wide: number) => {
    const phase = rng() * 9, pace = 0.1 + 0.08 * rng(), last = path.length - 1
    const thin = (k: number) => (1 - k / last) ** 0.4
    const lean = (k: number) => thin(k) * wide * (0.62 * Math.sin(phase + pace * k) + 0.38 * Math.sin(2.3 * phase + 2.7 * pace * k))
    const glint = (k: number) => thin(k) * (0.7 + 1.3 * Math.max(0, Math.sin(phase * 1.7 + 1.9 * pace * k)) ** 3)
    band(path, 'rgba(206,222,226,0.3)', () => 0, lean)
    band(path, 'rgba(232,241,244,0.5)', (k) => lean(k) - 0.4 * thin(k), (k) => lean(k) + 0.4 * thin(k))
    band(path, 'rgba(12,18,20,0.8)', (k) => 0.3 * thin(k), (k) => 2 * thin(k))
    band(path, 'rgba(250,253,255,0.95)', (k) => -glint(k), glint)
  }
  const run = (x: number, y: number, angle: number, long: number, wide: number, forks: number) => {
    const path: Spot[] = [[x, y]], step = 9, bend = (rng() - 0.5) * 0.024
    for (let gone = 0, turn = 0; gone < long; gone += step) {
      turn = turn * 0.93 + (rng() - 0.5) * 0.022
      angle += turn + bend
      x += Math.cos(angle) * step
      y += Math.sin(angle) * step
      path.push([x, y])
      if (gone > 60 && rng() < (forks * step) / long)
        run(x, y, angle + (rng() > 0.5 ? 1 : -1) * (0.22 + 0.3 * rng()), (long - gone) * (0.3 + 0.6 * rng()), wide * 0.7, 0)
    }
    vein(path, wide)
    return path
  }
  const star = (cx: number, cy: number, n: number, reach: number) => {
    const turn = rng() * 6
    const runs = Array.from({ length: n }, (_, i) => run(cx, cy, turn + ((i + 0.6 * rng()) / n) * 2 * Math.PI, reach * (0.3 + 1.1 * rng() ** 1.3), 15, 2))
    // Short arcs join neighbouring runs close in, and the plastic is crazed and chalky under the blow.
    for (const at of [2, 4, 7])
      for (let i = 0; i < n; i++) {
        const a = runs[i][at + Math.floor(rng() * 2)], b = runs[(i + 1) % n][at + Math.floor(rng() * 2)]
        if (!a || !b || rng() < 0.12 * at) continue
        const out = 1.1, m: Spot = [cx + out * ((a[0] + b[0]) / 2 - cx), cy + out * ((a[1] + b[1]) / 2 - cy)]
        vein([a, m, b], 5)
      }
    const chalk = cracks.createRadialGradient(cx, cy, 0, cx, cy, 34)
    chalk.addColorStop(0, 'rgba(240,246,248,0.75)')
    chalk.addColorStop(0.35, 'rgba(232,240,243,0.28)')
    chalk.addColorStop(1, 'rgba(232,240,243,0)')
    cracks.fillStyle = chalk
    cracks.fillRect(cx - 34, cy - 34, 68, 68)
    for (let i = 0; i < 70; i++) {
      const a = rng() * 7, r = 52 * rng() ** 1.5, l = 1.5 + 5 * rng(), x = cx + r * Math.cos(a), y = cy + r * Math.sin(a)
      cracks.fillStyle = `rgba(240,246,249,${0.1 + 0.6 * rng() ** 2})`
      cracks.beginPath()
      for (let k = 0; k < 3; k++) cracks.lineTo(x + l * Math.cos(a + 2.1 * k + rng()), y + l * Math.sin(a + 2.1 * k + rng()))
      cracks.fill()
    }
  }
  star(860, 900, 12, 820)
  star(400, 600, 8, 560)
  const glassCrack = new T.MeshStandardMaterial({
    map: texture(cracks),
    color: new T.Color(1.5, 1.5, 1.5),
    transparent: true,
    depthWrite: false,
    roughness: 0.3,
    opacity: 0,
    side: T.DoubleSide,
  })
  // It lies on the bowed windshield itself.
  const shield = new T.PlaneGeometry(1, 1, 16, 10)
  const spot = shield.getAttribute('position')
  for (let i = 0; i < spot.count; i++) spot.setXYZ(i, ...windshield(spot.getX(i) * 1.98, spot.getY(i) * 0.98 + 0.5))
  shield.computeVertexNormals()
  const sheet = Float32Array.from(spot.array)
  const crack = new T.Mesh(shield, glassCrack)
  crack.name = 'Damage: windshield'
  crack.visible = false
  crack.renderOrder = 3
  root.add(crack)

  let applied: State | undefined
  const appliedDents = new Map<Dent, number>()
  let time = 0,
    pressed = -1
  let released = false
  // Unattached tear materials share the damage view's lifetime with `shield` (which is always
  // attached under `root`), so `release(root)` cleans them up automatically on hot-swap.
  function release() {
    if (released) return
    released = true
    shield.removeEventListener('dispose', release)
    patches.splice(0).forEach(strike)
    hole.dispose()
    tape.map?.dispose()
    tape.dispose()
    linen.dispose()
  }
  shield.addEventListener('dispose', release)
  function dispose() {
    release()
    tearGroup.removeFromParent()
    crack.removeFromParent()
    shield.dispose()
    glassCrack.map?.dispose()
    glassCrack.dispose()
  }
  return Object.assign(view, { update, dispose })
  function update(p: Plane, dt: number) {
    const d = p.damage
    time += dt
    // A different damage object or evicted dents (after maxDents = 40 shifts the array)
    // redraws from the skin as built; otherwise only dents that deepened press in further.
    let reset = d !== applied
    if (!reset && appliedDents.size > 0) {
      for (const dent of appliedDents.keys()) {
        if (!d.dents.includes(dent)) {
          reset = true
          break
        }
      }
    }
    if (reset) {
      const bent = appliedDents.size || shoved
      if (bent) restoreSkins()
      appliedDents.clear()
      applied = d
      for (const patch of patches) patch.tear = undefined
      pressed = -1
      if (bent) carry(d)
    }
    if (time - pressed > 0.12) {
      const was = pressed
      const hard = Math.round(20 * Math.max(smooth(0.5, 1.35, d.crush.nose), 0.5 * smooth(0.2, 0.6, d.crush.top))) / 20
      if (hard !== shoved) {
        shove(hard)
        pressed = time
      }
      for (const dent of d.dents) {
        const done = appliedDents.get(dent) ?? 0
        if (dent.depth - done > 0.002) {
          press(dent, done)
          appliedDents.set(dent, dent.depth)
          pressed = time
        }
      }
      if (pressed !== was) carry(d)
    }
    bend(d.parts.prop)
    mend(d.tears)
    // The slipstream and the airspeed beat the flaps; parked, they stir in the breeze.
    const blow = clamp(p.speed / 25) + 0.4 * clamp(p.rpm / 2400)
    for (const { flap: f } of patches) {
      if (!f) continue
      const lift = 0.15 + 1.1 * blow
      const beat = Math.sin(time * (6 + 26 * blow) + f.phase) * (0.12 + 0.35 * blow) + Math.sin(time * 41 + f.phase * 3) * 0.08 * blow
      f.pivot.rotation.x = -(lift + beat) * (f.wing ? 1 : 0.7)
    }
    crack.visible = d.parts.windshield > 0.12
    glassCrack.opacity = 0.35 + 0.65 * smooth(0.12, 0.8, d.parts.windshield)
  }
}
