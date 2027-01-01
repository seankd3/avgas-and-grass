import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { smooth } from '../land'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { loft, type Point } from '../airframe/skin'
import { turtledeck } from '../airframe/fuselage'
import type { Finishes } from './materials'
import type { Placard } from './placards'
import type { CockpitControls } from './interaction'
import { Pendulum } from './hanging'

function cord(parent: T.Group, material: T.Material, radius: number, points: Point[], segments = 12) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)))
  mesh(parent, new T.TubeGeometry(path, segments, radius, 6), material)
}

type Press = (x: number, z: number) => number
type Frame = { p: T.Vector3; t: T.Vector3; side: T.Vector3; up: T.Vector3; along: number }

// A surface sampled on a rows × cols grid of [x, y, z, u, v]. `flip` turns the faces over.
function surface(rows: number, cols: number, sample: (i: number, j: number) => number[], flip: boolean) {
  const pos: number[] = [],
    uv: number[] = [],
    index: number[] = []
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const [x, y, z, u, v] = sample(i, j)
      pos.push(x, y, z)
      uv.push(u, v)
      const k = i * cols + j
      if (i && j)
        index.push(...(flip ? [k - cols - 1, k, k - 1, k - cols - 1, k - cols, k] : [k - cols - 1, k - 1, k, k - cols - 1, k, k - cols]))
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

// A boxed vinyl pad: a top panel sewn to a boxing strip at a piped seam, half sizes a × b and
// depth h, top facing +y. `press` moves the top panel in or out and dies away before the seam.
// The rings of the grid follow the rounded outline, so the seam stays continuous round each
// corner, and the UVs unfold the boxing strip outward from the top panel.
class Pad {
  static rings = 10
  readonly r: number
  readonly top: number
  constructor(
    readonly a: number,
    readonly b: number,
    readonly h: number,
    readonly press: Press,
  ) {
    this.r = Math.min(0.016, h / 6)
    this.top = h / 2 - 0.003
  }
  // The outline in the direction (dx, dz) on the unit square, rounded off as a superellipse.
  outline(inset: number, dx: number, dz: number) {
    const m = (Math.abs(dx) ** 7 + Math.abs(dz) ** 7) ** (1 / 7) || 1
    return [((this.a - inset) * dx) / m, ((this.b - inset) * dz) / m]
  }
  geometry(mirror = false) {
    const { r, top, h } = this
    const K = Pad.rings,
      arc = 2,
      side = 1,
      R = K + arc + side
    const reach = (r * Math.PI) / 2 + top - r
    const su = 2 * (this.a - r + reach),
      sv = 2 * (this.b - r + reach)
    const sampleGrid = (di: number, dj: number, upper: boolean) => {
      const k = Math.max(Math.abs(di), Math.abs(dj))
      const [ix, iz] = this.outline(r, k ? di / k : 0, k ? dj / k : 0)
      const [ox, oz] = this.outline(0, k ? di / k : 0, k ? dj / k : 0)
      const f = Math.min(1, k / K)
      let x = ix * f,
        z = iz * f,
        y = h / 2 - 0.003 * smooth(0.7, 1, f) + (upper ? this.press(x, z) * (1 - smooth(0.8, 1, f)) : 0),
        along = 0
      if (k > K) {
        // Over the seam and down the boxing strip, which bellies out a little at mid-depth.
        let out: number
        if (k - K <= arc) {
          const t = ((k - K) / arc) * (Math.PI / 2)
          out = Math.sin(t)
          y = top - r * (1 - Math.cos(t))
          along = r * t
        } else {
          const t = (k - K - arc) / side
          out = 1 + (0.003 / r) * Math.sin((t * Math.PI) / 2)
          y = (top - r) * (1 - t)
          along = (r * Math.PI) / 2 + t * (top - r)
        }
        x = ix + (ox - ix) * out
        z = iz + (oz - iz) * out
      }
      const n = Math.hypot(ox - ix, oz - iz) || 1
      const qx = k > K ? ix + ((ox - ix) / n) * along : x,
        qz = k > K ? iz + ((oz - iz) / n) * along : z
      const u = 0.5 + qx / su
      return [x, upper ? y : -y, z, mirror ? 1 - u : u, 0.5 - qz / sv]
    }
    const upper = surface(2 * R + 1, 2 * R + 1, (i, j) => sampleGrid(i - R, j - R, true), true)
    // Lower hidden face: flat centre + 3 boxing rings sharing the EXACT 8*R perimeter
    // boundary vertices of `upper` so the seam stays 100% watertight with ~3x fewer triangles.
    const ring: [number, number][] = []
    for (let j = -R; j < R; j++) ring.push([-R, j])
    for (let i = -R; i < R; i++) ring.push([i, R])
    for (let j = R; j > -R; j--) ring.push([R, j])
    for (let i = R; i > -R; i--) ring.push([i, -R])
    const N = ring.length
    const pos: number[] = [0, -h / 2, 0]
    const uv: number[] = [mirror ? 0.5 : 0.5, 0.5]
    const idx: number[] = []
    const scales = [K / R, (K + 1) / R, (K + arc) / R, 1]
    for (const sc of scales) {
      for (const [di, dj] of ring) {
        const [x, y, z, u, v] = sampleGrid(di * sc, dj * sc, false)
        pos.push(x, y, z)
        uv.push(u, v)
      }
    }
    // Centre fan to inner shoulder ring (outward normal -y).
    for (let s = 0; s < N; s++) {
      const a = 1 + s,
        b = 1 + ((s + 1) % N)
      idx.push(0, b, a)
    }
    // Quads from inner shoulder ring out to exact perimeter seam.
    for (let rIdx = 0; rIdx < scales.length - 1; rIdx++) {
      const base0 = 1 + rIdx * N,
        base1 = 1 + (rIdx + 1) * N
      for (let s = 0; s < N; s++) {
        const sn = (s + 1) % N
        const a0 = base0 + s,
          b0 = base0 + sn,
          a1 = base1 + s,
          b1 = base1 + sn
        idx.push(a0, b0, b1, a0, b1, a1)
      }
    }
    const lower = new T.BufferGeometry()
    lower.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    lower.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    lower.setIndex(idx)
    lower.computeVertexNormals()
    return mergeGeometries([upper, lower])!
  }
  // The piping cord along the seam of the top (or bottom) panel, one closed loop.
  welt(upper = true) {
    const { r, top } = this
    const c = Math.SQRT1_2,
      points: T.Vector3[] = []
    for (let s = 0; s < 48; s++) {
      const q = (s / 48) * 8,
        e = (q % 2) - 1,
        [dx, dz] = [
          [e, -1],
          [1, e],
          [-e, 1],
          [-1, -e],
        ][Math.floor(q / 2)]
      const [ix, iz] = this.outline(r, dx, dz)
      const [ox, oz] = this.outline(0, dx, dz)
      const n = Math.hypot(ox - ix, oz - iz)
      const y = top - r * (1 - c) + 0.0015
      points.push(
        new T.Vector3(ix + (ox - ix) * c + ((ox - ix) / n) * 0.0015, upper ? y : -y, iz + (oz - iz) * c + ((oz - iz) / n) * 0.0015),
      )
    }
    return new T.TubeGeometry(new T.CatmullRomCurve3(points, true), 64, 0.0042, 5, true)
  }
}

// The faces of some parts near a strap's line, as one body to lay the strap on with rays.
function body(parts: T.BufferGeometry[], near: (x: number, y: number, z: number) => boolean) {
  const kept: number[] = []
  for (const g of parts) {
    const pos = g.getAttribute('position'),
      index = g.getIndex()!
    for (let i = 0; i < index.count; i += 3) {
      const k = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
      const at = (get: (n: number) => number) => (get(k[0]) + get(k[1]) + get(k[2])) / 3
      if (near(at((n) => pos.getX(n)), at((n) => pos.getY(n)), at((n) => pos.getZ(n))))
        for (const n of k) kept.push(pos.getX(n), pos.getY(n), pos.getZ(n))
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(kept, 3))
  return new T.Mesh(g, new T.MeshBasicMaterial({ side: T.DoubleSide }))
}

// Where rays from outside first meet a body, and the surface's outward normal there. Each ray
// runs from its first point toward its second.
const caster = new T.Raycaster()
function drape(target: T.Mesh, rays: [T.Vector3, T.Vector3][], halfWidth = 0, disposeTarget = true) {
  const hits: { p: T.Vector3; n: T.Vector3 }[] = []
  const offsets = halfWidth > 0 ? [-halfWidth, 0, halfWidth] : [0]
  const probe = new T.Vector3()
  for (const [from, to] of rays) {
    const dir = to.clone().sub(from).normalize()
    caster.set(from, dir)
    const center = caster.intersectObject(target)[0]
    if (!center?.face) continue
    let bestDist = center.distance
    for (const dx of offsets) {
      if (dx === 0) continue
      probe.copy(from)
      probe.x += dx
      caster.set(probe, dir)
      const edge = caster.intersectObject(target)[0]
      if (edge && edge.distance < bestDist) bestDist = edge.distance
    }
    const p = bestDist < center.distance ? from.clone().addScaledVector(dir, bestDist) : center.point
    const n = center.face.normal.clone()
    hits.push({ p, n: n.dot(dir) > 0 ? n.negate() : n })
  }
  if (disposeTarget) target.geometry.dispose()
  return hits
}

// Lift constructed strap frames along their local `up` so both webbing edges and
// inter-frame chords clear curved vinyl channels and piping with zero intersection.
function fitClearance(target: T.Mesh, path: Frame[], halfWidth: number, clearance: number) {
  const probe = new T.Vector3()
  const down = new T.Vector3()
  const midP = new T.Vector3()
  const midSide = new T.Vector3()
  const midUp = new T.Vector3()
  const standOff = 0.08
  const stops = [-1, -0.5, 0, 0.5, 1]
  const needAt = (p: T.Vector3, side: T.Vector3, up: T.Vector3) => {
    down.copy(up).negate()
    let lift = 0
    for (const s of stops) {
      probe.copy(p).addScaledVector(side, s * halfWidth).addScaledVector(up, standOff)
      caster.set(probe, down)
      const hit = caster.intersectObject(target)[0]
      if (!hit) continue
      const need = clearance - (hit.distance - standOff)
      if (need > lift) lift = need
    }
    return lift
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const f of path) {
      const lift = needAt(f.p, f.side, f.up)
      if (lift > 0) f.p.addScaledVector(f.up, lift)
    }
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1]
      for (const t of [0.25, 0.5, 0.75]) {
        midP.lerpVectors(a.p, b.p, t)
        midSide.lerpVectors(a.side, b.side, t).normalize()
        midUp.lerpVectors(a.up, b.up, t).normalize()
        const lift = needAt(midP, midSide, midUp)
        if (lift > 0) {
          a.p.addScaledVector(a.up, lift)
          b.p.addScaledVector(b.up, lift)
        }
      }
    }
  }
  target.geometry.dispose()
  return path
}

// Lays a strap along points on a surface: tangent, sideways and surface-up at each point, and
// the length run so far. Normals are averaged with their neighbours so the strap lies calm.
function frames(path: { p: T.Vector3; n: T.Vector3 }[], lift: number): Frame[] {
  let along = 0
  return path.map(({ p, n }, i) => {
    const a = path[Math.max(0, i - 1)],
      b = path[Math.min(path.length - 1, i + 1)]
    const t = b.p.clone().sub(a.p).normalize()
    const up = n.clone().add(a.n).add(b.n)
    const side = t.clone().cross(up).normalize()
    up.crossVectors(side, t)
    if (i) along += p.distanceTo(path[i - 1].p)
    return { p: p.clone().addScaledVector(up, lift), t, side, up, along }
  })
}

// Webbing along a laid path, soft at its edges; `shift` moves it sideways, `rise` off the surface.
function webbing(parent: T.Group, material: T.Material, path: Frame[], width: number, thick: number, shift = 0, rise = 0) {
  const section = [
    [-0.5, 1],
    [0, 1.08],
    [0.5, 1],
    [0.5, -1],
    [-0.5, -1],
    [-0.5, 1],
  ]
  return mesh(
    parent,
    surface(
      path.length,
      section.length,
      (i, j) => {
        const { p, side, up, along } = path[i]
        const [w, d] = section[j]
        const at = p
          .clone()
          .addScaledVector(side, shift + w * width)
          .addScaledVector(up, rise + (d * thick) / 2)
        return [at.x, at.y, at.z, j / (section.length - 1), along / 0.5]
      },
      true,
    ),
    material,
  )
}

// A group sitting on a laid strap at `f`: x sideways, y along the strap, z off the surface.
function onStrap(parent: T.Group, f: Frame, rise: number) {
  const g = group(parent, ...f.p.clone().addScaledVector(f.up, rise).toArray())
  g.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(f.side, f.t, f.up))
  return g
}

// The vinyl pressed where a passenger sits: a broad hollow toward the back of the cushion, rimmed
// by shallow folds that run out from it.
const sat: Press = (x, z) => {
  const dx = x / 0.11,
    dz = (z - 0.045) / 0.085
  const d = Math.hypot(dx, dz),
    a = Math.atan2(dz, dx)
  const hollow = Math.exp(-0.5 * d * d)
  const folds = Math.cos(9 * a + 0.8 * Math.sin(2 * a)) * Math.exp(-(((d - 1.35) / 0.38) ** 2))
  return -0.0068 * hollow + 0.0011 * folds
}

// Sewn channels down the seatback that flatten out at the seams, sit a little fuller at the
// lumbar roll, and have been leaned flat across the shoulders.
const channels: Press = (x, z) => {
  const ph = x / 0.0856 + 0.5 - Math.floor(x / 0.0856 + 0.5)
  const band = smooth(-0.245, -0.175, z) * (1 - smooth(0.175, 0.24, z))
  const leaned = 1 - 0.5 * Math.exp(-((x / 0.14) ** 2) - ((z - 0.03) / 0.12) ** 2)
  return band * (0.0062 * Math.sin(Math.PI * ph) ** 0.55 * leaned + 0.003 * Math.exp(-(((z + 0.12) / 0.07) ** 2)))
}

function seat(fixed: T.Group, m: Finishes, z: number, mirror: boolean) {
  const base = group(fixed, 0, 0, z)
  const cushion = new Pad(0.2315, 0.2125, 0.104, sat)
  const bottom = [cushion.geometry(mirror), cushion.welt()]
  for (const g of bottom) mesh(base, g, m.seat)
  const back = group(base, 0, 0.29, 0.176)
  back.rotation.x = 0.14
  // Built with its top panel facing forward (-z) and its length up the seatback.
  const rest = new Pad(0.23, 0.278, 0.098, channels)
  const turn = (g: T.BufferGeometry) => g.rotateX(-Math.PI / 2)
  const upright = [rest.geometry(mirror), rest.welt(true), rest.welt(false)].map(turn)
  for (const g of upright) mesh(back, g, m.seat)
  const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
  for (const s of [-1, 1]) {
    rod(base, m.frame, [s * 0.174, -0.315, -0.147], [s * 0.174, 0.013, 0.128], 0.013)
    rod(base, m.frame, [s * 0.174, -0.315, 0.147], [s * 0.174, 0.013, -0.128], 0.013)
    // Shoulder harness: up the face of the seatback, over its top edge and down behind it.
    const x = (y: number) => s * (0.11 - 0.1247 * Math.min(y, 0.215))
    const rays: [T.Vector3, T.Vector3][] = []
    for (let i = 0; i <= 18; i++) {
      const y = -0.235 + (i / 18) * 0.45
      rays.push([v(x(y), y, -0.2), v(x(y), y, 0)])
    }
    for (let i = 1; i < 18; i++) {
      const a = (i / 18) * Math.PI
      rays.push([v(x(0.215), 0.215 + 0.2 * Math.sin(a), -0.2 * Math.cos(a)), v(x(0.215), 0.215, 0)])
    }
    for (let i = 0; i <= 6; i++) {
      const y = 0.215 - (i / 6) * 0.14
      rays.push([v(x(0.215), y, 0.2), v(x(0.215), y, 0)])
    }
    const shoulder = body(upright, (px, py) => Math.abs(px - x(py)) < 0.056)
    const harness = fitClearance(shoulder, frames(drape(shoulder, rays, 0.0235, false), 0.0019), 0.0235, 0.0036)
    webbing(back, m.webbing, harness, 0.047, 0.0032)
    const front = harness.slice(0, 19)
    for (const a of [-1, 1]) webbing(back, m.stitch, front, 0.0012, 0.0006, a * 0.02, 0.0017)
    // A doubled end below the slide adjuster.
    const slide = front.reduce((a, b) => (Math.abs(b.p.y - 0.062) < Math.abs(a.p.y - 0.062) ? b : a))
    webbing(back, m.webbing, front.filter((f) => Math.abs(f.p.y - 0.026) < 0.036), 0.045, 0.0026, 0, 0.0028)
    const adjuster = onStrap(back, slide, 0.0055)
    for (const a of [-1, 1]) {
      box(adjuster, m.metal, a * 0.026, 0, 0, 0.006, 0.042, 0.006)
      box(adjuster, m.metal, 0, a * 0.018, 0, 0.052, 0.006, 0.006)
    }
    // Lap belt: from a bracket on the seat frame, over the cushion's side and lying across it to
    // the buckle in the hollow. It follows the vinyl until the line to the bracket leaves it.
    const anchor = v(s * 0.24, -0.07, 0.058)
    const lap: [T.Vector3, T.Vector3][] = []
    const across = (t: number) => v(s * (0.03 + 0.225 * t), 0.2, -0.005 + 0.065 * t)
    for (let i = 0; i <= 28; i++) lap.push([across(i / 28), across(i / 28).setY(-0.2)])
    const line = new T.Line3(across(0).setY(0), across(1).setY(0)),
      closest = new T.Vector3()
    const under = body(bottom, (px, _, pz) => line.closestPointToPoint(v(px, 0, pz), true, closest).distanceTo(v(px, 0, pz)) < 0.035)
    const lying = drape(under, lap, 0, false)
    const angle = (h: { p: T.Vector3 }) => (h.p.y - anchor.y) / Math.hypot(h.p.x - anchor.x, h.p.z - anchor.z)
    const leave = lying.reduce((best, h, i) => (angle(h) > angle(lying[best]) ? i : best), 0)
    const path = lying.slice(0, leave + 1)
    const off = path[leave]
    for (let i = 1; i <= 6; i++) {
      const p = off.p.clone().lerp(anchor, i / 6)
      path.push({ p, n: v(s, 0.25, 0).normalize().lerp(off.n, 1 - i / 6) })
    }
    const belt = fitClearance(under, frames(path, 0.0019), 0.0225, 0.0024)
    webbing(base, m.webbing, belt, 0.045, 0.0032)
    box(base, m.metal, s * 0.207, -0.07, 0.058, 0.07, 0.006, 0.022)
    // One half of the buckle at the belt's end, its lever plate on top.
    const latch = onStrap(base, belt[Math.min(2, belt.length - 1)], 0.0072)
    box(latch, m.metal, 0, -0.004, 0, 0.054, 0.06, 0.011)
    box(latch, m.rim, 0, -0.004, 0.0062, 0.037, 0.044, 0.0016)
  }
}

// The cloth ceiling over the package tray. It hangs a hand's thickness inside the turtledeck from
// window to window, sewn over three bows and sagging a little between them, and turns down at both
// ends: over the frame behind the seats, and to the back wall of the tray.
function headliner(fixed: T.Group, m: Finishes) {
  const front = 0.834, back = 1.284, inset = 0.011, bays = 3, rows = 6 * bays + 1, cols = 33
  const at = (row: number, col: number, more = 0): Point => {
    const t = row / (rows - 1), across = 2 * (col / (cols - 1)) - 1
    const [x, y] = turtledeck(T.MathUtils.lerp(front, back, t), across)
    const sag = 0.009 * Math.sin(Math.PI * t * bays) ** 2 * (1 - across ** 6) + 0.0012 * Math.sin(17 * across + 9 * t)
    return [x * (1 - (inset * 1.5) / 0.4), y - inset - sag - more, T.MathUtils.lerp(front, back, t)]
  }
  loft(fixed, m.fabric, rows, cols, (i, j) => [...at(i, j), j / (cols - 1), i / (rows - 1)], true)
  // The bows' seams, and the welt along each window rail.
  for (let k = 0; k <= bays; k++)
    cord(fixed, k % bays ? m.stitch : m.frame, k % bays ? 0.0022 : 0.007, Array.from({ length: 17 }, (_, i) => at(k * 6, i * 2, k % bays ? 0 : 0.004)), 40)
  for (const col of [0, cols - 1]) cord(fixed, m.seal, 0.005, Array.from({ length: 7 }, (_, i) => at(i * 3, col)), 18)
  // Valances: down from the cabin roof to the front bow, and from the back bow to the tray's wall.
  loft(fixed, m.fabric, 2, cols, (i, j) => {
    const [x, y] = at(0, j)
    return [i ? x : x * 0.97, i ? y : 1.006, front - 0.002, j / (cols - 1), i * 0.35]
  })
  loft(fixed, m.fabric, 4, cols, (i, j) => {
    const [x, y] = at(rows - 1, j), t = i / 3
    return [x, T.MathUtils.lerp(y, 0.44, t), back + 0.002 * Math.sin(j * 0.9) * t, j / (cols - 1), t]
  })
}

function baggage(fixed: T.Group, m: Finishes, label: Placard) {
  // Open shelf inside the glazed turtledeck. Keep everything below the
  // sloping fabric roof and aft of the rear passenger's shoulder harness.
  const shelf = group(fixed, 0, 0.46, 1.065)
  headliner(fixed, m)
  box(shelf, m.pad, 0, -0.015, 0, 0.7, 0.03, 0.442)
  mesh(shelf, new RoundedBoxGeometry(0.59, 0.232, 0.335, 2, 0.088), m.fabric, 0, 0.115, -0.018)
  for (const s of [-1, 1]) {
    const x = s * 0.175
    box(shelf, m.webbing, x, 0.113, -0.197, 0.047, 0.255, 0.007).rotation.x = 0.26
    box(shelf, m.webbing, x, 0.236, 0.004, 0.047, 0.006, 0.35)
    box(shelf, m.metal, x, 0.154, -0.191, 0.059, 0.033, 0.014).rotation.x = 0.26
    box(shelf, m.seal, x, 0.157, -0.2, 0.04, 0.015, 0.005)
  }
  label(shelf, 'cargo', 0.232, 0.038, 0, 0.193, -0.189).rotation.y = Math.PI
  cord(shelf, m.rubber, 0.009, [
    [-0.072, 0.089, -0.182],
    [-0.04, 0.053, -0.214],
    [0.04, 0.053, -0.214],
    [0.072, 0.089, -0.182],
  ])
}

// The headset hangs on a hook behind the pilot's left shoulder, where the
// dog sits with its back to it. A takes it down and puts it on
// (the cabin goes quiet and the radio clear); A at the empty hook hangs it back.
function headset(fixed: T.Group, root: T.Group, m: Finishes, interaction: CockpitControls) {
  const hook = group(fixed, -0.284, 0.93, 0.525)
  const hang = group(root, -0.284, 0.93, 0.525)
  rod(hook, m.metal, [-0.025, 0.092, 0], [-0.025, -0.01, 0], 0.005)
  cord(hook, m.metal, 0.005, [
    [-0.025, 0, 0],
    [-0.02, -0.017, 0],
    [0.015, -0.017, 0],
    [0.022, 0, 0],
  ])
  const phones = group(hang)
  phones.rotation.y = -0.48
  const shell = m.rim.clone()
  shell.color.setHex(0x91a890)
  shell.metalness = 0.16
  for (const s of [-1, 1]) {
    cord(phones, m.metal, 0.0034, [
      [s * 0.103, -0.146, 0],
      [s * 0.101, -0.062, 0],
      [s * 0.075, -0.016, 0],
      [0, 0.002, 0],
    ])
    const cup = group(phones, s * 0.089, -0.171, 0)
    cup.rotation.z = -s * 0.17
    sphere(cup, shell, s * 0.01, 0, 0, 0.031, 0.065, 0.052)
    sphere(cup, m.seal, -s * 0.016, 0, 0, 0.02, 0.064, 0.053)
    sphere(cup, m.rubber, -s * 0.029, 0, 0, 0.009, 0.046, 0.036)
    for (const a of [-1, 1]) {
      rod(cup, m.rim, [s * 0.014, 0.06, 0], [s * 0.014, 0.01, a * 0.052], 0.004)
      rod(cup, m.metal, [s * 0.014, 0.01, a * 0.048], [s * 0.014, 0.01, a * 0.056], 0.007)
    }
    rod(cup, m.rim, [s * 0.039, 0.005, 0], [s * 0.046, 0.005, 0], 0.018, 0.016, 16)
  }
  mesh(phones, new RoundedBoxGeometry(0.134, 0.022, 0.045, 2, 0.01), m.seal)
  // The microphone is swung up beside the band while the set hangs, on the window's side.
  cord(phones, m.rim, 0.004, [
    [-0.135, -0.168, 0],
    [-0.133, -0.087, -0.038],
    [-0.106, -0.031, -0.055],
    [-0.062, -0.002, -0.058],
  ])
  sphere(phones, m.seal, -0.05, 0.001, -0.058, 0.024, 0.014, 0.015).rotation.z = 0.3
  // The lead stays in its jack at the bottom and follows the ear cup it comes from at the top.
  const plug = new T.Vector3(-0.086, -0.575, -0.119),
    cup = new T.Vector3(-0.071, -0.2, -0.05)
  const lead = group(root, hang.position.x + plug.x, hang.position.y + plug.y, hang.position.z + plug.z)
  const fromPlug = (x: number, y: number, z: number): [number, number, number] => [x - plug.x, y - plug.y, z - plug.z]
  cord(lead, m.seal, 0.003, [
    fromPlug(cup.x, cup.y, cup.z),
    fromPlug(-0.067, -0.35, 0),
    fromPlug(-0.061, -0.564, -0.016),
    fromPlug(-0.064, -0.586, -0.09),
    [0, 0, 0],
  ], 22)
  const rest = cup.clone().sub(plug).normalize(),
    swung = new T.Vector3()
  interaction.hanging.add(new Pendulum(0.17, { left: 0.1, right: 0.2, fore: 0.35, aft: 0.35 }), (turn) => {
    hang.quaternion.copy(turn)
    swung.copy(cup).applyQuaternion(turn).sub(plug).normalize()
    lead.quaternion.setFromUnitVectors(rest, swung)
  })
  interaction.bind('headset', hang, [-0.03, -0.15, 0], 0.09, (s) => {
    hang.visible = lead.visible = !s.headset
  })
}

// A trolling spoon on a loop of leader, hung off the windshield header out to the right of the view.
function charm(root: T.Group, m: Finishes, interaction: CockpitControls) {
  const spoon = group(root, 0.205, 1.004, -0.535)
  rod(spoon, m.seal, [0, 0, 0], [0, -0.058, 0], 0.0011, 0.0011, 5)
  sphere(spoon, m.red, 0, -0.061, 0, 0.0055, 0.0055, 0.0055)
  rod(spoon, m.metal, [0, -0.066, 0], [0, -0.074, 0], 0.0016, 0.0016, 6)
  sphere(spoon, m.metal, 0, -0.096, 0, 0.0115, 0.023, 0.0028)
  sphere(spoon, m.red, 0, -0.09, 0.0016, 0.0048, 0.0105, 0.002)
  bake(spoon, true)
  spoon.name = 'Charm'
  interaction.hanging.add(new Pendulum(0.095, { left: 0.9, right: 0.8, fore: 0.45, aft: 0.9 }, 1.1), (turn) => spoon.quaternion.copy(turn))
}

export function outfit(fixed: T.Group, root: T.Group, m: Finishes, label: Placard, interaction: CockpitControls) {
  seat(fixed, m, 0.09, true)
  seat(fixed, m, 0.556, false)
  baggage(fixed, m, label)
  headset(fixed, root, m, interaction)
  charm(root, m, interaction)
  // A half-drawn canvas roller blind under the rear of the skylight.
  const shade = group(fixed, 0, 0.998, 0.602)
  rod(shade, m.metal, [-0.316, 0, 0], [0.316, 0, 0], 0.009)
  rod(shade, m.fabric, [-0.282, 0, 0], [0.282, 0, 0], 0.025, 0.025, 24)
  loft(shade, m.fabric, 17, 9, (i, j) => {
    const u = i / 16,
      v = j / 8
    return [
      (u - 0.5) * 0.56,
      -0.024 - 0.011 * Math.sin(v * Math.PI) + 0.002 * Math.sin(i * 1.9),
      -v * 0.42,
      u,
      v,
    ]
  })
  rod(shade, m.frame, [-0.299, -0.024, -0.42], [0.299, -0.024, -0.42], 0.008)
  for (const s of [-1, 1]) {
    box(shade, m.rim, s * 0.305, 0, 0, 0.018, 0.042, 0.032)
    rod(shade, m.metal, [s * 0.296, -0.024, -0.42], [s * 0.309, 0.017, -0.42], 0.005)
  }
  cord(shade, m.webbing, 0.004, [
    [-0.035, -0.024, -0.42],
    [0, -0.06, -0.426],
    [0.035, -0.024, -0.42],
  ])
  label(fixed, 'trim', 0.151, 0.033, -0.35, 1.016, 0.094).rotation.set(
    Math.PI / 2,
    Math.PI / 2,
    0,
    'YXZ',
  )
}
