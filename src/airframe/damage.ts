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
  // Taped, two strips of silver duct tape rubbed down over the hole instead.
  const tearGroup = new T.Group()
  tearGroup.name = 'Damage: tears'
  root.add(tearGroup)
  const hole = new T.MeshStandardMaterial({ color: 0x0b0a08, roughness: 1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 })
  const tape = ductTape()
  const linen = m.linen.clone()
  linen.side = T.DoubleSide
  type Flap = { pivot: T.Group; phase: number; wing: boolean }
  let flaps: Flap[] = []
  let tearKey = ''
  // The skin as it stands now round a tear, seen square on from outside: from above for a wing, from
  // the side for the fuselage. Gives the outermost sheet at a place on that view, and which way it faces.
  function facing(at: T.Vector3, wing: boolean, reach: number) {
    const side = Math.sign(at.x) || 1, near: number[] = []
    const view = (arr: ArrayLike<number>, i: number) => (wing ? [arr[i], arr[i + 2], arr[i + 1]] : [arr[i + 2], arr[i + 1], arr[i] * side])
    const [ca, cb] = view([at.x, at.y, at.z], 0)
    for (const { mesh, box } of skins) {
      if (mesh.geometry.index || (mesh.material as T.Material).transparent) continue
      if (!box.intersectsSphere(new T.Sphere(at, reach + 0.6))) continue
      const arr = mesh.geometry.getAttribute('position').array as Float32Array
      for (let i = 0; i < arr.length; i += 9) {
        if (Math.abs(arr[i] - at.x) + Math.abs(arr[i + 1] - at.y) + Math.abs(arr[i + 2] - at.z) > 3 * reach + 1) continue
        const [a, b, c] = [view(arr, i), view(arr, i + 3), view(arr, i + 6)]
        if (Math.min(a[0], b[0], c[0]) > ca + reach || Math.max(a[0], b[0], c[0]) < ca - reach) continue
        if (Math.min(a[1], b[1], c[1]) > cb + reach || Math.max(a[1], b[1], c[1]) < cb - reach) continue
        near.push(...a, ...b, ...c)
      }
    }
    return (u: number, v: number) => {
      let best: { p: T.Vector3; n: T.Vector3 } | undefined, high = wing ? at.y - 0.4 : 0.02
      for (let i = 0; i < near.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = near.slice(i, i + 9)
        const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        // Nearly edge on: a rib's end or a tube's flank, never the skin.
        if (Math.abs(d) < 1e-9 || Math.abs(d) < 0.5 * Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), d)) continue
        const s = ((u - ax) * (cy - ay) - (cx - ax) * (v - ay)) / d, t = ((bx - ax) * (v - ay) - (u - ax) * (by - ay)) / d
        if (s < -1e-4 || t < -1e-4 || s + t > 1.0001) continue
        const h = az + s * (bz - az) + t * (cz - az)
        if (h <= high) continue
        high = h
        const n = new T.Vector3(-((bz - az) * (cy - ay) - (cz - az) * (by - ay)) / d, -((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / d, 1).normalize()
        best = wing ? { p: new T.Vector3(u, h, v), n: new T.Vector3(n.x, n.z, n.y) } : { p: new T.Vector3(h * side, v, u), n: new T.Vector3(n.z * side, n.y, n.x) }
      }
      return best
    }
  }
  // A strip laid on the skin from its middle out. Past the skin's edge it is cut off short.
  function strip(skinAt: ReturnType<typeof facing>, u: number, v: number, long: number, wide: number, turn: number, lift: number) {
    const cols = 17, rows = 5, half = (cols - 1) / 2, mid = (rows - 1) / 2
    const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    const hit = (i: number, j: number) => {
      const a = ((i - half) / (cols - 1)) * long, b = ((j - mid) / (rows - 1)) * wide
      return skinAt(u + a * Math.cos(turn) - b * Math.sin(turn), v + a * Math.sin(turn) + b * Math.cos(turn))
    }
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        let on = hit(i, j)
        for (let k = i, l = j; !on && (k !== half || l !== mid); ) {
          if (k !== half) k += Math.sign(half - k)
          else l += Math.sign(mid - l)
          on = hit(k, l)
        }
        if (!on) return undefined
        // Tape bridges the weave and lifts in small ruckles where it was pulled on.
        const ruck = 0.0007 * Math.sin(i * 2.4 + j * 0.9 + turn * 5)
        position.push(...on.p.addScaledVector(on.n, lift + ruck).toArray())
        normal.push(...on.n.toArray())
        uv.push(((i / (cols - 1)) * long) / 0.2, j / (rows - 1))
        const k = i * rows + j
        if (i && j) index.push(k - rows - 1, k - 1, k, k - rows - 1, k, k - rows)
      }
    // A wing is looked down on and a side looked in on, so the strip may be wound either way: face it out.
    const [p, q, r] = index.slice(0, 3).map((k) => new T.Vector3().fromArray(position, 3 * k))
    if (q.sub(p).cross(r.sub(p)).dot(new T.Vector3().fromArray(normal)) < 0) index.reverse()
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.setIndex(index)
    const piece = new T.Mesh(g, tape)
    piece.receiveShadow = true
    return piece
  }
  function buildTears(tears: State['tears']) {
    for (const o of [...tearGroup.children]) {
      tearGroup.remove(o)
      o.traverse((x) => (x as T.Mesh).geometry?.dispose())
    }
    flaps = []
    tears.forEach((t, n) => {
      const at = toModel(t.at)
      const wing = Math.abs(t.at[2]) > 0.6
      const skinAt = facing(at, wing, t.size + 0.5)
      // The record says roughly where. Put it on the skin, higher up the side if the belly has curved away.
      const u = wing ? at.x : at.z
      let v = wing ? at.z : at.y, on = skinAt(u, v)
      for (let k = 0; !on && !wing && k < 12; k++) on = skinAt(u, (v += 0.04))
      if (on && !wing) for (let k = 0; k < 3 && skinAt(u, v + 0.05) && !skinAt(u, v - 0.12); k++) on = skinAt(u, (v += 0.05))
      const spot = new T.Group()
      const n0 = on?.n ?? (wing ? new T.Vector3(0, 1, 0) : new T.Vector3(Math.sign(t.at[2]), 0, 0))
      spot.position.copy(on?.p ?? at).addScaledVector(n0, 0.004)
      // Its own y runs forward on a wing and up on a side, along the skin.
      const y = new T.Vector3(0, wing ? 0 : 1, wing ? -1 : 0).addScaledVector(n0, -(wing ? -n0.z : n0.y)).normalize()
      spot.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(n0), y, n0))
      if (t.taped) {
        const turn = (n % 3) * 0.4 - 0.4
        for (const [long, wide, angle, lift] of [[1.15, 0.36, turn, 0.0016], [0.9, 0.3, turn + 1.2, 0.0026]]) {
          const piece = strip(skinAt, u, v, t.size * long, Math.min(0.12, t.size * wide), angle, lift)
          if (piece) tearGroup.add(piece)
        }
        return
      }
      tearGroup.add(spot)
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
