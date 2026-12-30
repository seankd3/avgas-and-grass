import * as T from 'three'
import type { Plane } from '../flight'
import { canvas, texture, type Finishes } from '../cockpit/materials'
import { clamp, random, smooth } from '../land'
import { propeller as disc } from '../sim/gear'
import type { Dent, State } from '../sim/damage'

// What the damage looks like on N72AK (src/sim/damage holds what it is). Dents push the skin's
// own vertices in where something hit, buckling it into creased facets; the
// propeller's blades curl back from where they struck; torn fabric flaps in the slipstream and
// taped tears show their tape; a cracked windshield shows its cracks. The gear legs bend and fold
// in src/airframe/gear.ts. Aircraft axes are x right, y up, z aft: body axes (forward, up, right)
// map to (right, up, −forward).
const toModel = (b: readonly number[], out = new T.Vector3()) => out.set(b[2], b[1], -b[0])

type Skin = {
  mesh: T.Mesh
  position: Float32Array // as built
  normal?: Float32Array
  box: T.Box3
}

export function damageView(root: T.Group, body: T.Group, m: Finishes) {
  const skins: Skin[] = []
  // Meshes the moving-parts batch drew copies of: tell it when their vertices move.
  const view = { batches: undefined as { reshape(mesh: T.Mesh): void } | undefined }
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
  function crush(x: number, y: number, z: number, reach: number, depth: number, sign: number, out: T.Vector3) {
    const rx = x - centre.x, ry = y - centre.y, rz = z - centre.z
    const q = (rx * rx + ry * ry + rz * rz) / (reach * reach)
    if (depth <= 0 || q >= 1) return
    const w = (1 - q) ** 2
    const along = rx * push.x + ry * push.y + rz * push.z
    const sx = rx - along * push.x, sy = ry - along * push.y, sz = rz - along * push.z
    const folds = 0.6 * crease(x * 9 + z * 24 + y * 6) + 0.4 * crease(y * 31 - x * 23 + z * 15)
    const buckle = Math.min(0.055, 0.3 * depth) * Math.sqrt(w) * (folds - 0.3)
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
          for (let j = 0; j < 3; j++) normals.setXYZ(t + j, v.x, v.y, v.z)
        }
      if (normals) normals.needsUpdate = true
      g.computeBoundingSphere()
      reshape(s.mesh)
    }
  }
  function restoreSkins() {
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
  // Taped, a strip of grey duct tape over the hole instead.
  const tearGroup = new T.Group()
  tearGroup.name = 'Damage: tears'
  root.add(tearGroup)
  const hole = new T.MeshStandardMaterial({ color: 0x0b0a08, roughness: 1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 })
  const tape = new T.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.5, metalness: 0.3, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 })
  const linen = m.linen.clone()
  linen.side = T.DoubleSide
  type Flap = { pivot: T.Group; phase: number; wing: boolean }
  let flaps: Flap[] = []
  let tearKey = ''
  function buildTears(tears: State['tears']) {
    for (const o of [...tearGroup.children]) {
      tearGroup.remove(o)
      o.traverse((x) => (x as T.Mesh).geometry?.dispose())
    }
    flaps = []
    tears.forEach((t, n) => {
      const at = toModel(t.at)
      const wing = Math.abs(t.at[2]) > 0.6
      const spot = new T.Group()
      spot.position.copy(at)
      // Wing tears lie on the top skin; fuselage tears on the side, facing out.
      if (wing) spot.position.y += 0.004
      else spot.rotation.set(0, (Math.sign(t.at[2]) * Math.PI) / 2, 0)
      tearGroup.add(spot)
      const flat = new T.Group()
      if (wing) flat.rotation.x = -Math.PI / 2
      spot.add(flat)
      if (t.taped) {
        const strip = new T.Mesh(new T.PlaneGeometry(t.size * 1.15, t.size * 0.42), tape)
        strip.rotation.z = (n % 3) * 0.4 - 0.4
        flat.add(strip)
        const cross = new T.Mesh(new T.PlaneGeometry(t.size * 0.9, t.size * 0.3), tape)
        cross.rotation.z = strip.rotation.z + 1.2
        cross.position.z = 0.001
        flat.add(cross)
        return
      }
      const gap = new T.Mesh(new T.CircleGeometry(t.size * 0.42, 9), hole)
      gap.scale.y = 0.6
      flat.add(gap)
      // The flap is hinged on its forward edge so the air lifts and beats it.
      const pivot = new T.Group()
      pivot.position.set(0, t.size * 0.25, 0.002)
      flat.add(pivot)
      const piece = new T.Mesh(new T.PlaneGeometry(t.size * 0.8, t.size * 0.55, 3, 2), linen)
      piece.position.y = -t.size * 0.27
      const g = piece.geometry.getAttribute('position') as T.BufferAttribute
      const rng = random(77 + n)
      for (let i = 0; i < g.count; i++) g.setZ(i, (rng() - 0.5) * 0.02)
      piece.castShadow = true
      pivot.add(piece)
      flaps.push({ pivot, phase: n * 1.7, wing })
    })
  }

  // The windshield's cracks: a star from the hit and long runners across the Plexiglas.
  const cracks = canvas(512, 512)
  const rng = random(4051)
  cracks.strokeStyle = 'rgba(235,240,245,0.95)'
  cracks.lineCap = 'round'
  const star = (cx: number, cy: number, n: number, reach: number) => {
    for (let i = 0; i < n; i++) {
      let x = cx,
        y = cy,
        angle = (i / n) * Math.PI * 2 + rng() * 0.5
      cracks.lineWidth = 1.2 + rng() * 1.4
      cracks.beginPath()
      cracks.moveTo(x, y)
      const steps = 6 + Math.floor(rng() * 8)
      for (let k = 0; k < steps; k++) {
        angle += (rng() - 0.5) * 0.5
        x += Math.cos(angle) * reach * (0.5 + rng())
        y += Math.sin(angle) * reach * (0.5 + rng())
        cracks.lineTo(x, y)
      }
      cracks.stroke()
    }
    cracks.fillStyle = 'rgba(240,244,248,0.55)'
    cracks.beginPath()
    cracks.arc(cx, cy, 6 + rng() * 6, 0, Math.PI * 2)
    cracks.fill()
  }
  star(300, 330, 13, 22)
  star(150, 220, 7, 14)
  const glassCrack = new T.MeshStandardMaterial({
    map: texture(cracks),
    transparent: true,
    depthWrite: false,
    roughness: 0.3,
    opacity: 0,
    side: T.DoubleSide,
  })
  // The windshield's own corners (src/cockpit/interior.ts glazing), a few millimetres outboard.
  const post = (s: number) => [s * 0.397, 0.329, -0.923]
  const header = (s: number) => [s * 0.397, 1.014, -0.566]
  const shield = new T.BufferGeometry()
  shield.setAttribute('position', new T.Float32BufferAttribute([...post(-1), ...post(1), ...header(1), ...header(-1)], 3))
  shield.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  shield.setIndex([0, 1, 2, 0, 2, 3])
  shield.computeVertexNormals()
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
    for (const o of [...tearGroup.children]) {
      tearGroup.remove(o)
      o.traverse((x) => (x as T.Mesh).geometry?.dispose())
    }
    hole.dispose()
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
      if (appliedDents.size) restoreSkins()
      appliedDents.clear()
      applied = d
      tearKey = ''
      pressed = -1
    }
    if (time - pressed > 0.12)
      for (const dent of d.dents) {
        const done = appliedDents.get(dent) ?? 0
        if (dent.depth - done > 0.002) {
          press(dent, done)
          appliedDents.set(dent, dent.depth)
          pressed = time
        }
      }
    bend(d.parts.prop)
    const key = d.tears.map((t) => (t.taped ? 'T' : 'o') + t.at.join()).join('|')
    if (key !== tearKey) {
      tearKey = key
      buildTears(d.tears)
    }
    // The slipstream and the airspeed beat the flaps; parked, they stir in the breeze.
    const blow = clamp(p.speed / 25) + 0.4 * clamp(p.rpm / 2400)
    for (const f of flaps) {
      const lift = 0.15 + 1.1 * blow
      const beat = Math.sin(time * (6 + 26 * blow) + f.phase) * (0.12 + 0.35 * blow) + Math.sin(time * 41 + f.phase * 3) * 0.08 * blow
      f.pivot.rotation.x = -(lift + beat) * (f.wing ? 1 : 0.7)
    }
    crack.visible = d.parts.windshield > 0.12
    glassCrack.opacity = 0.35 + 0.65 * smooth(0.12, 0.8, d.parts.windshield)
  }
}
