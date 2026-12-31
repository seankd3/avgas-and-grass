import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { damageView } from './damage'
import { cloth } from './finish'
import { Plane } from '../flight'
import { intact } from '../sim/damage'

vi.stubGlobal('document', {
  createElement() {
    const canvas = { width: 0, height: 0, getContext: () => ctx }
    const ctx: object = new Proxy({ canvas }, { get: (o, k) => Reflect.get(o, k) ?? (() => ({ addColorStop() {} })) })
    return canvas
  },
})

/** A nose of fine sheet, like the cowl, with the propeller's hub ahead of it. */
function airplane() {
  const root = new T.Group(), body = new T.Group(), hub = new T.Group(), prop = new T.Group()
  prop.name = 'Propeller blades'
  prop.add(new T.Mesh(new T.BoxGeometry(0.1, 1.9, 0.02).toNonIndexed()))
  hub.position.set(0, 0.034, -2.101)
  hub.add(prop)
  const nose = new T.Mesh(new T.SphereGeometry(0.4, 48, 48).toNonIndexed(), new T.MeshStandardMaterial({ name: cloth }))
  nose.geometry.scale(1, 1, 2).translate(0, -0.1, -1.2)
  body.add(nose)
  root.add(body, hub)
  const view = damageView(root, body, { linen: new T.MeshStandardMaterial() } as never)
  return { root, view, hub, skin: nose.geometry.getAttribute('position') as T.BufferAttribute }
}
/** Long enough for the skin to finish bending: that is spread over frames. */
const settle = (view: ReturnType<typeof damageView>, p: Plane) => {
  for (let i = 0; i < 400; i++) view.update(p, 1)
}
const struck = (depth: number) => ({ at: [1.78, -0.36, 0] as [number, number, number], dir: [-1, 0, 0] as [number, number, number], depth, radius: 0.5 })

it('crumples a crushed nose without shredding it, and carries the propeller back', () => {
  const { view, hub, skin } = airplane()
  const built = Float32Array.from(skin.array), p = new Plane()
  p.damage = intact()
  p.damage.dents.push(struck(0.6))
  settle(view, p)
  let most = 0, stretched = 0
  const edge = (from: ArrayLike<number>, i: number, j: number) => Math.hypot(from[i * 3] - from[j * 3], from[i * 3 + 1] - from[j * 3 + 1], from[i * 3 + 2] - from[j * 3 + 2])
  for (let i = 0; i < skin.count; i++) {
    most = Math.max(most, skin.array[i * 3 + 2] - built[i * 3 + 2])
    const j = i % 3 === 2 ? i - 2 : i + 1
    stretched = Math.max(stretched, edge(skin.array, i, j) - edge(built, i, j))
  }
  expect(most).toBeGreaterThan(0.3)
  expect(stretched).toBeLessThan(0.05) // no spike longer than a hand's width out of the sheet
  expect(hub.position.z).toBeGreaterThan(-2.0)
  expect(hub.position.z).toBeLessThan(-1.5)
  // Fixed in the shop, it is as built.
  p.damage = intact()
  settle(view, p)
  expect(Float32Array.from(skin.array)).toEqual(built)
  expect(hub.position.z).toBeCloseTo(-2.101, 6)
})

it('spreads a crash over frames, and shows nothing until all of it is bent', () => {
  const { view, skin } = airplane(), built = Float32Array.from(skin.array), p = new Plane()
  p.damage = intact()
  p.damage.dents.push(struck(0.6))
  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 0.5))
  try {
    let frames = 0
    const sent = skin.version
    while (frames < 1000 && skin.version === sent) view.update(p, 1 / 60), frames++
    expect(frames).toBeGreaterThan(5)
    expect(skin.array.some((x, i) => x !== built[i])).toBe(true)
    const bent = Float32Array.from(skin.array)
    settle(view, p)
    expect(Float32Array.from(skin.array)).toEqual(bent)
  } finally {
    clock.mockRestore()
  }
})

it('ends the same however slowly a dent deepens', () => {
  const shape = (steps: number[]) => {
    const { view, skin } = airplane(), p = new Plane(), dent = struck(0)
    p.damage = intact()
    p.damage.dents.push(dent)
    for (const depth of steps) {
      dent.depth = depth
      settle(view, p)
    }
    return skin.array
  }
  const once = shape([0.5]), slowly = shape([0.1, 0.2, 0.35, 0.5])
  for (let i = 0; i < once.length; i++) expect(Math.abs(once[i] - slowly[i])).toBeLessThan(1e-5)
})

/** The whole way round, a strip's triangles face the way its skin does. */
function facesOut({ geometry: { attributes: { position, normal }, index } }: T.Mesh) {
  const n = new T.Vector3()
  let area = 0
  for (let i = 0; i < index!.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new T.Vector3().fromBufferAttribute(position, index!.getX(i + k)))
    const facing = b.sub(a).cross(c.sub(a)).dot(n.fromBufferAttribute(normal, index!.getX(i))) / 2
    expect(facing).toBeGreaterThan(-1e-7)
    area += facing
  }
  return area
}

it('rubs the tape down onto the skin, however the skin curves', () => {
  const { root, view } = airplane(), p = new Plane()
  p.damage = intact()
  for (const side of [-1, 1]) p.damage.tears.push({ at: [1.2, -0.1, side * 0.36], size: 0.4, taped: true })
  const strips = root.getObjectByName('Damage: tears')!.children as T.Mesh[]
  // One tear a frame, so a crash that tears many never holds a frame up.
  view.update(p, 1)
  expect(strips).toHaveLength(2)
  const first = strips[0]
  view.update(p, 1)
  expect(strips).toHaveLength(4)
  expect(strips[0]).toBe(first)
  const v = new T.Vector3()
  for (const piece of strips) {
    const { position } = piece.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).sub(new T.Vector3(0, -0.1, -1.2)).divide(new T.Vector3(1, 1, 2))
      expect(Math.abs(v.length() - 0.4)).toBeLessThan(0.006)
    }
    expect(facesOut(piece)).toBeGreaterThan(0.01)
  }
  // Repaired in the shop, nothing is left of it.
  p.damage = intact()
  view.update(p, 1)
  expect(strips).toHaveLength(0)
})

it('cuts tape off at the edge of the cloth and lays none on the fittings', () => {
  // Panels of cloth that end 0.05 m aft of each tear, with a metal plate standing over one corner.
  const root = new T.Group(), body = new T.Group()
  const sheet = (g: T.BufferGeometry, name: string, x: number, y: number, z: number) =>
    body.add(new T.Mesh(g.toNonIndexed().translate(x, y, z), new T.MeshStandardMaterial({ name })))
  sheet(new T.PlaneGeometry(8, 1).rotateX(-Math.PI / 2), cloth, 0, 1.1, -0.45)
  sheet(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), '', 3.1, 1.15, -0.45)
  for (const s of [-1, 1]) sheet(new T.PlaneGeometry(1, 1).rotateY((s * Math.PI) / 2), cloth, s * 0.3, 0, 1.55)
  const view = damageView(root, body, { linen: new T.MeshStandardMaterial() } as never), p = new Plane()
  p.damage = intact()
  // Turned three ways, on both wings and both sides.
  for (let n = 0; n < 12; n++) {
    const s = n % 2 ? 1 : -1
    p.damage.tears.push({ at: n % 4 < 2 ? [0, 1.12, s * (2 + 0.1 * n)] : [-2, 0, s * 0.36], size: 0.4, taped: true })
  }
  for (let n = 0; n < 12; n++) view.update(p, 1)
  const strips = root.getObjectByName('Damage: tears')!.children as T.Mesh[]
  expect(strips).toHaveLength(24)
  for (const piece of strips) {
    piece.geometry.computeBoundingBox()
    const { min, max } = piece.geometry.boundingBox!, wing = min.y > 1
    expect(facesOut(piece)).toBeGreaterThan(0.01)
    if (wing) expect(max.y).toBeLessThan(1.106), expect(max.z).toBeLessThan(0.0501)
    else expect(Math.max(-min.x, max.x)).toBeLessThan(0.306), expect(max.z).toBeLessThan(2.0501)
  }
})

it('carries tape over a crease without the skin standing through it', () => {
  const root = new T.Group(), body = new T.Group(), ridge = 0.013
  for (const s of [-1, 1]) {
    const slope = new T.PlaneGeometry(8, 1).rotateX(-Math.PI / 2).translate(0, 0, s * 0.5).toNonIndexed()
    const { position } = slope.attributes
    for (let i = 0; i < position.count; i++) position.setXYZ(i, position.getX(i), 1.1 - 0.2 * Math.abs(position.getZ(i)), position.getZ(i) + ridge)
    body.add(new T.Mesh(slope, new T.MeshStandardMaterial({ name: cloth })))
  }
  const view = damageView(root, body, { linen: new T.MeshStandardMaterial() } as never), p = new Plane()
  p.damage = intact()
  p.damage.tears.push({ at: [0, 1.1, 2], size: 0.4, taped: true })
  view.update(p, 1)
  const strips = root.getObjectByName('Damage: tears')!.children
  const down = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0))
  let hits = 0
  for (let x = 1.8; x < 2.2; x += 0.003) {
    down.ray.origin.set(x, 2, ridge)
    for (const { point } of down.intersectObjects(strips)) hits++, expect(point.y).toBeGreaterThan(1.1)
  }
  expect(hits).toBeGreaterThan(40)
})

it('tips the panel back in one stiff piece with its needles and GPS, stretches the dash to it, and spares the cage', () => {
  const root = new T.Group(), body = new T.Group(), panel = new T.Group(), gps = new T.Group(), bracket = new T.Group()
  // A dash like the real one, with corners only along the panel's edge and the firewall.
  const lean = 0.39, dash = new T.Mesh(new T.PlaneGeometry(0.76, 0.332).rotateX(-Math.PI / 2).translate(0, 0, -0.166).rotateX(-lean).translate(0, 0.449, -0.565).toNonIndexed(), new T.MeshStandardMaterial())
  const header = new T.Mesh(new T.BoxGeometry(0.78, 0.02, 0.02).toNonIndexed().translate(0, 1.014, -0.563), new T.MeshStandardMaterial())
  body.add(dash, header)
  panel.name = 'Instrument panel'
  panel.position.set(0, 0.449, -0.565)
  panel.rotation.x = -lean
  panel.userData.interior = true
  const board = new T.Mesh(new T.BoxGeometry(0.78, 0.28, 0.01).translate(0, -0.07, 0)), needle = new T.Object3D()
  needle.position.set(0.3, 0.05, 0.01)
  panel.add(board, needle)
  bracket.add(new T.Mesh(new T.BoxGeometry(0.1, 0.2, 0.25).translate(-0.3, 0.55, -0.47)))
  gps.add(bracket)
  root.add(body, panel, gps)
  const view = damageView(root, body, { linen: new T.MeshStandardMaterial() } as never), p = new Plane()
  const at = (mesh: T.Object3D, x: number, y: number, z: number) => root.worldToLocal(mesh.localToWorld(new T.Vector3(x, y, z)))
  const middle = (mesh: T.Mesh) => new T.Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as T.BufferAttribute).getCenter(new T.Vector3())
  // The dash's own corners on the panel's side, wherever they are now.
  const built = Float32Array.from(dash.geometry.getAttribute('position').array)
  const edges = () => {
    const { array } = dash.geometry.getAttribute('position'), out: { was: T.Vector3; now: T.Vector3 }[] = []
    for (let i = 0; i < array.length; i += 3) out.push({ was: new T.Vector3().fromArray(built, i), now: new T.Vector3().fromArray(array, i) })
    return out
  }
  // Built at the origin, and flown away before anything is measured.
  root.updateMatrixWorld(true)
  root.position.set(300, 40, -900)
  p.damage = intact()
  settle(view, p)
  const jaw = at(bracket, -0.322, 0.5, -0.565), needleWas = at(needle, 0, 0, 0)
  p.damage.crush.nose = 1.35
  p.damage.dents.push({ at: [0.1, 1.16, 0], dir: [0, -1, 0], depth: 0.6, radius: 0.6 })
  settle(view, p)
  root.updateMatrixWorld(true)
  expect(at(panel, 0, 0, 0).z).toBeGreaterThan(-0.48)
  expect(at(needle, 0, 0, 0).distanceTo(needleWas)).toBeGreaterThan(0.08)
  // The needle still stands on its own dial, and the foot of the board stops short of the stick.
  expect(panel.worldToLocal(needle.getWorldPosition(new T.Vector3())).distanceTo(new T.Vector3(0.3, 0.05, 0.01))).toBeLessThan(1e-6)
  for (const x of [-0.39, 0.39]) {
    expect(at(board, x, -0.21, 0.005).z).toBeLessThan(-0.39)
    expect(Math.abs(at(board, x, -0.21, 0.005).x)).toBeLessThan(0.42)
  }
  // The GPS keeps its grip on the panel's edge.
  const lip = panel.worldToLocal(root.localToWorld(at(bracket, -0.322, 0.5, -0.565)))
  panel.parent!.updateWorldMatrix(true, false)
  const lipWas = new T.Vector3(jaw.x, jaw.y - 0.449, jaw.z + 0.565).applyAxisAngle(new T.Vector3(1, 0, 0), lean)
  expect(lip.distanceTo(lipWas)).toBeLessThan(1e-6)
  for (const { was, now } of edges()) {
    const local = was.clone().sub(panel.position).applyAxisAngle(new T.Vector3(1, 0, 0), lean)
    if (local.z > -0.01) expect(now.distanceTo(at(panel, local.x, local.y, local.z))).toBeLessThan(1e-6)
  }
  // The roof comes down, but not onto the pilot's lap.
  expect(middle(header).y).toBeLessThan(0.98)
  expect(middle(header).y).toBeGreaterThan(0.85)
  p.damage = intact()
  settle(view, p)
  root.updateMatrixWorld(true)
  expect(at(needle, 0, 0, 0).distanceTo(needleWas)).toBeLessThan(1e-6)
  expect(at(bracket, -0.322, 0.5, -0.565).distanceTo(jaw)).toBeLessThan(1e-6)
  expect(Float32Array.from(dash.geometry.getAttribute('position').array)).toEqual(built)
})

it('carries a lamp along with the wingtip it is let into, and puts it out when the tip is crushed', () => {
  const { root, view } = airplane(), fixtures = new T.Group(), lamp = new T.Group(), p = new Plane()
  lamp.name = 'Lamp'
  lamp.position.set(5.3, 1.1, -0.4)
  fixtures.add(lamp)
  root.add(fixtures)
  const crushed = (depth: number) => {
    p.damage = intact()
    if (depth) p.damage.dents.push({ at: [0.4, 1.1, 5.3], dir: [0, 1, 0], depth, radius: 0.6 })
    settle(view, p)
  }
  crushed(0.15)
  expect(lamp.visible).toBe(true)
  expect(lamp.position.y).toBeCloseTo(1.25, 2)
  crushed(0.6)
  expect(lamp.visible).toBe(false)
  crushed(0)
  expect(lamp.visible).toBe(true)
  expect(lamp.position.toArray()).toEqual([5.3, 1.1, -0.4])
})
