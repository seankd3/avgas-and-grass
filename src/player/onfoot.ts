import * as T from 'three'
import type { Plane } from '../flight'
import type { Xbox } from '../gamepad'
import { altitude, apron, runway } from '../land'
import type { Obstacle } from '../world'
import { anchors, drums } from './anchors'
import { body, physics, type Surface } from './body'
import { catalog } from './catalog'
import { particles, sounds } from './effects'
import { fittings } from './fittings'
import { canCapacity, fill, fillTanks, gallon, pour, startingFuel, tankCapacity, type Tanks } from './fuel'
import { busy, newGun, rounds, specs, update as updateGun, type Gun, type GunKind } from './guns'
import { Controls, type Intent } from './input'
import * as I from './inventory'
import { pitchLimit, StickLook, mouse, zoomScale } from './look'
import { itemModel, materials, modelOffset, shellModel, tarp as tarpModel } from './models'
import { viewModel } from './viewmodel'

// The on-foot game: walking, looking, carrying, shooting, fueling, loading the aircraft and
// climbing in and out of it. main.ts creates one per module instance and disposes it on a live
// swap; everything that should survive the swap goes through snapshot() and restore().
export type Deps = {
  scene: T.Scene
  root: T.Object3D // aircraftModel.root
  plane: Plane
  obstacles: Obstacle[]
  pad: Xbox
  canvas: HTMLCanvasElement
  renderer: T.WebGLRenderer
  audio: () => AudioContext | undefined
  muted: () => boolean
  walking: () => boolean
  board: () => void // switch main.ts to the cockpit once the player is in the seat
  cabin: (inside: boolean) => void // show the cabin interior instead of the exterior
  pause: () => void
  use?: () => void // the use button when nothing here is under the dot
}

export type Hit = {
  point: T.Vector3
  normal: T.Vector3
  direction: T.Vector3
  distance: number
  what: Surface | 'target'
  item?: string
  target?: string
  weapon: GunKind
  damage: number
}
// Something that can be shot that is not in the on-foot physics world, like an animal.
export type Target = { id: string; test(origin: T.Vector3, direction: T.Vector3, range: number): number | null }

type Place = 'world' | 'cargo' | 'carried'
type Item = {
  id: string
  kind: I.Kind
  place: Place
  slot: number // cargo slot while stowed
  fuel: number // litres, jerry cans only
  gun: Gun | null
  mesh: T.Group
  glow: T.MeshStandardMaterial[]
}
type SavedItem = {
  id: string
  kind: I.Kind
  place: Place
  slot: number
  fuel: number
  gun: Gun | null
  pos: number[]
  quat: number[]
}
export type Saved = {
  v: 1
  feet: number[]
  yaw: number
  pitch: number
  crouched: boolean
  inv: I.Inventory
  items: SavedItem[]
  fuel: Tanks
  door: boolean
  serial: number
}

type Focus =
  | { kind: 'item'; id: string }
  | { kind: 'cargo'; id: string }
  | { kind: 'door' }
  | { kind: 'board' }
  | { kind: 'stow' }
  | { kind: 'cap'; tank: 0 | 1 }
  | { kind: 'drum' }
  | { kind: 'wheel' }

const fov = { base: 62, shotgun: 50, revolver: 46 }
const move = { walk: 4.1, sprint: 6.6, crouch: 1.9, aim: 2.3, jump: 3.9, gravity: 9.81 }

export async function onFoot(d: Deps) {
  const mats = materials()
  const phys = await physics(d.obstacles, d.root)
  const fit = fittings(d.root, mats, d.renderer)
  const view = viewModel(d.scene, mats)
  const fx = particles(d.scene)
  const sfx = sounds(d.audio, d.muted)
  const controls = new Controls(d.canvas, d.walking, d.pause)
  const look = new StickLook()
  const world = new T.Group()
  world.name = 'onfoot-items'
  d.scene.add(world)

  let yaw = 0,
    pitch = 0,
    kickPitch = 0,
    kickYaw = 0,
    grounded = true,
    crouched = false,
    eye = body.standing - body.eye,
    vy = 0,
    coyote = 0,
    jumpBuffer = 0,
    sprinting = false,
    aim = 0,
    sprintBlend = 0,
    reach = 0,
    pourBlend = 0,
    stride = 0,
    bob = 0,
    dip = 0,
    dipV = 0,
    serial = 0,
    clock = 0,
    lastTurn: [number, number] = [0, 0],
    wall = 9,
    pouringTank: number | null = null,
    walkingBefore = false
  const vel = new T.Vector3(),
    horizontal = new T.Vector3()
  let inv = I.empty()
  let fuel = startingFuel()
  const items = new Map<string, Item>()
  let focus: Focus | null = null
  let intent: Intent | null = null
  type Transition = { dir: 'in' | 'out'; t: number; from: T.Vector3; fromQ: T.Quaternion; cabin: boolean }
  let transition: Transition | null = null
  const targets = new Set<Target>(),
    listeners = new Set<(h: Hit) => void>()
  const tmp = new T.Vector3(),
    tmp2 = new T.Vector3(),
    tq = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0)

  // Items.
  function makeItem(kind: I.Kind, id = 'i' + ++serial): Item {
    const mesh = new T.Group()
    const model = itemModel(kind, mats)
    model.position.set(...modelOffset[kind])
    mesh.add(model)
    // Each placed item gets its own copy of its materials so it can glow when looked at.
    const copies = new Map<T.Material, T.MeshStandardMaterial>()
    mesh.traverse((o) => {
      const m = o as T.Mesh
      if (!m.isMesh) return
      const src = m.material as T.MeshStandardMaterial
      if (!copies.has(src)) copies.set(src, src.clone())
      m.material = copies.get(src)!
      m.castShadow = m.receiveShadow = true
    })
    const item: Item = {
      id,
      kind,
      place: 'world',
      slot: -1,
      fuel: kind === 'jerrycan' ? canCapacity : 0,
      gun: kind === 'shotgun' || kind === 'revolver' ? newGun(kind) : null,
      mesh,
      glow: [...copies.values()],
    }
    items.set(id, item)
    return item
  }
  function putInWorld(item: Item, pos: T.Vector3, quat: T.Quaternion, velocity?: T.Vector3, spin?: T.Vector3) {
    item.place = 'world'
    item.slot = -1
    world.add(item.mesh)
    const c = catalog[item.kind]
    phys.addItem(item.id, c.half, c.mass, pos, quat, velocity, spin)
    item.mesh.position.copy(pos)
    item.mesh.quaternion.copy(quat)
  }
  function take(item: Item) {
    phys.removeItem(item.id)
    item.mesh.removeFromParent()
    item.place = 'carried'
    item.slot = -1
  }
  function putInCargo(item: Item, slot: number) {
    phys.removeItem(item.id)
    item.place = 'cargo'
    item.slot = slot
    fit.cargo.add(item.mesh)
    item.mesh.position.copy(fit.slot(slot))
    const c = catalog[item.kind]
    item.mesh.position.y += Math.min(c.half[0], c.half[1])
    // Long things lie along the fuselage, everything else sits square.
    item.mesh.quaternion.setFromEuler(new T.Euler(0, 0, c.half[1] > c.half[0] && item.kind !== 'jerrycan' ? Math.PI / 2 : 0))
  }
  // Cargo slots 0–3 are on the baggage floor; the shotgun goes in slot 4, lengthwise into the tail.
  function freeSlot(kind: I.Kind) {
    const used = new Set([...items.values()].filter((it) => it.place === 'cargo').map((it) => it.slot))
    if (kind === 'shotgun') return used.has(4) ? -1 : 4
    return anchors.cargo.slots.findIndex((_, i) => !used.has(i))
  }
  const forward = (out: T.Vector3) => out.set(Math.sin(yaw), 0, -Math.cos(yaw))
  const eyePos = (out: T.Vector3) => out.copy(phys.feet).setY(phys.feet.y + eye)
  function lookDir(out: T.Vector3) {
    const p = pitch + kickPitch,
      y = yaw + kickYaw
    return out.set(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p))
  }
  // Sets something down in front of the feet, or throws it.
  function release(c: I.Carried, thrown: boolean) {
    const item = items.get(c.id)
    if (!item) return
    const f = forward(new T.Vector3())
    const e = eyePos(new T.Vector3())
    const half = catalog[item.kind].half
    let pos: T.Vector3, velocity: T.Vector3 | undefined
    if (thrown) {
      const dir = lookDir(new T.Vector3())
      pos = e.clone().addScaledVector(dir, 0.55).add(tmp.set(0, -0.2, 0))
      const blocked = phys.ray(e, pos.clone().sub(e).normalize(), 0.75)
      if (blocked) pos = e.clone().addScaledVector(pos.clone().sub(e).normalize(), Math.max(0.05, blocked.distance - 0.25))
      const strength = I.slotOf[item.kind] === 'hands' ? 2.6 : 3.6
      velocity = dir.multiplyScalar(strength).add(tmp.set(0, 1.4, 0)).add(horizontal)
    } else {
      pos = phys.feet.clone().addScaledVector(f, 0.65)
      pos.y = Math.max(pos.y, altitude(pos.x, pos.z)) + half[1] + 0.03
    }
    const lying = I.isGun(item.kind)
    const q = new T.Quaternion().setFromEuler(new T.Euler(0, -yaw + (lying ? 0.4 : 0), lying ? Math.PI / 2 : 0, 'YXZ'))
    const spin = thrown ? new T.Vector3((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4) : undefined
    putInWorld(item, pos, q, velocity, spin)
    sfx.thud(0.6)
  }
  function pickUp(item: Item) {
    take(item)
    const r = I.pickUp(inv, { id: item.id, kind: item.kind })
    inv = r.inv
    for (const c of r.dropped) release(c, false)
    sfx.handle()
  }
  const held = () => {
    const c = I.heldItem(inv)
    return c ? items.get(c.id) ?? null : null
  }

  // The kit laid out on a tarp behind the right wing at Spruce Creek, and a full can by the drums.
  const tarp = tarpModel(mats)
  world.add(tarp)
  function layOut() {
    for (const it of [...items.values()]) {
      phys.removeItem(it.id)
      it.mesh.removeFromParent()
    }
    items.clear()
    inv = I.empty()
    fuel = startingFuel()
    fit.set(false)
    const at = (x: number, z: number, lift: number) => new T.Vector3(x, altitude(x, z) + lift, z)
    const e = (x: number, y: number, z: number) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'YXZ'))
    tarp.position.copy(at(3.0, 16.2, 0))
    putInWorld(makeItem('crate'), at(3.4, 16.5, 0.21), e(0, 0.25, 0))
    putInWorld(makeItem('revolver'), at(3.4, 16.5, 0.45), e(0, 0.9, Math.PI / 2))
    putInWorld(makeItem('shotgun'), at(2.45, 16.0, 0.05), e(0, 1.25, Math.PI / 2))
    putInWorld(makeItem('jerrycan'), at(3.95, 15.6, 0.25), e(0, 0.35, 0))
    putInWorld(makeItem('toolbox'), at(2.35, 16.85, 0.13), e(0, -0.3, 0))
    putInWorld(makeItem('jerrycan'), at(-23.1, 10.6, 0.25), e(0, 1.2, 0))
  }
  layOut()

  // Interaction: what the player is looking at and can reach.
  function pick(): Focus | null {
    const e = eyePos(new T.Vector3()),
      dir = lookDir(new T.Vector3())
    const h = held()
    let best: Focus | null = null,
      score = Infinity
    const consider = (f: Focus, at: T.Vector3, radius: number, range = 2.3, through?: Surface) => {
      tmp.copy(at).sub(e)
      const along = tmp.dot(dir)
      if (along < 0.1 || along > range) return
      const off = tmp.addScaledVector(dir, -along).length()
      if (off > radius) return
      const s = off / radius + along * 0.15
      if (s >= score) return
      // Something solid in between hides it.
      const dist = at.distanceTo(e)
      const hit = phys.ray(e, tmp2.copy(at).sub(e).normalize(), dist)
      if (hit && hit.distance < dist - radius - 0.12) {
        const own = f.kind === 'item' && hit.item === f.id
        if (!own && hit.what !== through) return
      }
      best = f
      score = s
    }
    for (const it of items.values()) {
      if (it.place === 'world') {
        const c = catalog[it.kind]
        consider({ kind: 'item', id: it.id }, it.mesh.position, Math.max(...c.half) + 0.1, 2.4, 'item')
      } else if (it.place === 'cargo' && fit.open > 0.8 && !h)
        consider({ kind: 'cargo', id: it.id }, it.mesh.getWorldPosition(new T.Vector3()), 0.28, 2.4, 'plane')
    }
    consider({ kind: 'door' }, fit.handle(), 0.16, 2.2, 'plane')
    if (fit.open > 0.8) {
      consider({ kind: 'board' }, fit.doorway(), 0.32, 2.2, 'plane')
      if (h && freeSlot(h.kind) >= 0) consider({ kind: 'stow' }, fit.cargoReach(), 0.38, 2.6, 'plane')
    }
    if (h?.kind === 'jerrycan') {
      // The caps sit on top of the wing; reach up from beside the fuselage or a tire.
      for (const i of [0, 1] as const) {
        const cap = fit.cap(i)
        if (Math.hypot(cap.x - e.x, cap.z - e.z) < 1.9) consider({ kind: 'cap', tank: i }, cap, 0.45, 2.6, 'plane')
      }
      for (const drum of drums) consider({ kind: 'drum' }, tmp2.set(...drum).clone(), 0.45, 2.2, 'obstacle')
    }
    for (const w of anchors.wheels) consider({ kind: 'wheel' }, d.root.localToWorld(tmp2.set(...w)).clone(), 0.42, 2.2, 'plane')
    return best
  }
  function interact() {
    const f = focus
    if (!f) return d.use?.()
    if (f.kind === 'item' || f.kind === 'cargo') {
      const item = items.get(f.id)
      if (item) pickUp(item)
    } else if (f.kind === 'door') {
      fit.set(!fit.opening)
      sfx.door(fit.opening)
    } else if (f.kind === 'board') climbIn()
    else if (f.kind === 'stow') {
      const h = held()
      const slot = h ? freeSlot(h.kind) : -1
      if (!h || slot < 0) return
      inv = I.remove(inv, h.id)
      putInCargo(h, slot)
      sfx.thud(0.8)
    } else if (f.kind === 'wheel') {
      const before = d.plane.wheels
      d.plane.swap()
      if (d.plane.wheels !== before) sfx.thud(1)
    }
  }
  const label = (f: Focus | null, pad: boolean) => {
    const x = pad ? 'X' : 'E'
    if (!f) return ''
    switch (f.kind) {
      // Focus is refreshed each frame, but the tip can be read between an action and the next frame.
      case 'item':
      case 'cargo': {
        const it = items.get(f.id)
        return it ? x + ' Pick up ' + catalog[it.kind].name : ''
      }
      case 'door':
        return x + (fit.opening ? ' Close door' : ' Open door')
      case 'board':
        return x + ' Climb in'
      case 'stow': {
        const h = held()
        return h ? x + ' Stow ' + catalog[h.kind].name : ''
      }
      case 'cap':
        return 'Hold ' + x + ' Pour fuel'
      case 'drum':
        return 'Hold ' + x + ' Fill can'
      case 'wheel':
        return x + ' Swap tires'
    }
  }

  // Boarding and climbing out.
  const seatPose = (pos: T.Vector3, q: T.Quaternion) => {
    d.root.updateMatrixWorld()
    d.root.localToWorld(pos.set(...anchors.seat.eye))
    d.root.getWorldQuaternion(q)
    q.multiply(tq.setFromAxisAngle(tmp.set(1, 0, 0), anchors.seat.pitch))
  }
  function climbIn() {
    const h = held()
    if (h && I.slotOf[h.kind] === 'hands') {
      const slot = freeSlot(h.kind)
      inv = I.remove(inv, h.id)
      if (slot >= 0) putInCargo(h, slot)
      else release({ id: h.id, kind: h.kind }, false)
    }
    inv = { ...inv, held: null }
    const cam = new T.Vector3(),
      q = new T.Quaternion()
    eyePos(cam)
    q.setFromEuler(new T.Euler(pitch, -yaw, 0, 'YXZ'))
    transition = { dir: 'in', t: 0, from: cam, fromQ: q, cabin: false }
    sfx.handle()
  }
  function path(dir: 'in' | 'out', from: T.Vector3, end: T.Vector3, t: number, out: T.Vector3) {
    const via = anchors.doorway.map((p) => d.root.localToWorld(new T.Vector3(...p)))
    const pts = dir === 'in' ? [from, ...via, end] : [from, via[1], via[0], end]
    return new T.CatmullRomCurve3(pts, false, 'centripetal').getPoint(t, out)
  }
  function outsidePose(pos: T.Vector3) {
    d.root.updateMatrixWorld()
    d.root.localToWorld(pos.set(...anchors.outside))
    pos.y = altitude(pos.x, pos.z)
    return pos
  }

  // Shooting.
  function shoot(kind: GunKind) {
    const s = specs[kind]
    const e = eyePos(new T.Vector3()),
      base = lookDir(new T.Vector3())
    const right = tmp.crossVectors(base, up).normalize().clone(),
      upward = tmp2.crossVectors(right, base).normalize().clone()
    const moving = Math.min(1, horizontal.length() / move.walk)
    const spread = s.spread * (1 + (1 - aim) * (kind === 'shotgun' ? 1.2 : 5)) * (1 + moving * (1 - aim))
    for (let i = 0; i < s.pellets; i++) {
      const r = spread * Math.sqrt(Math.random()),
        a = Math.random() * Math.PI * 2
      const dir = base.clone().addScaledVector(right, Math.cos(a) * r).addScaledVector(upward, Math.sin(a) * r).normalize()
      const hit = phys.ray(e, dir, s.range)
      let target: { id: string; distance: number } | null = null
      for (const t of targets) {
        const dist = t.test(e, dir, s.range)
        if (dist !== null && dist < (target?.distance ?? hit?.distance ?? s.range)) target = { id: t.id, distance: dist }
      }
      if (target) {
        const point = e.clone().addScaledVector(dir, target.distance)
        emit({ point, normal: dir.clone().negate(), direction: dir, distance: target.distance, what: 'target', target: target.id, weapon: kind, damage: s.damage })
      } else if (hit) {
        fx.impact(hit.point, hit.normal, hit.what)
        if (hit.item) phys.push(hit.item, dir.clone().multiplyScalar(kind === 'shotgun' ? 1.6 : 6), hit.point)
        emit({ ...hit, direction: dir, weapon: kind, damage: s.damage })
      }
    }
    view.fire(kind)
    const k = kind === 'shotgun' ? 0.075 : 0.055
    kickPitch += k * (0.7 + 0.3 * Math.random()) * (1 - 0.35 * aim)
    kickYaw += (Math.random() - 0.5) * k * 0.4
    sfx.shot(kind)
    fx.muzzle(view.muzzle(new T.Vector3()), base)
  }
  function emit(h: Hit) {
    for (const fn of listeners) fn(h)
  }
  function gunEvents(kind: GunKind, events: string[], spentBefore: number) {
    for (const ev of events) {
      if (ev === 'fire') shoot(kind)
      else if (ev === 'dry') sfx.dry()
      else if (ev === 'pump') {
        sfx.pump()
        // A spent hull flies out of the ejection port.
        setTimeout(() => {
          if (!d.walking()) return
          const hull = shellModel(mats)
          const v = tmp.set(1, 0.4, 0.1).applyQuaternion(tq.setFromEuler(new T.Euler(0, -yaw, 0))).multiplyScalar(2.6).add(horizontal)
          fx.eject(hull, view.port(new T.Vector3()), v)
        }, 90)
      } else if (ev === 'insert') sfx.insert()
      else if (ev === 'open') sfx.open()
      else if (ev === 'eject') {
        sfx.eject()
        for (let i = 0; i < spentBefore; i++) {
          const c = new T.Mesh(new T.CylinderGeometry(0.0062, 0.0062, 0.032, 10), mats.brass)
          fx.eject(c, view.muzzle(new T.Vector3()).add(tmp.set(0, -0.12, 0.2).applyQuaternion(tq.setFromEuler(new T.Euler(0, -yaw, 0)))), tmp2.set((Math.random() - 0.5) * 0.6, -0.5, (Math.random() - 0.5) * 0.6))
        }
      } else if (ev === 'load') sfx.load()
      else if (ev === 'close') sfx.close()
    }
  }

  // Per render frame: input, look, interaction, items, guns, the view model and the aircraft fittings.
  function frame(dt: number, walking: boolean, spot: number) {
    clock += dt
    burnFuel(dt, walking)
    fit.update(dt, fuel)
    fx.update(dt)
    if (!walking) {
      if (walkingBefore) {
        controls.release()
        sfx.pour(false)
      }
      walkingBefore = false
      view.rig.visible = false
      fit.highlight(null, clock)
      resetDot()
      return
    }
    if (!walkingBefore) {
      controls.clear()
      look.reset()
    }
    walkingBefore = true
    phys.syncPlane()
    const i = (intent = controls.frame(d.pad))
    const h = held()
    const gun = h?.gun ?? null
    const binoculars = spot > 1.03
    // Look.
    const currentFov = (fov.base + ((gun ? fov[gun.kind] : fov.base) - fov.base) * aim) / spot
    const scale = zoomScale(currentFov, fov.base)
    let [dx, dy] = transition ? [0, 0] : look.delta(i.stickX, i.stickY, dt, scale)
    if (!transition) {
      dx += i.mouseX * mouse.radiansPerCount * scale
      dy += i.mouseY * mouse.radiansPerCount * scale
    }
    yaw += dx
    pitch = Math.max(pitchLimit[0], Math.min(pitchLimit[1], pitch - dy))
    lastTurn = [dx / Math.max(dt, 1e-3), -dy / Math.max(dt, 1e-3)]
    kickPitch *= Math.exp(-dt * 7.5)
    kickYaw *= Math.exp(-dt * 7.5)

    if (transition) {
      advanceTransition(dt)
      reach = 0
      updateView(dt, gun, binoculars)
      return
    }
    // Movement intents consumed by the fixed step.
    if (i.jump) jumpBuffer = 0.15
    if (i.crouch) crouched = !crouched
    sprinting = i.sprint && I.burden(inv).sprint && aim < 0.3
    if (sprinting && crouched) crouched = false
    // Inventory.
    if (i.cycle) {
      const r = I.cycle(inv)
      inv = r.inv
      if (r.dropped) release(r.dropped, false)
    }
    if (i.holster) inv = I.holster(inv)
    if (i.select !== undefined) {
      const r = I.select(inv, i.select)
      inv = r.inv
      if (r.dropped) release(r.dropped, false)
    }
    if (i.drop) {
      const r = I.drop(inv)
      inv = r.inv
      if (r.dropped) release(r.dropped, true)
    }
    // Interaction.
    focus = pick()
    if (i.interact) {
      interact()
      focus = pick() // what is in reach has changed
    }
    const h2 = held()
    // Hold to pour or fill.
    let pouring: number | null = null
    if (i.interactHeld && h2?.kind === 'jerrycan' && focus?.kind === 'cap' && h2.fuel > 0) {
      pouring = focus.tank
      if (pourBlend > 0.7) {
        const side = focus.tank === 0 ? 'left' : 'right'
        const r = pour(h2.fuel, fuel[side], dt)
        h2.fuel = r.can
        fuel = { ...fuel, [side]: r.tank }
      }
    }
    const filling = i.interactHeld && h2?.kind === 'jerrycan' && focus?.kind === 'drum' && h2.fuel < canCapacity
    if (filling && h2) h2.fuel = fill(h2.fuel, dt)
    if ((pouring !== null && pourBlend > 0.7) !== (pouringTank !== null)) sfx.pour(pouring !== null && pourBlend > 0.7)
    pouringTank = pouring !== null && pourBlend > 0.7 ? pouring : null
    if (filling) sfx.pour(true)
    else if (pouringTank === null) sfx.pour(false)
    pourBlend += ((pouring !== null ? 1 : 0) - pourBlend) * Math.min(1, dt * 6)
    // Guns.
    const g = h2?.gun ?? null
    const wantAim = !!g && i.aim && !binoculars && view.ready
    if (wantAim) sprinting = false
    aim += ((wantAim ? 1 : 0) - aim) * Math.min(1, dt / 0.11)
    if (g && h2) {
      const fire = i.fire && view.ready && !binoculars
      if (fire) sprinting = false
      const spentBefore = g.kind === 'revolver' ? g.spent : 0
      const r = updateGun(g, { fire, reload: i.reload && view.ready }, dt)
      h2.gun = r.gun
      gunEvents(g.kind, r.events, spentBefore)
    }
    sprintBlend += ((sprinting && horizontal.length() > 2 ? 1 : 0) - sprintBlend) * Math.min(1, dt * 8)
    // The empty hand reaches toward what can be grabbed.
    reach += ((focus && !h2 ? 1 : 0) - reach) * Math.min(1, dt * 7)
    highlight()
    syncItems()
    // Wall in front, for lowering the gun.
    const e = eyePos(new T.Vector3())
    wall = phys.ray(e, lookDir(new T.Vector3()), 1.2)?.distance ?? 9
    updateView(dt, g, binoculars)
  }
  function updateView(dt: number, gun: Gun | null, hidden: boolean) {
    const h = held()
    // A camera is needed for the rig; it follows the pose computed in view().
    view.update(dt, {
      camera: cameraProxy,
      kind: h?.kind ?? null,
      gun,
      aim,
      sprint: sprintBlend,
      speed: horizontal.length(),
      strafe: Math.max(-1, Math.min(1, horizontal.dot(tmp.set(Math.cos(yaw), 0, Math.sin(yaw))) / move.walk)),
      grounded,
      vy,
      turn: lastTurn,
      wall,
      reach: transition ? 0 : reach,
      pour: pourBlend,
      hidden: hidden || !!transition,
      fuel: h?.kind === 'jerrycan' ? h.fuel / canCapacity : 0,
    })
  }
  const cameraProxy = new T.Object3D()
  const dot = document.getElementById('aim')
  const resetDot = () => {
    if (dot) dot.style.opacity = dot.style.transform = ''
  }
  function highlight() {
    const glow = 0.08 + 0.05 * Math.sin(clock * 6)
    for (const it of items.values()) {
      const on = (focus?.kind === 'item' || focus?.kind === 'cargo') && focus.id === it.id
      for (const m of it.glow) m.emissive?.setRGB(on ? glow : 0, on ? glow * 0.85 : 0, on ? glow * 0.6 : 0)
    }
    const f = focus
    fit.highlight(
      f?.kind === 'door' || f?.kind === 'board' ? 'door' : f?.kind === 'cap' ? (f.tank === 0 ? 'cap0' : 'cap1') : f?.kind === 'stow' ? 'cargo' : null,
      clock,
    )
    // The center dot (main.ts draws it) fades while aiming down the sights and grows a little
    // over something that can be used.
    if (dot) {
      dot.style.opacity = String(1 - 0.85 * aim)
      dot.style.transform = f ? 'scale(1.5)' : ''
      dot.style.transition = 'transform 120ms ease-out'
    }
  }
  function syncItems() {
    for (const it of items.values()) if (it.place === 'world') phys.itemPose(it.id, it.mesh.position, it.mesh.quaternion)
  }
  function burnFuel(dt: number, walking: boolean) {
    // The engine draws from both wing tanks in flight (about 8 US gal/h at cruise power).
    if (walking || d.plane.ground) return
    const draw = ((2 + 7 * d.plane.throttle) * gallon * dt) / 3600 / 2
    fuel = { left: Math.max(0, fuel.left - draw), right: Math.max(0, fuel.right - draw) }
  }

  function advanceTransition(dt: number) {
    const tr = transition!
    tr.t = Math.min(1, tr.t + dt / (tr.dir === 'in' ? 1.5 : 1.3))
    const k = tr.t * tr.t * (3 - 2 * tr.t)
    if (tr.dir === 'in' && !tr.cabin && k > 0.6) {
      tr.cabin = true
      d.cabin(true)
    }
    if (tr.dir === 'out' && tr.cabin && k > 0.45) {
      tr.cabin = false
      d.cabin(false)
    }
    if (tr.t >= 1) {
      transition = null
      if (tr.dir === 'in') {
        d.board()
        return
      }
    }
  }

  // Fixed 120 Hz step: the body.
  function step(dt: number) {
    if (transition || !intent) return
    const i = intent
    const b = I.burden(inv)
    // Standing up fails under a wing or the tail; stay crouched until there is room.
    if (!phys.resize(crouched ? body.crouching : body.standing)) crouched = true
    const top = (crouched ? move.crouch : sprinting ? move.sprint : move.walk) * b.speed * (1 - 0.45 * aim)
    const f = forward(tmp)
    const r = tmp2.set(Math.cos(yaw), 0, Math.sin(yaw))
    const wish = new T.Vector3().addScaledVector(f, i.moveY).addScaledVector(r, i.moveX)
    const amount = Math.min(1, wish.length())
    if (amount > 0) wish.normalize()
    // Walking uphill is slower.
    if (grounded && amount > 0) {
      const slope = (altitude(phys.feet.x + wish.x * 0.6, phys.feet.z + wish.z * 0.6) - altitude(phys.feet.x, phys.feet.z)) / 0.6
      if (slope > 0.08) wish.multiplyScalar(1 - Math.min(0.5, (slope - 0.08) * 0.9))
    }
    wish.multiplyScalar(top * amount)
    const accel = grounded ? (amount > 0 ? 34 : 24) : 3.5
    const dv = new T.Vector3(wish.x - vel.x, 0, wish.z - vel.z)
    const most = accel * dt
    if (dv.length() > most) dv.setLength(most)
    vel.add(dv)
    coyote = grounded ? 0.1 : coyote - dt
    jumpBuffer -= dt
    if (jumpBuffer > 0 && coyote > 0 && !crouched) {
      vy = move.jump
      jumpBuffer = coyote = 0
      grounded = false
      sfx.step(surface(), 0.8)
    } else if (grounded) vy = -0.3 // a gentle push down; snap-to-ground follows slopes and a harder one defeats autostep
    else vy -= move.gravity * dt
    const before = vy
    const result = phys.move(new T.Vector3(vel.x * dt, vy * dt, vel.z * dt))
    // Hitting a wing from below ends the jump.
    if (vy > 0 && result.moved.y < vy * dt * 0.5) vy = 0
    const wasGrounded = grounded
    grounded = result.grounded && vy <= 0
    if (grounded && !wasGrounded && before < -2) {
      const impact = -before
      dipV -= Math.min(2.2, impact * 0.32)
      view.land(impact)
      sfx.land(Math.min(1, impact / 6))
    }
    horizontal.set(result.moved.x / dt, 0, result.moved.z / dt)
    // Sliding along a wall drops the speed into it.
    if (horizontal.lengthSq() < vel.lengthSq() * 0.8) vel.set(horizontal.x, 0, horizontal.z)
    phys.step()
    // Footsteps.
    if (grounded) {
      const speed = horizontal.length()
      stride += speed * dt
      bob += dt * speed * (Math.PI / (sprinting ? 0.95 : 0.72))
      const length = sprinting ? 0.95 : crouched ? 0.55 : 0.72
      if (stride > length) {
        stride = 0
        sfx.step(surface(), Math.min(1.2, 0.35 + speed / 5) * (crouched ? 0.4 : 1))
      }
    }
    // Eye height and the landing dip.
    const target = phys.height - body.eye
    eye += (target - eye) * Math.min(1, dt * 11)
    dipV += (-dip * 160 - dipV * 16) * dt
    dip += dipV * dt
  }
  const surface = () => (runway(phys.feet.x, phys.feet.z) || apron(phys.feet.x, phys.feet.z) < 0 ? 'gravel' : 'grass')

  // The camera on foot.
  function viewCamera(camera: T.PerspectiveCamera, spot: number) {
    const h = held()
    const aimFov = h?.gun ? fov[h.gun.kind] : fov.base
    camera.fov = (fov.base + (aimFov - fov.base) * aim) / spot
    if (transition) {
      const tr = transition
      const k = tr.t * tr.t * (3 - 2 * tr.t)
      const end = new T.Vector3(),
        endQ = new T.Quaternion()
      if (tr.dir === 'in') seatPose(end, endQ)
      else {
        outsidePose(end).y += eye
        endQ.setFromEuler(new T.Euler(pitch, -yaw, 0, 'YXZ'))
      }
      path(tr.dir, tr.from, end, k, camera.position)
      camera.quaternion.slerpQuaternions(tr.fromQ, endQ, k)
    } else {
      const speed = grounded ? Math.min(1.5, horizontal.length() / move.walk) : 0
      const steady = 1 - 0.85 * aim
      const by = -Math.abs(Math.cos(bob)) * 0.028 * speed * steady + 0.014 * speed * steady
      const roll = Math.sin(bob) * 0.006 * speed * steady
      eyePos(camera.position)
      camera.position.y += by + dip * 0.1
      camera.rotation.set(pitch + kickPitch, -(yaw + kickYaw), roll, 'YXZ')
    }
    camera.updateMatrixWorld()
    cameraProxy.position.copy(camera.position)
    cameraProxy.quaternion.copy(camera.quaternion)
    view.rig.position.copy(camera.position)
    view.rig.quaternion.copy(camera.quaternion)
  }

  // Snapshot and restore across live swaps and reloads.
  function snapshot(): Saved {
    return {
      v: 1,
      feet: phys.feet.toArray(),
      yaw,
      pitch,
      crouched,
      inv,
      items: [...items.values()].map((it) => ({
        id: it.id,
        kind: it.kind,
        place: it.place,
        slot: it.slot,
        fuel: it.fuel,
        gun: it.gun,
        pos: it.mesh.position.toArray(),
        quat: it.mesh.quaternion.toArray(),
      })),
      fuel,
      door: fit.opening,
      serial,
    }
  }
  function restore(s: Saved | null | undefined) {
    if (!s || s.v !== 1) return false
    for (const it of [...items.values()]) {
      phys.removeItem(it.id)
      it.mesh.removeFromParent()
    }
    items.clear()
    serial = s.serial
    for (const si of s.items) {
      const it = makeItem(si.kind, si.id)
      it.fuel = si.fuel
      it.gun = si.gun
      if (si.place === 'world') putInWorld(it, new T.Vector3().fromArray(si.pos), new T.Quaternion().fromArray(si.quat))
      else if (si.place === 'cargo') putInCargo(it, si.slot)
      else it.place = 'carried'
    }
    inv = s.inv
    fuel = s.fuel
    fit.set(s.door)
    yaw = s.yaw
    pitch = s.pitch
    crouched = s.crouched
    phys.place(new T.Vector3().fromArray(s.feet))
    return true
  }

  const api = {
    step,
    frame,
    view: viewCamera,
    // Start a walk standing near the aircraft and the kit, facing them.
    spawn() {
      transition = null
      d.root.updateMatrixWorld()
      const at = d.root.localToWorld(new T.Vector3(5.6, 0, 5.0))
      phys.place(at.setY(altitude(at.x, at.z)))
      const kit = d.root.localToWorld(new T.Vector3(3.0, 0, 2.2))
      yaw = Math.atan2(kit.x - at.x, -(kit.z - at.z))
      pitch = -0.3
      vel.set(0, 0, 0)
      vy = 0
      d.cabin(false)
    },
    // Climb out of the front seat (the camera's current pose, if it was in the cockpit).
    exit(camera?: T.Camera) {
      const from = new T.Vector3(),
        fromQ = new T.Quaternion()
      seatPose(from, fromQ)
      if (camera) {
        from.copy(camera.position)
        fromQ.copy(camera.quaternion)
      }
      phys.syncPlane(true)
      phys.place(outsidePose(new T.Vector3()))
      fit.set(true)
      sfx.door(true)
      // Step out facing away from the cabin and a little aft, clear of the lift struts.
      d.root.updateMatrixWorld()
      const out = d.root.localToWorld(new T.Vector3(3, 0, 0.12)).sub(d.root.localToWorld(new T.Vector3(0, 0, 0.12)))
      yaw = Math.atan2(out.x, -out.z) + 0.75
      pitch = -0.1
      vel.set(0, 0, 0)
      vy = 0
      transition = { dir: 'out', t: 0, from, fromQ, cabin: true }
      d.cabin(true)
    },
    get boarding() {
      return transition?.dir === 'in'
    },
    tip(pad: boolean) {
      if (transition) return transition.dir === 'in' ? 'Climbing in' : 'Climbing out'
      const h = held()
      const g = h?.gun
      const ammo = g ? ' · ' + rounds(g) + '+' + g.reserve + (busy(g) ? ' ' + g.phase : '') : h?.kind === 'jerrycan' ? ' · ' + (h.fuel / gallon).toFixed(1) + ' gal' : ''
      const holding = h ? catalog[h.kind].name + ammo : 'empty hands'
      const fuelText = 'Tanks L ' + (fuel.left / gallon).toFixed(1) + ' / R ' + (fuel.right / gallon).toFixed(1) + ' gal'
      return [label(focus, pad), holding, fuelText].filter(Boolean).join(' · ')
    },
    describe() {
      const h = held()
      return {
        position: phys.feet.toArray().map((n) => Math.round(n * 10) / 10),
        holding: h?.kind ?? null,
        gun: h?.gun ? { rounds: rounds(h.gun), reserve: h.gun.reserve, phase: h.gun.phase, drawn: view.ready } : null,
        canLitres: h?.kind === 'jerrycan' ? Math.round(h.fuel * 10) / 10 : null,
        carried: I.carried(inv).map((c) => c.kind),
        cargo: [...items.values()].filter((it) => it.place === 'cargo').map((it) => it.kind),
        fuelGal: { left: Math.round((fuel.left / gallon) * 10) / 10, right: Math.round((fuel.right / gallon) * 10) / 10 },
        door: fit.opening ? 'open' : 'closed',
        looking: focus?.kind ?? null,
        crouched,
        grounded,
        aim: Math.round(aim * 100) / 100,
        yawDeg: Math.round((yaw * 180) / Math.PI),
        pitchDeg: Math.round((pitch * 180) / Math.PI),
      }
    },
    get fuel() {
      return fuel
    },
    // Both wing tanks as one fuel port (litres), for the career's load sheet and fuel stands.
    tanks: {
      capacityL: 2 * tankCapacity,
      level: () => fuel.left + fuel.right,
      add(liters: number) {
        const r = fillTanks(fuel, liters)
        fuel = r.tanks
        return r.into
      },
    },
    plane: () => d.root.position.toArray(),
    onHit(fn: (h: Hit) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    addTarget(t: Target) {
      targets.add(t)
      return () => targets.delete(t)
    },
    reset: layOut,
    snapshot,
    restore,
    dispose() {
      sfx.pour(false)
      resetDot()
      controls.dispose()
      sfx.dispose()
      fx.dispose()
      view.dispose()
      fit.dispose()
      d.scene.remove(world)
      world.traverse((o) => (o as T.Mesh).geometry?.dispose())
      for (const it of items.values()) {
        it.mesh.traverse((o) => (o as T.Mesh).geometry?.dispose())
        for (const m of it.glow) m.dispose()
      }
      for (const t of mats.textures) t.dispose()
      for (const m of Object.values(mats)) if (m instanceof T.Material) m.dispose()
      phys.dispose()
      listeners.clear()
      targets.clear()
      if (debug.__onFoot === api) delete debug.__onFoot
    },
  }
  // In development, the current instance is reachable from the console and test harnesses.
  const debug = globalThis as { __onFoot?: typeof api }
  if (import.meta.env.DEV) debug.__onFoot = api
  return api
}
export type OnFoot = Awaited<ReturnType<typeof onFoot>>
