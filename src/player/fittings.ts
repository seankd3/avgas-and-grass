import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { anchors, type Point } from './anchors'
import { level, type Tanks } from './fuel'
import type { Materials } from './models'

// What the player handles on the aircraft itself: the clamshell door, a glow on the fuel caps when
// they are within reach, the level shown in each wing tank's sight tube, and the baggage bay.
// All of it hangs off the aircraft root, positioned from the anchors table.
//
// The airframe is baked into a few merged meshes, so its closed door cannot be hidden on its own.
// While the door is open, every airframe material clips away a box around the door opening and the
// animated door below takes its place. The box moves far away when the door is shut.
export function fittings(root: T.Object3D, m: Materials, renderer: T.WebGLRenderer) {
  const group = new T.Group()
  group.name = 'onfoot-fittings'
  root.add(group)
  const v = (p: Point) => new T.Vector3(...p)
  const d = anchors.door
  const fabric = new T.MeshStandardMaterial({ color: 0xf2eee4, roughness: 0.62, envMap: m.env, envMapIntensity: 0.5 })
  const flash = new T.MeshStandardMaterial({ color: 0x191b1c, roughness: 0.5 })
  const tube = new T.MeshStandardMaterial({ color: 0xf0a214, roughness: 0.5, metalness: 0.2 })
  const plexi = new T.MeshPhysicalMaterial({
    color: 0xd6eaf0,
    transparent: true,
    opacity: 0.2,
    roughness: 0.05,
    side: T.DoubleSide,
    depthWrite: false,
    envMap: m.env,
  })
  const handleMat = m.chrome.clone()
  const own: T.Material[] = [fabric, flash, tube, plexi, handleMat]
  const len = d.back - d.front,
    mid = (d.back + d.front) / 2
  const bar = (parent: T.Object3D, a: T.Vector3, b: T.Vector3, r = 0.009) => {
    const o = new T.Mesh(new T.CylinderGeometry(r, r, a.distanceTo(b), 10), tube)
    o.position.copy(a).lerp(b, 0.5)
    o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize())
    parent.add(o)
  }
  // Upper half: a tube-framed window, hinged along the top so it swings up under the wing.
  const upper = new T.Group()
  upper.position.set(d.side, d.hingeTop, mid)
  group.add(upper)
  const glassH = d.hingeTop - d.split
  const pane = new T.Mesh(new T.PlaneGeometry(len - 0.02, glassH - 0.02), plexi)
  pane.rotation.y = Math.PI / 2
  pane.position.set(-0.004, -glassH / 2, 0)
  upper.add(pane)
  const c = [
    new T.Vector3(0, 0, -len / 2),
    new T.Vector3(0, 0, len / 2),
    new T.Vector3(0, -glassH, len / 2),
    new T.Vector3(0, -glassH, -len / 2),
  ]
  for (let i = 0; i < 4; i++) bar(upper, c[i], c[(i + 1) % 4])
  // Lower half: fabric over tube with the livery flash, hinged along the bottom so it drops open.
  const lower = new T.Group()
  lower.position.set(d.side, d.hingeBottom, mid)
  group.add(lower)
  const lowH = d.split - d.hingeBottom
  const panel = new T.Mesh(new RoundedBoxGeometry(0.014, lowH, len, 2, 0.005), fabric)
  panel.position.set(-0.004, lowH / 2, 0)
  panel.castShadow = panel.receiveShadow = true
  lower.add(panel)
  const stripe = new T.Mesh(new T.BoxGeometry(0.016, 0.075, len * 1.02), flash)
  stripe.position.set(-0.004, lowH * 0.62, 0)
  stripe.rotation.x = 0.07
  lower.add(stripe)
  const handle = new T.Group()
  handle.position.set(0.026, d.handle[1] - d.hingeBottom, d.handle[2] - mid)
  lower.add(handle)
  const grip = new T.Mesh(new T.CylinderGeometry(0.009, 0.009, 0.13, 12), handleMat)
  grip.rotation.x = Math.PI / 2
  handle.add(grip)
  for (const s of [-1, 1]) {
    const post = new T.Mesh(new T.BoxGeometry(0.03, 0.014, 0.014), handleMat)
    post.position.set(-0.012, 0, s * 0.058)
    handle.add(post)
  }
  group.traverse((o) => {
    o.castShadow = o.receiveShadow = true
  })

  // Cut the airframe's own door out while open.
  renderer.localClippingEnabled = true
  const planes = Array.from({ length: 6 }, () => new T.Plane())
  const clipped: T.Material[] = []
  root.traverse((o) => {
    const mesh = o as T.Mesh
    if (!mesh.isMesh || isOwn(mesh)) return
    for (const mat of [mesh.material].flat()) {
      if (clipped.includes(mat)) continue
      mat.clippingPlanes = planes
      mat.clipIntersection = true
      mat.clipShadows = true
      clipped.push(mat)
    }
  })
  function isOwn(o: T.Object3D | null): boolean {
    for (; o; o = o.parent) if (o === group) return true
    return false
  }
  const box = d.cut
  const local = [
    new T.Plane(new T.Vector3(-1, 0, 0), box.min[0]),
    new T.Plane(new T.Vector3(1, 0, 0), -box.max[0]),
    new T.Plane(new T.Vector3(0, -1, 0), box.min[1]),
    new T.Plane(new T.Vector3(0, 1, 0), -box.max[1]),
    new T.Plane(new T.Vector3(0, 0, -1), box.min[2]),
    new T.Plane(new T.Vector3(0, 0, 1), -box.max[2]),
  ]
  const nowhere = new T.Matrix4().makeTranslation(0, -1e5, 0)
  function cut(active: boolean) {
    root.updateMatrixWorld()
    const mat = active ? root.matrixWorld : nowhere.clone().multiply(root.matrixWorld)
    for (const [i, p] of local.entries()) planes[i].copy(p).applyMatrix4(mat)
  }
  cut(false)

  // A warm glow ring around each fuel cap, shown only when the player can pour into it.
  const glowMat = new T.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0, depthWrite: false })
  own.push(glowMat)
  const caps = anchors.tanks.map((t) => {
    const ring = new T.Mesh(new T.TorusGeometry(0.068, 0.006, 8, 32), glowMat)
    ring.position.copy(v(t.cap)).add(new T.Vector3(0, -0.01, 0))
    ring.rotation.x = Math.PI / 2
    group.add(ring)
    return ring
  })
  // Sight tubes: a slotted metal guard over the airframe's tube, with the fuel level in the slot.
  const guardMat = new T.MeshStandardMaterial({ color: 0x3a3c3d, roughness: 0.45, metalness: 0.7 })
  const slotMat = new T.MeshStandardMaterial({ color: 0xe8e4d6, roughness: 0.3 })
  const fuelMat = new T.MeshStandardMaterial({ color: 0xc8341f, roughness: 0.25, emissive: 0x1a0300 })
  own.push(guardMat, slotMat, fuelMat)
  const gauges = anchors.tanks.map((t) => {
    const g = new T.Group()
    g.position.copy(v(t.gauge))
    group.add(g)
    const guard = new T.Mesh(new T.CylinderGeometry(0.0125, 0.0125, 0.15, 14), guardMat)
    g.add(guard)
    const inward = -Math.sign(t.gauge[0])
    const back = new T.Mesh(new T.BoxGeometry(0.002, 0.13, 0.012), slotMat)
    back.position.set(inward * 0.0128, 0, 0)
    g.add(back)
    const fuel = new T.Mesh(new T.BoxGeometry(0.0024, 1, 0.008), fuelMat)
    fuel.position.set(inward * 0.0132, 0, 0)
    g.add(fuel)
    for (let i = 0; i <= 4; i++) {
      const tick = new T.Mesh(new T.BoxGeometry(0.0026, 0.0012, i % 2 ? 0.006 : 0.012), guardMat)
      tick.position.set(inward * 0.0136, -0.065 + i * 0.0325, 0)
      g.add(tick)
    }
    return { side: t.side as keyof Tanks, fuel }
  })

  // Things stowed behind the rear seat, and a faint glow on the bay floor when stowing.
  const cargo = new T.Group()
  group.add(cargo)
  const bay = new T.Mesh(new T.PlaneGeometry(0.5, 0.5), glowMat.clone())
  own.push(bay.material)
  bay.rotation.x = -Math.PI / 2
  bay.position.copy(v(anchors.cargo.slots[0])).lerp(v(anchors.cargo.slots[3]), 0.5)
  bay.position.y += 0.005
  bay.visible = false
  group.add(bay)

  let open = 0,
    wanted = false
  const world = new T.Vector3()
  return {
    group,
    cargo,
    get open() {
      return open
    },
    get opening() {
      return wanted
    },
    set(next: boolean) {
      wanted = next
    },
    // World positions of the things the player can reach.
    handle: () => handle.getWorldPosition(world).clone(),
    doorway: () => root.localToWorld(v(anchors.doorway[0])),
    cap: (i: number) => root.localToWorld(v(anchors.tanks[i].cap)),
    cargoReach: () => root.localToWorld(v(anchors.cargo.reach)),
    // Slots 0–3 are on the baggage floor; slot 4 is the long-gun rack into the tail cone.
    slot: (i: number) => v(i === 4 ? anchors.cargo.long : anchors.cargo.slots[i]),
    highlight(target: 'door' | 'cap0' | 'cap1' | 'cargo' | null, t: number) {
      const glow = 0.25 + 0.15 * Math.sin(t * 6)
      handleMat.emissive.setRGB(target === 'door' ? glow : 0, target === 'door' ? glow * 0.8 : 0, 0)
      glowMat.opacity = 0.35 + 0.2 * Math.sin(t * 6)
      ;(bay.material as T.MeshBasicMaterial).opacity = 0.12 + 0.06 * Math.sin(t * 6)
      caps[0].visible = target === 'cap0'
      caps[1].visible = target === 'cap1'
      bay.visible = target === 'cargo'
    },
    update(dt: number, fuel: Tanks) {
      open += ((wanted ? 1 : 0) - open) * Math.min(1, dt * 4.5)
      if (Math.abs(open - (wanted ? 1 : 0)) < 1e-3) open = wanted ? 1 : 0
      const e = open * open * (3 - 2 * open)
      upper.rotation.z = e * 1.5
      lower.rotation.z = -e * 1.68
      cut(open > 0.004)
      for (const g of gauges) {
        const h = 0.13 * level(fuel[g.side])
        g.fuel.visible = h > 0.001
        g.fuel.scale.y = Math.max(0.001, h)
        g.fuel.position.y = -0.065 + h / 2
      }
    },
    dispose() {
      root.remove(group)
      // Leave the planes on the airframe (pointing nowhere) so its shaders need not recompile.
      cut(false)
      group.traverse((o) => (o as T.Mesh).geometry?.dispose())
      for (const mat of own) mat.dispose()
    },
  }
}
export type Fittings = ReturnType<typeof fittings>
