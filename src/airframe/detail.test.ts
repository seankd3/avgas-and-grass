import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { createWeatherTSL, setSceneWeather } from '../tsl/atmosphere'
import { aircraft } from '../aircraft'
import { shadeJunctions } from './finish'
import { fairing, wings } from './wing'
import { hingeZ, liftStruts, section, span } from './planform'
import type { Finishes } from '../cockpit/materials'
import { Plane } from '../flight'
import { readout } from '../systems'
import { anchors } from '../player/anchors'
import { CockpitControls } from '../cockpit/interaction'

// Skip rasterization only. Build the production meshes, materials, hinges and batches.
function canvasStub() {
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('document', {
    createElement() {
      const canvas = { width: 0, height: 0, getContext: () => ctx }
      const data = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
      const ctx: object = new Proxy({
        canvas, createImageData: data, getImageData: (_x: number, _y: number, w: number, h: number) => data(w, h),
      }, { get: (o, k) => Reflect.get(o, k) ?? (() => ({ addColorStop() {} })) })
      return canvas
    },
  })
}

it('joins both faces of the wing to the end ribs without gaps or buried end walls', () => {
  canvasStub()
  const body = new T.Group(), tape = new T.MeshStandardMaterial()
  const paint = new T.MeshPhysicalMaterial(), metal = new T.MeshStandardMaterial()
  try {
    wings(body, new T.Group(), {
      yellow: paint, rim: metal, metal, red: paint, seal: metal, glass: metal,
    } as Finishes, tape)
    const spar = Math.fround(hingeZ - 0.055)
    for (const x of [-4.7, -0.56, 0.56, 4.7].map(Math.fround)) {
      const edges: string[][] = [[], []]
      for (const part of body.children) {
        if (!(part instanceof T.Mesh) || part.material !== tape) continue
        const g = part.geometry, p = g.attributes.position
        for (let k = 0; k < g.index.count; k += 3) {
          const face = [g.index.getX(k), g.index.getX(k + 1), g.index.getX(k + 2)]
          const seam = face.filter(i => p.getX(i) === x && p.getZ(i) <= spar)
          if (seam.length < 2 || seam.every(i => p.getZ(i) === spar)) continue
          const other = face.find(i => p.getX(i) !== x)
          // A wall at this station may close the exposed rib behind the spar only.
          expect(other, `internal wall at ${x}`).toBeDefined()
          // Adjacent faces share the exact indices, including normals and UVs.
          edges[p.getX(other!) > x ? 1 : 0].push([g.id, ...seam.sort()].join())
        }
      }
      expect(edges[0].length).toBeGreaterThan(0)
      expect(edges[0].sort()).toEqual(edges[1].sort())
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

it('isolates paint by placement while keeping independently shaded parts in one batch', () => {
  const root = new T.Group()
  const paint = new T.MeshPhysicalMaterial({ envMap: new T.Texture() })
  const surface = new T.PlaneGeometry(0.05, 0.05).rotateX(-Math.PI / 2)
  const inside = new T.Mesh(surface, paint)
  const outside = new T.Mesh(surface, paint)
  const instances = new T.InstancedMesh(surface, paint, 2)
  const cabin = new T.Mesh(surface, new T.MeshPhysicalMaterial({ envMap: new T.Texture() }))
  inside.position.set(0.1, 0.15, 3.82)
  outside.position.set(1.2, 0.15, 3.82)
  root.add(inside, outside, instances, cabin)
  shadeJunctions(root, paint)
  expect(inside.material).toBe(outside.material)
  expect(inside.material.vertexColors).toBe(true)
  expect(inside.geometry.attributes.color.getX(0)).toBeLessThan(outside.geometry.attributes.color.getX(0))
  expect(instances.material).toBe(paint)
  expect(paint.vertexColors).toBe(false)
  expect(cabin.material.vertexColors).toBe(false)
  expect(surface.attributes.color).toBeUndefined()
})

// Colour submissions before frustum culling, excluding shadow proxies and hidden instances.
function budget(root: T.Group) {
  let calls = 0, triangles = 0
  root.traverseVisible((part) => {
    if (!(part instanceof T.Mesh) || !part.layers.isEnabled(0)) return
    let vertices = part.geometry.index?.count ?? part.geometry.attributes.position.count
    if (part instanceof T.BatchedMesh) {
      vertices = 0
      for (let i = 0; i < part.instanceCount; i++)
        if (part.getVisibleAt(i)) vertices += part.getGeometryRangeAt(part.getGeometryIdAt(i)).count
    } else if (part instanceof T.InstancedMesh) vertices *= part.count
    if (!vertices) return
    calls++
    triangles += vertices / 3
  })
  return { calls, triangles }
}

it('keeps the assembled Cub batched with reachable controls', () => {
  canvasStub()
  const bind = vi.spyOn(CockpitControls.prototype, 'bind')
  try {
    const scene = new T.Scene()
    const wx = createWeatherTSL(new T.Texture(), new T.Texture())
    setSceneWeather(scene, wx)
    const model = aircraft(scene)
    const { leftHub, rightHub, tailHub } = wx.undercarriage
    const p = new Plane()
    const panel = readout()
    for (let i = 0; i < 2; i++) {
      model.pose(p, panel, 0, false, false)
      const cost = budget(model.root)
      console.log(p.wheels, cost)
      // The sky mask follows both sets of tyres without a decal draw.
      const { radius, tailwheelRadius, track, mainAhead, tailBehind } = p.craft.gear
      for (const [hub, x, z, r] of [
        [leftHub, -track, -mainAhead, radius],
        [rightHub, track, -mainAhead, radius],
        [tailHub, 0, tailBehind, tailwheelRadius],
      ] as const) {
        expect(hub.value.x).toBeCloseTo(x, 6)
        expect(hub.value.y + p.clearance).toBeCloseTo(r, 6)
        expect(hub.value.z).toBeCloseTo(z, 6)
        expect(hub.value.w).toBeCloseTo(r * r, 6)
      }
      // Check both deforming casings after the cabin material conversion.
      let casings = 0
      model.root.traverseVisible((part) => {
        if (!(part instanceof T.Mesh) || part.geometry.attributes.position.usage !== T.StreamDrawUsage) return
        expect(part.castShadow).toBe(true)
        expect(part.material.shadowSide).toBe(T.FrontSide)
        casings++
      })
      expect(casings).toBe(2)
      expect(cost.calls).toBeLessThanOrEqual(50)
      expect(cost.triangles).toBeLessThan(p.wheels === 'Tundra' ? 165000 : 170000)
      p.swap()
    }
    model.pose(p, panel, 0, false, true)
    const seated = budget(model.root)
    console.log('cockpit', seated)
    expect(seated.calls).toBeLessThanOrEqual(50)
    model.root.traverse((part) => {
      if (!(part instanceof T.Mesh)) return
      for (const attribute of Object.values(part.geometry.attributes) as T.BufferAttribute[])
        expect(attribute.array.every(Number.isFinite)).toBe(true)
    })
    // The outermost point is still the nav lens on each tip.
    model.root.updateMatrixWorld(true)
    for (const s of [-1, 1]) {
      const nav = s < 0 ? model.anchors.navLeft : model.anchors.navRight
      expect(Math.abs(nav.x)).toBeCloseTo(span + 0.02, 6)
      const point = model.root.localToWorld(nav.clone())
      const dir = new T.Vector3(-s, 0, 0).transformDirection(model.root.matrixWorld)
      const ray = new T.Raycaster(point.addScaledVector(dir, -0.1), dir, 0, 0.15)
      expect(ray.intersectObject(model.root)[0].distance).toBeCloseTo(0.076, 3)
    }
    checkSkin(model.root)
    checkJuryBoots(model.root)
    checkDoors(model, p)
    checkReach(model, p, panel, bind.mock.calls)
    // Heading, bank and unloading the struts move the hubs continuously.
    // Crossing a speed or ground flag threshold must not disable them.
    Object.assign(p, { speed: 8, ground: false, bank: 0.14, heading: 0.65 })
    p.gearCompression[0] = 0
    model.pose(p, panel, 0, true, false)
    const axle = model.root.getObjectByName('Left axle')!
    const rendered = axle.position.clone().applyQuaternion(model.root.quaternion)
    const { x, y, z, w } = leftHub.value
    expect(rendered.distanceTo(new T.Vector3(x, y, z))).toBeLessThan(1e-6)
    expect(w).toBeGreaterThan(0)
    // Between two physics ticks, compare the lit ground position with
    // the axle actually drawn in world space, including suspension travel.
    const end = model.root.quaternion.clone()
    const start = end.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.04))
    const to = model.root.position.clone()
    const from = to.clone().add(new T.Vector3(-0.1, 0.01, 0.25))
    model.pose(p, panel, 0, true, false, root => {
      root.position.lerpVectors(from, to, 0.4)
      root.quaternion.slerpQuaternions(start, end, 0.4)
    })
    const projected = new T.Vector3().copy(leftHub.value).add(model.root.position)
    expect(projected.distanceTo(axle.getWorldPosition(new T.Vector3()))).toBeLessThan(1e-6)
    expect(model.root.position.distanceTo(to)).toBeGreaterThan(0.1)
    expect(model.root.quaternion.angleTo(end)).toBeCloseTo(0.024, 6)
    model.root.removeFromParent()
    expect(leftHub.value.w).toBe(0)
    wx.dispose()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

// Raycast face normals retain the triangle winding even on double-sided paint.
function checkSkin(root: T.Group) {
  function normalAt(point: T.Vector3, outward: T.Vector3) {
    const direction = outward.clone().negate().transformDirection(root.matrixWorld)
    const start = root.localToWorld(point.addScaledVector(outward, 0.05))
    const hit = new T.Raycaster(start, direction, 0, 0.1).intersectObject(root)[0]
    expect(hit.face!.normal.dot(outward)).toBeGreaterThan(0.85)
  }
  for (const s of [-1, 1]) {
    normalAt(new T.Vector3(s * 0.405, -0.08, 0.02), new T.Vector3(s, 0, 0))
    // Look between the brace and post, just below the header bolts. Mirroring
    // a one-sided plate used to leave the starboard fasteners hanging in air.
    const normal = new T.Vector3(0, -0.028, 0.053).normalize()
    const surface = new T.Vector3(s * 0.365, 0.968, -0.561)
    const origin = root.localToWorld(surface.addScaledVector(normal, 0.012))
    const direction = normal.clone().negate().transformDirection(root.matrixWorld)
    const plate = new T.Raycaster(origin, direction, 0, 0.015).intersectObject(root)[0]
    expect(plate, `header plate on side ${s}`).toBeDefined()
    expect(plate.face!.normal.dot(normal)).toBeGreaterThan(0.99)
    // Both halves of the top cowl reflect the same sky across the crown.
    const overNose = root.localToWorld(new T.Vector3(s * 0.0005, 0.36, -1.46))
    const down = new T.Vector3(0, -1, 0).transformDirection(root.matrixWorld)
    const crown = new T.Raycaster(overNose, down, 0, 0.05).intersectObject(root)[0]
    expect(Math.abs(crown.normal!.x)).toBeLessThan(0.001)
    // The fin shades both tail roots, including the elevator after batching.
    for (const z of [3.82, 4.18]) {
      for (const x of [0.2, 0.9]) {
        const origin = root.localToWorld(new T.Vector3(s * x, 0.3, z))
        const hit = new T.Raycaster(origin, down, 0, 0.3).intersectObject(root)[0]
        const skin = hit.object as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>
        const color = skin.geometry.attributes.color
        expect(skin.material.vertexColors).toBe(true)
        expect(color.array).toBeInstanceOf(Uint8Array)
        expect(color.normalized).toBe(true)
        const { a, b, c } = hit.face!
        for (const i of [a, b, c]) {
          expect(color.getW(i)).toBe(1)
          if (x < 0.3) expect(color.getX(i)).toBeLessThan(0.94)
          else expect(color.getX(i)).toBeGreaterThan(0.94)
        }
      }
    }
    for (const side of [-1, 1]) {
      const { y, z } = section(2.2, 0.36, side)
      normalAt(new T.Vector3(s * 2.2, y, z), new T.Vector3(0, side, 0))
    }
  }
  const eye = root.localToWorld(new T.Vector3(...anchors.seat.eye))
  const forward = new T.Vector3(0, 0, -1).transformDirection(root.matrixWorld)
  const throughScreen = new T.Raycaster(eye, forward, 0, 0.87)
  const hits = throughScreen.intersectObject(root)
  expect(hits.length).toBeGreaterThan(0)
  for (const { object } of hits) expect((object as T.Mesh<T.BufferGeometry, T.Material>).material.transparent).toBe(true)
}

// All bindings go through the real gaze resolver. Verify each control owns
// the first opaque raycast hit in the assembled cockpit by hiding the control
// and confirming the first hit recedes behind it.
function checkReach(
  model: ReturnType<typeof aircraft>,
  p: Plane,
  panel: ReturnType<typeof readout>,
  bindings: Parameters<CockpitControls['bind']>[],
) {
  const controls = model.cockpitControls
  expect(bindings.map(([key]) => key).sort()).toEqual([...Object.keys(controls.state), 'trim'].sort())
  const camera = new T.PerspectiveCamera()
  model.pose(p, panel, 0, false, true)
  model.root.updateMatrixWorld(true)
  const eye = model.root.localToWorld(new T.Vector3(...anchors.seat.eye))
  camera.position.copy(eye)
  const opaque: T.Object3D[] = []
  model.root.traverseVisible((o) => {
    if (!(o instanceof T.Mesh) || !o.layers.isEnabled(0)) return
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    if (mats.every((m) => !m.transparent)) opaque.push(o)
  })
  for (const [key, part, center] of bindings) {
    const point = part.localToWorld(new T.Vector3(...center))
    camera.lookAt(point)
    controls.look(camera)
    expect(controls.target).toBe(key)
    expect(controls.press('mouse')).toBe(true)
    expect(controls.heldContact?.part).toBe(part)
    controls.release('mouse', true)
    // The headset target is the open space between its ear cups.
    if (key !== 'headset') {
      const ray = new T.Raycaster(eye, point.clone().sub(eye).normalize())
      expect(ray.intersectObject(part).length, key).toBeGreaterThan(0)
      const first = ray.intersectObjects(opaque, false)[0]
      expect(first, `assembled hit ${key}`).toBeDefined()
      // Hide only this control and re-sync batches: if the first hit belonged
      // to the control itself (not an obstruction ahead of it), it must vanish.
      part.visible = false
      model.pose(p, panel, 0, false, true)
      const behind = ray.intersectObjects(opaque, false)[0]
      part.visible = true
      model.pose(p, panel, 0, false, true)
      expect(!behind || behind.distance > first.distance + 1e-4, `first-hit ownership ${key}`).toBe(true)
    }
  }
}

// Verify the assembled wing/strut geometry in model.root encloses every jury
// strut centerline at the fairing's lower lip (specifically the sloped aft strut).
function checkJuryBoots(root: T.Group) {
  root.updateMatrixWorld(true)
  const colorMeshes: T.Object3D[] = []
  root.traverseVisible((o) => {
    if (o instanceof T.Mesh && o.layers.isEnabled(0)) colorMeshes.push(o)
  })
  for (const s of [-1, 1]) {
    for (const { t, anchor, end } of liftStruts(s)) {
      const joint = anchor.map((v, i) => v + (end[i] - v) * 0.485)
      const attach = section(Math.abs(joint[0]), t, -1)
      const dzDy = (end[2] - joint[2]) / (attach.y - joint[1])
      const lipY = attach.y - 0.063
      const strutZ = end[2] - 0.063 * dzDy
      const strutHalfZ = 0.012 * Math.hypot(1, dzDy)
      const strutFront = strutZ - strutHalfZ
      const strutBack = strutZ + strutHalfZ
      // Cast along +Z starting just ahead of the boot lip (never reaching unrelated struts):
      // the boot's front wall must lie strictly ahead of the tilted 12 mm strut cylinder.
      const fwdOrigin = root.localToWorld(new T.Vector3(joint[0], lipY, strutFront - 0.006))
      const fwdDir = new T.Vector3(0, 0, 1).transformDirection(root.matrixWorld)
      const fwdHit = new T.Raycaster(fwdOrigin, fwdDir, 0, 0.012).intersectObjects(colorMeshes, false)[0]
      expect(fwdHit, `assembled boot front s=${s} t=${t}`).toBeDefined()
      const frontZ = root.worldToLocal(fwdHit.point.clone()).z
      expect(frontZ, `boot front not unrelated geometry s=${s} t=${t}`).toBeGreaterThan(strutFront - 0.004)
      expect(frontZ, `boot front encloses strut s=${s} t=${t}`).toBeLessThan(strutFront - 0.0005)
      // Cast along -Z from just behind the boot's trailing seam: it must sit 12-20 mm aft of the strut's back face.
      const aftOrigin = root.localToWorld(new T.Vector3(joint[0], lipY, strutBack + 0.025))
      const aftDir = new T.Vector3(0, 0, -1).transformDirection(root.matrixWorld)
      const aftHit = new T.Raycaster(aftOrigin, aftDir, 0, 0.03).intersectObjects(colorMeshes, false)[0]
      expect(aftHit, `assembled boot aft s=${s} t=${t}`).toBeDefined()
      const backZ = root.worldToLocal(aftHit.point.clone()).z
      expect(backZ, `boot aft encloses strut s=${s} t=${t}`).toBeGreaterThan(strutBack + 0.012)
      expect(backZ, `boot aft aligned to strut s=${s} t=${t}`).toBeLessThan(strutBack + 0.02)
    }
  }
}

it('winds the formed fairing outwards around the strut, including the trailing seam', () => {
  const mat = new T.MeshStandardMaterial()
  const part = fairing(new T.Group(), mat, 0, 0, 0, 1)
  const { index, attributes: { position, normal } } = part.geometry
  const vertex = (i: number) => new T.Vector3().fromBufferAttribute(position, index!.getX(i))
  for (let i = 0; i < index!.count; i += 3) {
    const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2)
    const center = a.clone().add(b).add(c)
    center.y = 0
    const n = b.sub(a).cross(c.sub(a))
    expect(n.dot(center)).toBeGreaterThan(0)
    expect(n.dot(new T.Vector3().fromBufferAttribute(normal, index!.getX(i)))).toBeGreaterThan(0)
  }
  part.geometry.dispose()
  mat.dispose()
})

// CPU-side raycast against the colour batches themselves, with cabin
// updates off. The metal lever, inner latch and upper sash follow different
// local pivots. A stationary copy at the closed position must not count.
function checkDoors(model: ReturnType<typeof aircraft>, p: Plane) {
  const { doorLower, doorUpper, root } = model
  const panel = readout()
  const batches = root.children.filter((o): o is T.BatchedMesh => o instanceof T.BatchedMesh && o.layers.isEnabled(0))
  function hits(door: T.Group, closed: T.Vector3, from: number) {
    const target = door.localToWorld(closed.clone().sub(door.position))
    const dir = new T.Vector3(-Math.sign(from), 0, 0).transformDirection(door.matrixWorld)
    const ray = new T.Raycaster(target.addScaledVector(dir, -Math.abs(from)), dir, 0, Math.abs(from) * 2)
    return ray.intersectObjects(batches, false)
  }
  // At closed pose (t = 0), identify the exact BatchedMesh + instance ID for the
  // lower door skin, lower hinge leaf, and handle escutcheon so interior fabric
  // liners or stationary fuselage tubes can never satisfy or shadow any angle check.
  doorLower.rotation.z = 0
  doorUpper.rotation.z = 0
  root.updateMatrixWorld(true)
  model.pose(p, panel, 0, false, false)
  root.updateMatrixWorld(true)
  const probeHit = (pt: T.Vector3, targets: T.Object3D[]) => {
    const o = doorLower.localToWorld(pt.clone().setX(0.43).sub(doorLower.position))
    const d = new T.Vector3(-1, 0, 0).transformDirection(doorLower.matrixWorld)
    return new T.Raycaster(o, d, 0, 0.05).intersectObjects(targets, false)[0]
  }
  const skinRef = probeHit(new T.Vector3(0.43, 0, 0), batches)
  expect(skinRef, 'lower door skin instance').toBeDefined()
  // The door and the fixed fuselage share the livery batch. The old UV
  // projection extended beyond the top of the map over the turtledeck.
  const skin = skinRef!.object as T.BatchedMesh
  const uv = skin.geometry.getAttribute('uv')
  const bounds = new T.Box2(), point = new T.Vector2()
  for (let i = 0; i < uv.count; i++) bounds.expandByPoint(point.set(uv.getX(i), uv.getY(i)))
  expect(bounds.min.x).toBeGreaterThan(0)
  expect(bounds.min.y).toBeGreaterThan(0)
  expect(bounds.max.x).toBeLessThan(1)
  expect(bounds.max.y).toBeLessThan(1)
  expect(bounds.max.y).toBeGreaterThan(0.95)
  const nonSkinBatches = batches.filter((b) => b !== skinRef!.object)
  const doorParts = (
    [
      ['lower hinge leaf', new T.Vector3(0.406, -0.292, -0.357)],
      ['handle escutcheon', new T.Vector3(0.408, 0.267, 0.246)],
    ] as const
  ).map(([label, pt]) => {
    const ref = probeHit(pt, nonSkinBatches)
    expect(ref, `${label} closed instance`).toBeDefined()
    return { label, pt, batch: ref!.object, id: ref!.batchId }
  })
  for (const t of [0, 0.5, 1, 0]) {
    doorLower.rotation.z = -1.68 * t
    doorUpper.rotation.z = 1.49 * t
    root.updateMatrixWorld(true)
    model.pose(p, panel, 0, false, false)
    root.updateMatrixWorld(true)
    expect(hits(doorLower, new T.Vector3(...anchors.door.handle).setX(0.45), 0.023).length).toBeGreaterThan(0)
    expect(hits(doorLower, new T.Vector3(0.313, 0.242, -0.061), -0.023).length).toBeGreaterThan(0)
    expect(hits(doorUpper, new T.Vector3(0.404, 0.342, 0), 0.025).length).toBeGreaterThan(0)
    for (const { label, pt, batch, id } of doorParts) {
      const outside = doorLower.localToWorld(pt.clone().setX(0.43).sub(doorLower.position))
      const inDir = new T.Vector3(-1, 0, 0).transformDirection(doorLower.matrixWorld)
      const skinHit = new T.Raycaster(outside, inDir, 0, 0.05)
        .intersectObject(skinRef!.object, false)
        .find((hit) => hit.batchId === skinRef!.batchId)
      expect(skinHit, `${label} skin hit t=${t}`).toBeDefined()
      const skinX = doorLower.worldToLocal(skinHit!.point.clone()).x + doorLower.position.x
      const hwOuterHit = new T.Raycaster(outside, inDir, 0, 0.05)
        .intersectObject(batch, false)
        .find((hit) => hit.batchId === id)
      expect(hwOuterHit, `${label} outer hit t=${t}`).toBeDefined()
      const hwOuterX = doorLower.worldToLocal(hwOuterHit!.point.clone()).x + doorLower.position.x
      expect(hwOuterX, `${label} exposed outside skin t=${t}`).toBeGreaterThan(skinX + 0.008)
      const inside = doorLower.localToWorld(pt.clone().setX(0.38).sub(doorLower.position))
      const outDir = new T.Vector3(1, 0, 0).transformDirection(doorLower.matrixWorld)
      const hwInnerHits = new T.Raycaster(inside, outDir, 0, 0.05)
        .intersectObject(batch, false)
        .filter((hit) => hit.batchId === id)
        .map((hit) => doorLower.worldToLocal(hit.point.clone()).x + doorLower.position.x)
      expect(hwInnerHits.length, `${label} inner hit t=${t}`).toBeGreaterThan(0)
      expect(Math.min(...hwInnerHits), `${label} penetrates skin t=${t}`).toBeLessThan(skinX - 0.002)
    }
  }
}
