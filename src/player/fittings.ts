import * as T from 'three'
import { anchors, type Point } from './anchors'
import type { Kind } from './inventory'
import type { Materials } from './models'

// What the player handles on the aircraft itself: the airplane's own clamshell door (opened and
// closed through its two hinged panels), a glow on the door handle and fuel caps when they are
// within reach, and the baggage bay. (The fuel sight columns belong to src/systems.)
// All of it hangs off the aircraft root, positioned from the anchors table.
export type Doors = { doorUpper: T.Object3D; doorLower: T.Object3D }
// Fully open: the window swings up under the wing, the lower half drops (see src/airframe/door.ts).
// Slots 0–3 are on the baggage floor, slot 4 is the long-gun rack into the tail cone, and the rest
// are slung above. Saved by index: add new ones at the end.
const { slots: floor, long, slung } = anchors.cargo
const slots = [...floor, long, ...slung.planks, ...slung.snowshoes, ...slung.shovel]
/** The slots that will take a thing. */
export const slotsFor = (kind: Kind) =>
  (kind === 'shotgun' ? [long] : kind === 'planks' || kind === 'snowshoes' || kind === 'shovel' ? slung[kind] : floor).map((p) => slots.indexOf(p))
const fullyOpen = { upper: 1.49, lower: -1.68 }

export function fittings(root: T.Object3D, m: Materials, doors: Doors) {
  const group = new T.Group()
  group.name = 'onfoot-fittings'
  root.add(group)
  const v = (p: Point) => new T.Vector3(...p)
  const own: T.Material[] = []
  // The handle rides on the lower door: its place in that panel's frame, from the closed position.
  const handleOnDoor = v(anchors.door.handle).sub(doors.doorLower.position)
  const soft = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const ctx = c.getContext('2d')!
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,220,160,0.9)')
    g.addColorStop(1, 'rgba(255,200,120,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
    return new T.CanvasTexture(c)
  })()
  const handleGlow = new T.Sprite(
    new T.SpriteMaterial({ map: soft, transparent: true, depthWrite: false, blending: T.AdditiveBlending, opacity: 0 }),
  )
  handleGlow.scale.setScalar(0.16)
  group.add(handleGlow)
  own.push(handleGlow.material)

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
    // Puts the door straight into a state, without the swing (restoring after a live swap).
    snap(next: boolean) {
      wanted = next
      open = next ? 1 : 0
    },
    // World positions of the things the player can reach.
    handle: () => doors.doorLower.localToWorld(world.copy(handleOnDoor)).clone(),
    doorway: () => root.localToWorld(v(anchors.doorway[0])),
    cap: (i: number) => root.localToWorld(v(anchors.tanks[i].cap)),
    cargoReach: () => root.localToWorld(v(anchors.cargo.reach)),
    slot: (i: number) => v(slots[i]),
    highlight(target: 'door' | 'cap0' | 'cap1' | 'cargo' | null, t: number) {
      const glow = 0.25 + 0.15 * Math.sin(t * 6)
      handleGlow.material.opacity = target === 'door' ? glow * 1.6 : 0
      glowMat.opacity = 0.35 + 0.2 * Math.sin(t * 6)
      ;(bay.material as T.MeshBasicMaterial).opacity = 0.12 + 0.06 * Math.sin(t * 6)
      caps[0].visible = target === 'cap0'
      caps[1].visible = target === 'cap1'
      bay.visible = target === 'cargo'
    },
    update(dt: number) {
      open += ((wanted ? 1 : 0) - open) * Math.min(1, dt * 4.5)
      if (Math.abs(open - (wanted ? 1 : 0)) < 1e-3) open = wanted ? 1 : 0
      const e = open * open * (3 - 2 * open)
      doors.doorUpper.rotation.z = e * fullyOpen.upper
      doors.doorLower.rotation.z = e * fullyOpen.lower
      // Keep the glow on the handle as the door moves.
      group.worldToLocal(doors.doorLower.localToWorld(handleGlow.position.copy(handleOnDoor)))
    },
    dispose() {
      root.remove(group)
      group.traverse((o) => (o as T.Mesh).geometry?.dispose())
      for (const mat of own) mat.dispose()
      soft.dispose()
    },
  }
}
export type Fittings = ReturnType<typeof fittings>
