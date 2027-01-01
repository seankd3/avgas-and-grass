import * as T from 'three'
import type { Plane } from '../flight'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { clamp, random, smooth } from '../land'
import { mesh as drawn } from '../shapes'
import { cloth } from './finish'
import { windshield } from './fuselage'
import { chord, leadingZ } from './planform'
import { bones, flap as cutFlap, flapGeometry, mashed, showDents, showTear, wreckUniforms } from './wreck'
import { propeller as disc } from '../sim/gear'
import type { Dent, State } from '../sim/damage'

// What the damage looks like on N72AK (src/sim/damage holds what it is). Dents push the skin's
// own vertices in where something hit, and its paint folds, scrapes and splits there
// (./wreck.ts), showing the broken ribs; the propeller's blades curl back from where they struck;
// torn fabric flaps in the slipstream beside its hole and taped tears show their tape; a cracked windshield shows its cracks. The gear legs bend and fold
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

// A run of neighbouring triangles in a skin, and the space they stand in.
type Patchwork = { first: number; count: number; box: T.Box3 }
type Skin = {
  mesh: T.Mesh
  position: Float32Array
  normal?: Float32Array
  box: T.Box3
  runs: Patchwork[]
  // The shadow caster these same triangles were copied into, and where they start in it.
  shadow?: Copy
}
// Where a skin's vertices are drawn from.
type Copy = { geometry: T.BufferGeometry; first: number }
// A dent as it is pressed into the skin: where, which way, how deep, and how far it reaches.
type Press = { dent: Dent; at: T.Vector3; push: T.Vector3; depth: number; reach: number; ball: T.Sphere }
// How the airframe is bent: its dents, and how hard the panel is shoved at the pilot.
type Shape = { presses: Press[]; hard: number }

export function damageView(root: T.Group, body: T.Group, m: Finishes) {
  // Meshes the moving-parts batch drew copies of: tell it when their vertices move.
  const view = {
    batches: undefined as { reshape(mesh: T.Mesh): void; copies(mesh: T.Mesh): Copy[]; repose(): void } | undefined,
  }
  // The fixed airframe is baked into a few big meshes by paint (and a shadow-caster copy).
  const skins: Skin[] = []
  for (const o of body.children) {
    if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh) continue
    const g = o.geometry as T.BufferGeometry
    const position = g.getAttribute('position')
    if (!(position instanceof T.BufferAttribute) || position.itemSize !== 3) continue
    const rest = Float32Array.from(position.array as ArrayLike<number>), runs: Patchwork[] = [], box = new T.Box3(), v = new T.Vector3()
    const long = g.index ? position.count : 96
    for (let first = 0; first < position.count; first += long) {
      const run = { first, count: Math.min(long, position.count - first), box: new T.Box3() }
      for (let i = first; i < first + run.count; i++) run.box.expandByPoint(v.fromArray(rest, i * 3))
      box.union(run.box)
      runs.push(run)
    }
    // Room for what a crash can move, so its bounds hold however it is bent.
    if (!g.boundingSphere) g.computeBoundingSphere()
    g.boundingSphere!.radius += 0.7
    skins.push({ mesh: o, position: rest, normal: g.getAttribute('normal') && Float32Array.from(g.getAttribute('normal').array as ArrayLike<number>), box, runs })
  }

  // The shadow caster is other skins laid end to end: bend those, and copy.
  for (const caster of skins.filter((s) => !s.normal)) {
    const { position, mesh } = caster, found: { skin: Skin; first: number }[] = []
    let at = 0
    while (at < position.length) {
      const skin = skins.find((s) => s.normal && !s.mesh.geometry.index && !found.some((f) => f.skin === s) && [0, 1, 2, 3, 4, 5, s.position.length - 1].every((k) => s.position[k] === position[at + k]))
      if (!skin) break
      found.push({ skin, first: at / 3 })
      at += skin.position.length
    }
    if (at !== position.length) continue
    for (const { skin, first } of found) skin.shadow = { geometry: mesh.geometry, first }
    skins.splice(skins.indexOf(caster), 1)
  }

  // A crushed nose carries the propeller back with it.
  const blades = root.getObjectByName('Propeller blades')
  const hub = blades?.parent, hubRest = new T.Vector3()
  if (hub) hubRest.copy(hub.position)

  // How far a dent has moved a point of the skin as built. The skin goes in as a wide bowl, never
  // steeper than sheet can fold, and what the bowl gathers up buckles in and out across the push
  // in broad creased facets. It depends on the place alone, so parts that met still meet.
  const v = new T.Vector3(),
    a = new T.Vector3(),
    b = new T.Vector3(),
    off = new T.Vector3(),
    way = new T.Vector3()
  const crease = (t: number) => Math.asin(Math.sin(t)) / (Math.PI / 2)
  // The welded cage round the seats gives far less than the sheet and cloth outside it, and the dash
  // goes with the panel.
  const cage = new T.Box3(new T.Vector3(-0.42, -0.4, -0.95), new T.Vector3(0.42, 1.08, 1))
  const give = (x: number, y: number, z: number) => {
    const dx = Math.max(0, Math.abs(x) - cage.max.x), dy = Math.max(0, cage.min.y - y, y - cage.max.y), dz = Math.max(0, cage.min.z - z, z - cage.max.z)
    const out = Math.sqrt(dx * dx + dy * dy + dz * dz)
    return out > 0.5 ? 1 : (0.3 + 0.7 * smooth(0, 0.5, out)) * (1 - dash(x, y, z))
  }
  function crush(presses: Press[], x: number, y: number, z: number, out: T.Vector3) {
    let share = -1, folds = 0
    for (const { at, push, depth, reach } of presses) {
      const rx = x - at.x, ry = y - at.y, rz = z - at.z
      const q = (rx * rx + ry * ry + rz * rz) / (reach * reach)
      if (depth <= 0 || q >= 1) continue
      if (share < 0) {
        share = give(x, y, z)
        folds = 0.6 * crease(x * 9 + z * 24 + y * 6) + 0.4 * crease(y * 31 - x * 23 + z * 15)
      }
      const along = rx * push.x + ry * push.y + rz * push.z
      const sx = rx - along * push.x, sy = ry - along * push.y, sz = rz - along * push.z
      const aside = (Math.min(0.055, 0.3 * depth) * share * (1 - q) * (folds - 0.3)) / (Math.sqrt(sx * sx + sy * sy + sz * sz) + 0.1)
      // Driven in most where it was hit, then straight out to a sharp bend at the edge of the dent.
      const f = Math.sqrt(q), inward = depth * share * (f < 0.3 ? 1 - 0.3 / 2 - (f * f) / 0.6 : 1 - f) / 0.85
      out.x += push.x * inward + sx * aside
      out.y += push.y * inward + sy * aside
      out.z += push.z * inward + sz * aside
    }
  }

  // A nose or roof crushed hard enough tears the instrument panel off its lower mounts and tips it back
  // at the pilot in one stiff piece, clear of the stick. The dash stretches between it and the firewall.
  const seat = new T.Vector3(0, 0.449, -0.565), lean = 0.39
  // How much of the panel's own shove the dash and what stands on it take, down to nothing at the firewall.
  function dash(x: number, y: number, z: number) {
    if (z > -0.4 || z < -0.95 || y < 0.3 || y > 0.8 || Math.abs(x) > 0.3925) return 0
    const ry = y - seat.y, rz = z - seat.z
    const up = ry * Math.cos(lean) - rz * Math.sin(lean), off = ry * Math.sin(lean) + rz * Math.cos(lean)
    return off > 0.02 || up < -0.075 || up > 0.3 ? 0 : clamp((off + 0.332) / 0.332)
  }
  const still = new T.Quaternion(), skew = new T.Quaternion(), tilt = new T.Euler()
  const skewed = (hard: number) => skew.setFromEuler(tilt.set(0.2 * hard, 0.04 * hard, 0.05 * hard))
  /** How far a place that is one with the panel moves, once `skewed` is set. */
  const shoved = (hard: number, x: number, y: number, z: number, out: T.Vector3) => {
    out.set(x, y, z).sub(seat).applyQuaternion(skew).add(seat)
    out.x -= x
    out.y -= y + 0.03 * hard
    out.z -= z - 0.1 * hard
    return out
  }
  const to = new T.Vector3()
  /** How far the fixed airframe and what stands on it moves at a place. */
  function moved({ presses, hard }: Shape, x: number, y: number, z: number, out: T.Vector3) {
    crush(presses, x, y, z, out.set(0, 0, 0))
    const w = hard ? dash(x, y, z) : 0
    if (w) out.addScaledVector(shoved(hard, x, y, z, to), w)
    return out
  }

  const shaped = (d: State): Shape => ({
    presses: d.dents.map((dent) => {
      const at = toModel(dent.at), reach = Math.max(dent.radius, 1.7 * dent.depth)
      return { dent, at, push: toModel(dent.dir).normalize(), depth: dent.depth, reach, ball: new T.Sphere(at, reach) }
    }),
    hard: Math.round(20 * Math.max(smooth(0.5, 1.35, d.crush.nose), 0.5 * smooth(0.2, 0.6, d.crush.top))) / 20,
  })
  let shape: Shape = { presses: [], hard: 0 }
  /** The dents that are not the same in both, as wide as either has them. */
  function changes(was: Shape, now: Shape) {
    const out: T.Sphere[] = []
    for (const [from, others] of [[was, now], [now, was]])
      for (const p of from.presses) {
        const other = others.presses.find((q) => q.dent === p.dent)
        if (Math.abs(p.depth - (other?.depth ?? 0)) > 0.002) out.push(p.ball)
      }
    return out
  }
  // Which way the skin faces once bent: two short steps along it as built, and where the bend takes
  // them. It depends on the place alone, so the sheet shades as one however it was cut into triangles.
  const step = 0.012
  function faced(near: Shape, x: number, y: number, z: number, by: T.Vector3, n: T.Vector3) {
    a.set(Math.abs(n.x) < 0.7 ? 1 : 0, Math.abs(n.x) < 0.7 ? 0 : 1, 0).cross(n).normalize()
    b.crossVectors(n, a)
    moved(near, x + step * a.x, y + step * a.y, z + step * a.z, off).sub(by)
    a.addScaledVector(off, 1 / step)
    moved(near, x + step * b.x, y + step * b.y, z + step * b.z, off).sub(by)
    b.addScaledVector(off, 1 / step)
    return n.crossVectors(a, b).normalize()
  }
  // Bend the airframe from `shape` to another, a few triangles at a time: a crash reaches tens of
  // thousands, and the frame it happens in must not wait. Nothing is sent to be drawn until every one is ready.
  function* bending(next: Shape, spheres: T.Sphere[]) {
    const reshove = next.hard !== shape.hard, front = new T.Box3(new T.Vector3(-0.3925, 0.3, -0.95), new T.Vector3(0.3925, 0.8, -0.4))
    const bentRuns: { attribute: T.BufferAttribute; first: number; count: number }[] = []
    for (const skin of skins) {
      if (!spheres.some((s) => skin.box.intersectsSphere(s)) && !(reshove && skin.box.intersectsBox(front))) continue
      const creased = skin.normal && !skin.mesh.geometry.index
      // The mesh itself is written too when only its batch is drawn: tears are laid on it.
      const copies: Copy[] = [{ geometry: skin.mesh.geometry, first: 0 }, ...(skin.shadow ? [skin.shadow] : []), ...(view.batches?.copies(skin.mesh) ?? [])]
      for (const run of skin.runs) {
        if (!spheres.some((s) => run.box.intersectsSphere(s)) && !(reshove && run.box.intersectsBox(front))) continue
        const from = run.first * 3, end = from + run.count * 3
        skewed(next.hard)
        const rest = skin.position, position = rest.slice(from, end), normal = creased ? skin.normal!.slice(from, end) : undefined
        const near: Shape = { presses: next.presses.filter((p) => run.box.intersectsSphere(p.ball)), hard: next.hard }
        const bent = near.presses.length > 0 || (next.hard > 0 && run.box.intersectsBox(front))
        for (let i = 0; bent && i < position.length; i += 3) {
          const x = position[i], y = position[i + 1], z = position[i + 2]
          // Triangles that share a corner mostly follow each other.
          const back = Math.max(0, i - 27)
          let k = i - 3
          while (k >= back && (rest[from + k] !== x || rest[from + k + 1] !== y || rest[from + k + 2] !== z ||
            (normal && (skin.normal![from + k] !== skin.normal![from + i] || skin.normal![from + k + 1] !== skin.normal![from + i + 1])))) k -= 3
          if (k >= back) {
            position[i] = position[k]
            position[i + 1] = position[k + 1]
            position[i + 2] = position[k + 2]
            normal?.copyWithin(i, k, k + 3)
          } else {
            moved(near, x, y, z, v)
            position[i] = x + v.x
            position[i + 1] = y + v.y
            position[i + 2] = z + v.z
            if (normal && v.lengthSq() > 1e-10) faced(near, x, y, z, v, way.fromArray(normal, i)).toArray(normal, i)
          }
        }
        for (const { geometry, first } of copies)
          for (const [name, values] of [['position', position], ['normal', normal]] as const) {
            const attribute = values && (geometry.getAttribute(name) as T.BufferAttribute | undefined)
            if (!attribute) continue
            attribute.array.set(values, (first + run.first) * 3)
            if (geometry !== skin.mesh.geometry || skin.mesh.parent) bentRuns.push({ attribute, first: (first + run.first) * 3, count: values.length })
          }
        yield
      }
    }
    for (const frame of broken) {
      const own: Shape = { presses: next.presses.filter((p) => p.ball.intersectsBox(frame.box)), hard: 0 }
      const before = frame.worst
      frame.worst = Math.max(0, ...own.presses.map((p) => p.depth))
      if (!frame.worst && !before) continue
      const g = frame.mesh.geometry, position = g.getAttribute('position').array as Float32Array, normal = g.getAttribute('normal').array as Float32Array
      for (let i = 0; i < position.length; i += 3) {
        const x = frame.position[i], y = frame.position[i + 1], z = frame.position[i + 2]
        moved(own, x, y, z, v)
        faced(own, x, y, z, v, way.fromArray(frame.normal, i)).toArray(normal, i)
        mashed(x, y, z, frame.worst, v)
        position[i] = x + v.x
        position[i + 1] = y + v.y
        position[i + 2] = z + v.z
        if (i % 288 === 285) yield
      }
      view.batches?.reshape(frame.mesh)
    }
    for (const { attribute, first, count } of bentRuns) {
      attribute.addUpdateRange(first, count)
      attribute.needsUpdate = true
    }
    shape = next
    showDents(next.presses)
    carry()
  }

  // The wings' own frames, seen once a tear or a crash has opened the cloth over them: the outer ends,
  // and the bays where the cloth tears. They are drawn with the moving parts, so a crash has no new shader to wait for.
  const snaps = 0.12, wreck = new T.Group()
  wreck.name = 'Damage: broken'
  root.add(wreck)
  const broken = m.stitch ? [-1, 1].flatMap((side) => [[5, 11], [12, 15]].map(([first, last]) => {
    const g = bones(side, first, last), mesh = drawn(wreck, g, m.stitch)
    g.computeBoundingBox()
    return { mesh, side, worst: 0, box: g.boundingBox!.clone(), position: Float32Array.from(g.getAttribute('position').array), normal: Float32Array.from(g.getAttribute('normal').array) }
  })) : []

  // Needles, switches, levers and what hangs in the cabin go where the cabin round them went. They are
  // posed every frame, so each then stands in a frame of its own that moves. The GPS is clamped to the
  // panel's edge: it goes with the panel and slips round on its clamp.
  const grip = new T.Vector3(-0.322, 0.5, -0.565)
  type Fitting = { part: T.Object3D; frame?: T.Object3D; at: T.Vector3; on: 'cabin' | 'panel' | 'clamp' | 'skin' }
  const fittings: Fitting[] = [], measured = new WeakSet<T.Object3D>(), box = new T.Box3(), extent = new T.Vector3()
  // Measuring them takes a while, so it is done one at a time, long before they are needed. What is
  // brought aboard later is found the same way.
  function measure() {
    for (const o of root.children) {
      const fixed = o === body || o === tearGroup || o === crack || o === hub || o === wreck || o instanceof T.BatchedMesh || o.name === 'Damage: shoved'
      const inside = !fixed && o.userData.interior
      const parts = inside ? [o] : fixed || o.type !== 'Group' || o.position.lengthSq() ? [] : o.children
      for (const part of parts) {
        if (measured.has(part)) continue
        measured.add(part)
        part.updateWorldMatrix(true, true)
        const at = part.position.clone()
        box.makeEmpty()
        part.traverse((x) => {
          if (!(x instanceof T.Mesh)) return
          if (!x.geometry.boundingBox) x.geometry.computeBoundingBox()
          box.union(whole.copy(x.geometry.boundingBox!).applyMatrix4(within.copy(root.matrixWorld).invert().multiply(x.matrixWorld)))
        })
        if (!box.isEmpty()) box.getCenter(at)
        // Outside lamps ride on the skin they are let into (src/systems/lights.ts).
        if (part.name === 'Lamp') fittings.push({ part, frame: part, at: part.position.clone(), on: 'skin' })
        else if (part.name === 'Instrument panel') fittings.push({ part, at, on: 'panel' })
        else if (inside) cage.containsPoint(at) && at.z < 0.7 && fittings.push({ part, at, on: 'cabin' })
        else if (box.containsPoint(grip) && box.getSize(extent).length() < 0.6) fittings.push({ part, frame: part, at: grip, on: 'clamp' })
        return true
      }
    }
    return false
  }
  const whole = new T.Box3(), within = new T.Matrix4(), slip = new T.Quaternion()
  function carry() {
    const { hard, presses } = shape
    if (hub) {
      hub.position.copy(hubRest)
      crush(presses, hubRest.x, hubRest.y, hubRest.z, hub.position)
    }
    skewed(hard)
    for (const f of fittings) {
      if (!f.frame) {
        f.frame = new T.Group()
        f.frame.name = 'Damage: shoved'
        root.add(f.frame)
        f.frame.add(f.part)
      }
      const { frame, at, on } = f
      // Turned about its own middle, then moved with the place it stood.
      if (on === 'skin') {
        // A knock that moves a lamp far breaks its filament.
        moved(shape, at.x, at.y, at.z, v)
        frame.position.copy(at).add(v)
        frame.visible = v.length() < 0.3
        continue
      }
      if (on === 'cabin') {
        moved(shape, at.x, at.y, at.z, v)
        frame.quaternion.slerpQuaternions(still, skew, dash(at.x, at.y, at.z))
      } else {
        shoved(hard, at.x, at.y, at.z, v)
        frame.quaternion.copy(skew)
        if (on === 'clamp') frame.quaternion.multiply(slip.setFromEuler(tilt.set(0, 0, 0.3 * hard)))
      }
      frame.position.copy(at).add(v).sub(to.copy(at).applyQuaternion(frame.quaternion))
    }
    // The cracked sheet stays in its bent frame.
    const corners = shield.getAttribute('position')
    for (let i = 0; i < corners.count; i++) {
      at.fromArray(sheet, i * 3)
      moved(shape, at.x, at.y, at.z, v)
      corners.setXYZ(i, at.x + v.x, at.y + v.y, at.z + v.z)
    }
    corners.needsUpdate = true
    view.batches?.repose()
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
    view.batches?.reshape(bladeMesh)
  }

  // Torn fabric: the paint opens the skin there, and the cloth that came out of the hole beats in the slipstream.
  // Taped, two strips of silver duct tape rubbed down over the hole instead.
  const tearGroup = new T.Group()
  tearGroup.name = 'Damage: tears'
  root.add(tearGroup)
  const tape = ductTape()
  // A flap for each tear there can be, of the wing's own cloth and drawn with the moving parts.
  const wingCloth = skins.find((s) => (s.mesh.material as T.Material).name === cloth && s.box.max.x > 4)?.mesh.material as T.Material | undefined
  const flaps = wreckUniforms.wreckTear.value.map(() => {
    const spot = new T.Group(), pivot = new T.Group()
    spot.add(pivot)
    wreck.add(spot)
    return { spot, pivot, mesh: drawn(pivot, flapGeometry(), wingCloth ?? m.linen) }
  })
  type Flap = { spot: T.Group; pivot: T.Group; phase: number; wing: boolean }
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
    // Bent skin can stand nearer than it was built.
    if (shape.presses.length) sphere.radius += 0.5
    for (const { mesh, box, runs } of skins) {
      if ((mesh.material as T.Material).name !== cloth || !box.intersectsSphere(sphere)) continue
      const p = mesh.geometry.getAttribute('position').array as Float32Array
      for (const run of runs) if (run.box.intersectsSphere(sphere)) for (let i = run.first * 3; i < (run.first + run.count) * 3; i += 9) {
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
    if (patch.flap) {
      showTear(flaps.findIndex((f) => f.spot === patch.flap!.spot))
    }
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
    if (!t.taped && !flaps[n]) return patch
    const { spot, pivot, mesh } = flaps[n]
    if (on) spot.position.copy(at)
    else {
      spot.position.copy(centre)
      out.set(wing ? 0 : Math.sign(t.at[2]), wing ? 1 : 0, 0)
    }
    if (!t.taped) showTear(n, spot.position, t.size)
    spot.position.addScaledVector(out, 0.002)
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
    // The wing's cloth is cut to its bays, so take the paint from the place it came out of. The side's comes from a plain bay.
    const marked = 64 // whole bays, so the paint is the same and the shader can tell a flap from the skin
    const hinge = cutFlap(mesh.geometry, t.size, n, (x, y) => wing
      ? [marked + (Math.abs(centre.x + x) - 0.397) / 0.31, (spot.position.z - y - leadingZ) / chord]
      : [marked + 0.5 + 0.2 * x, 0.45 + 0.2 * y])
    // Still fast along its forward edge, so the air lifts and beats it.
    pivot.position.set(0, hinge, 0)
    view.batches?.reshape(mesh)
    patch.flap = { spot, pivot, phase: n * 1.7, wing }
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
  let time = 0
  let work: ReturnType<typeof bending> | undefined
  let late = false
  let released = false
  // Unattached tear materials share the damage view's lifetime with `shield` (which is always
  // attached under `root`), so `release(root)` cleans them up automatically on hot-swap.
  function release() {
    if (released) return
    released = true
    shield.removeEventListener('dispose', release)
    patches.splice(0).forEach(strike)
    tape.map?.dispose()
    tape.dispose()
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
  showDents([])
  flaps.forEach((_, i) => showTear(i))
  return Object.assign(view, { update, dispose })
  function update(p: Plane, dt: number) {
    const d = p.damage
    time += dt
    for (const f of broken) f.mesh.visible = f.worst > snaps || patches.some(({ flap }) => flap?.wing && flap.spot.position.x * f.side > 0)
    flaps.forEach((f, i) => (f.spot.visible = !!patches[i]?.flap))
    // A different damage object, as after a repair, is patched afresh.
    if (d !== applied) {
      applied = d
      for (const patch of patches) patch.tear = undefined
    }
    if (!work) {
      const next = shaped(d), spheres = changes(shape, next)
      if (spheres.length || next.hard !== shape.hard) work = bending(next, spheres)
    }
    // A small share of each frame.
    const start = performance.now(), spare = 1.6
    do
      if (measure()) late = shape.hard > 0 || shape.presses.length > 0
      else if (late) carry(), (late = false)
      else if (work?.next().done) work = undefined
      else if (!work) break
    while (performance.now() - start < spare)
    bend(d.parts.prop)
    // Tape and torn cloth lie on the skin as it ends up.
    if (!work) mend(d.tears)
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
