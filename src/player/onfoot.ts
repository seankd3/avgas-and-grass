import * as T from 'three'
import type { Plane } from '../flight'
import type { Xbox } from '../gamepad'
import { prompt } from '../ui/bindings'
import { altitude, apron, runway, strips } from '../land'
import { contact } from '../wilderness/water'
import type { Obstacle } from '../world'
import type { Tread } from '../sim/soft'
import { anchors, drums } from './anchors'
import { climbTime, cues, inKeys, outKeys, sample, type Key, type Pose } from './climb'
import { body, physics, type Surface } from './body'
import { Drawn, stance } from './drawn'
import { catalog } from './catalog'
import { particles, sounds } from './effects'
import { fittings, slotsFor, type Doors } from './fittings'
import { shiftIn, type Station } from '../career/loadsheet'
import { fits, kitAboard, layout, reconcile, type FreightPort, type Load } from './freight'
import { avgasKgPerL, canCapacity, fill, fillTanks, gallon, pour, pourRate, tankCapacity, type Tanks } from './fuel'
import { busy, newGun, rounds, specs, update as updateGun, type Gun, type GunKind } from './guns'
import { Controls, type Intent } from './input'
import * as I from './inventory'
import * as H from './health'
import * as S from './survival'
import { breath } from './breath'
import { aimAssist, lookForward, shotDirection, pitchLimit, StickLook, mouse, zoomScale, type AimPoint } from './look'
import { firewood, itemModel, materials, modelOffset, shellModel, snowedOn, tarp as tarpModel } from './models'
import { oneShots } from './oneshots'
import { moorings } from './moorings'
import { fires, type Air, type FireView, type SavedFire } from './fires'
import { come, flightSuit, gone } from './pilot'
import type { Board } from '../fx/tracks'
import { drift, handholds } from './push'
import { bed, boardAt, rescue, type Ground } from './rescue'
import { spotter, type Sighting } from './spotter'
import type { CockpitControls } from '../cockpit/interaction'
import { asFreight, viewModel } from './viewmodel'
import { stepLength, walker, type Hold } from './walker'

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
  camera: T.Camera // the game camera, for what the dot is on while seated
  cockpitControls: CockpitControls
  doors: Doors // the airplane's hinged clamshell panels (aircraftModel.doorUpper / doorLower)
  latch?: (latched: boolean) => void // the cockpit's door latch, worked as the door opens and shuts
  latched?: () => boolean // the latch as the cockpit has it; working it from the seat swings the door
  audio: () => AudioContext | undefined
  muted: () => boolean
  walking: () => boolean
  board: () => void // switch main.ts to the cockpit once the player is in the seat
  cabin: (inside: boolean) => void // show the cabin interior instead of the exterior
  pause: () => void
  tanks: () => Tanks // the aircraft's wing tanks in litres, owned by src/systems
  tankCapacityL?: () => number // per-wing tank capacity in litres (long-range tip tanks expand this)
  pourTarget?: (eye: T.Vector3, dir: T.Vector3) => { id: string; name: string; distance: number; add(litres: number): number; blocked?: string } | undefined
  use?: () => string | null | void // the use button when nothing here is under the dot; a reason when it fails
  usable?: () => boolean // whether `use` has something under the dot (the career's slips and loads)
  /** How far a boot goes into snow or mud here, and the share of the pace left. */
  tread?: (feet: T.Vector3, carriedKg: number, snowshoes: boolean) => Tread | undefined
  /** How far the snow is cold enough to creak, 0 to 1. */
  snowCold?: () => number
  footfall?: (feet: T.Vector3, facing: T.Vector3, carriedKg: number, speed: number, snowshoes: boolean) => void // each step on the ground
  ground?: Ground // the snow and mud a shovel clears and a board bridges (src/fx/tracks)
  fueled?: (liters: number) => void // avgas drawn from a drum into a can, to be paid for
  sump?: () => string // drains the gascolator and the wing sumps; says what ran out (./sump)
  freight?: FreightPort // the career's job freight, carried, loaded and set down by hand
  // What the pilot's body is exposed to where it is: the weather, a shelter's air, the cabin, water
  // and radiant heat from what has been built (src/build). Seated: the airplane's cabin.
  exposure?: (feet: T.Vector3, seated: boolean) => Omit<S.Exposure, 'activity'> | undefined
  // The rain and wind over a fire standing at a point: none under a roof.
  weatherAt?: (at: T.Vector3) => Air
  // Whether there is dead wood to gather at a spot, and how wet it lies, 0 to 1.
  timber?: (x: number, z: number) => boolean
  woodWet?: () => number
  // The hands are on the field-build tool (src/build): Q, E, the fire and use buttons, and the
  // controller's bumpers, B and Y are its. True too on the frame a controller press put the tool away.
  busy?: () => boolean
  floats?: () => boolean // whether the career owns a set of floats
  skis?: () => boolean // and a pair of skis
  moved?: () => void // the airplane was towed somewhere else: put its model there
  sun?: () => T.Vector3 // toward the sun or the moon, whichever casts the shadows
}

const stuck = 0.1 // skis frozen down harder than this are worth a kick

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
// Something that can be shot that is not in the on-foot physics world, like an animal. Targets
// that can also be sighted give aim assist and the binocular lock something to work with.
export type Target = { id: string; test(origin: T.Vector3, direction: T.Vector3, range: number): number | null } & Partial<Sighting>

type Place = 'world' | 'cargo' | 'carried'
type Spec = { half: [number, number, number]; mass: number; name: string; displaces?: number }
type Item = {
  id: string
  kind: I.Kind
  spec: Spec // size and weight: the catalog's for kit, measured from the career's prop for freight
  place: Place
  slot: number // cargo slot while stowed; for freight, the order it went aboard
  fuel: number // litres, jerry cans only
  wet?: number // firewood only: 0 dry to 1 soaked
  boards?: number // planks only: one, or the pair
  laid?: boolean // planks only: bedded on the ground for a wheel, and out of the physics
  gun: Gun | null
  mesh: T.Group
  glow: T.MeshStandardMaterial[]
  glowBase: T.Color[] // each material's own emissive, which the glow returns to
  collected: boolean // freight whose job is over, left where it lies until the player walks off
  reported: [number, number] // freight: where the career was last told it is
}
type SavedItem = {
  id: string
  kind: I.Kind
  place: Place
  slot: number
  fuel: number
  wet?: number
  boards?: number
  laid?: boolean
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
  door: boolean
  serial: number
  health?: number
  body?: S.Survival
  fires?: SavedFire[]
}

type Focus =
  | { kind: 'item'; id: string }
  | { kind: 'cargo'; id: string }
  | { kind: 'door' }
  | { kind: 'board' }
  | { kind: 'stow' }
  | { kind: 'cap'; tank: 0 | 1 }
  | { kind: 'pourTarget'; name: string; blocked?: string; add: (litres: number) => number }
  | { kind: 'drum' }
  | { kind: 'wheel'; wheel: number }
  | { kind: 'ring'; ring: number }
  | { kind: 'sump' }
  | { kind: 'gather' }
  | { kind: 'lay'; x: number; z: number }
  | { kind: 'fire'; id: number }
  | { kind: 'straps' }

const fov = { base: 62, shotgun: 50, revolver: 46 }
const arm = 0.62 // how near the feet come to where the hands push, m
const move = { walk: 4.1, sprint: 6.6, crouch: 1.9, aim: 2.3, jump: 3.9, gravity: 9.81 }

export async function onFoot(d: Deps) {
  const mats = materials()
  const phys = await physics(d.obstacles, d.root, () => d.plane.season, () => d.plane.floats)
  const fit = fittings(d.root, mats, d.doors)
  // Opening the door works the cockpit latch too: unlatched while open, latched once shut.
  const setDoor = (open: boolean) => {
    fit.set(open)
    d.latch?.(!open)
  }
  const view = viewModel(d.scene, mats)
  const ties = moorings(d.scene, d.root, d.plane)
  const camp = fires(d.scene, d.weatherAt ?? (() => ({ rain: 0, windX: 0, windZ: 0 })), () => d.plane.season)
  let gathered = 0 // how far through an armful, 0 to 1
  let copse = { x: NaN, z: NaN, wood: false } // the last spot looked at for wood
  const pilot = flightSuit(d.root, d.cockpitControls, mats)
  const figure = walker(d.scene, mats)
  const fx = particles(d.scene)
  const audio = oneShots(d.audio)
  const sfx = sounds(audio.context, d.muted, d.snowCold)
  const controls = new Controls(d.canvas, d.walking, d.pause)
  const look = new StickLook()
  const world = new T.Group()
  world.name = 'onfoot-items'
  d.scene.add(world)

  let yaw = 0,
    pitch = 0,
    kickPitch = 0,
    kickYaw = 0,
    kickPitchV = 0,
    kickYawV = 0,
    knockPitch = 0, // a blow from an animal, which fades more slowly than recoil
    knockYaw = 0,
    springPitch = 0, // the recoil spring
    springYaw = 0,
    grounded = true,
    crouched = false,
    eye = body.standing - body.eye,
    vy = 0,
    coyote = 0,
    jumpBuffer = 0,
    sprinting = false,
    aim = 0,
    sprintBlend = 0,
    tread: Tread | undefined,
    reach = 0,
    pourBlend = 0,
    bob = 0,
    dip = 0,
    dipV = 0,
    serial = 0,
    clock = 0,
    lastTurn: [number, number] = [0, 0],
    wall = 9,
    pouringTank: number | null = null,
    drawn = 0,
    walkingBefore = false,
    grade = 0 // the rise over the run being walked, smoothed: uphill is harder work
  const vel = new T.Vector3(),
    horizontal = new T.Vector3()
  let inv = I.empty()
  const trod = new T.Vector3(NaN, 0, 0) // where the ground was last felt
  let health = H.fresh()
  // The body against the cold and the work (src/player/survival.ts), and what it shows.
  let survival = S.fresh()
  let cue = S.rested()
  const puffs = breath(d.scene)
  // The deep cold wears the pilot down to this, not past it: it leaves them to a bear.
  const coldFloor = 10
  // The wing tanks belong to the aircraft's systems (src/systems); pouring and the career's fuel
  // stand change them in place. Read through the getter, since a systems reset replaces them.
  const tanks = () => d.tanks()
  const tankCap = () => d.tankCapacityL?.() ?? tankCapacity
  const items = new Map<string, Item>()
  // The career's freight as it last listed it, and the revision of that list.
  const loads = new Map<string, Load>()
  let seen = -1,
    loadOrder = 0
  // A short line in the tip, for a moment: why a load would not go aboard.
  let said = { text: '', until: 0 }
  const say = (text: string) => (said = { text, until: clock + 3 })
  let focus: Focus | null = null
  let intent: Intent | null = null
  // A pull waiting on a gun that has left the hands is forgotten, not fired when it next comes up.
  let lastGun: Item | null = null
  const unqueued = (g: Gun | null) => {
    if (!g?.queued) return g
    const rest = { ...g }
    delete rest.queued
    return rest
  }
  function forget() {
    if (lastGun) lastGun.gun = unqueued(lastGun.gun)
    lastGun = null
  }
  // The controller is read once per rendered frame, before the walk's physics steps, so the steps
  // and the frame act on the same fresh input.
  let sampled = false
  function input() {
    if (sampled && intent) return intent
    sampled = true
    intent = controls.frame(d.pad, d.busy?.())
    if (intent.jump && !transition) jumpBuffer = 0.15
    return intent
  }
  // Climbing in or out: keyframes in the aircraft's frame, the time along them, and whether the
  // cabin interior is showing.
  type Transition = { dir: 'in' | 'out'; t: number; keys: Key[]; cabin: boolean }
  let transition: Transition | null = null
  const targets = new Set<Target>(),
    listeners = new Set<(h: Hit) => void>(),
    shotListeners = new Set<(x: number, z: number) => void>()
  const tmp = new T.Vector3(),
    tmp2 = new T.Vector3(),
    wishScratch = new T.Vector3(),
    dvScratch = new T.Vector3(),
    moveScratch = new T.Vector3(),
    rayOrigin = new T.Vector3(),
    rayDir = new T.Vector3(),
    tq = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0)
  const walkStep = 1 / 60
  let physLag = 0
  const walked = new Drawn(),
    drawnAt = stance() // where the eye is drawn this frame
  // Digging, laying boards and pushing (./rescue).
  const dig = rescue({
    root: d.root,
    plane: d.plane,
    ground: d.ground,
    ray: phys.ray,
    dug(what, at) {
      sfx.dig(what)
      fx.spade(what, at.x, at.z, tmp.set(-Math.cos(yaw), 0, -Math.sin(yaw)))
    },
    lay: layBoard,
    strap() {
      inv = I.strapOn(inv)
      trod.x = NaN
      sfx.strap()
    },
  })
  const shod = () => !!inv.feet
  // Where the hands go on the airplane, in its frame, and the same in the world.
  let holds: ReturnType<typeof handholds> | undefined
  const placed = [0, 1].map((): Hold => ({ pos: new T.Vector3(), quat: new T.Quaternion(), grasp: 'open' })) as [Hold, Hold]
  function onto(airplane: ReturnType<typeof handholds>) {
    d.root.updateWorldMatrix(true, false)
    d.root.getWorldQuaternion(rootQ)
    for (const [k, h] of airplane.entries()) {
      d.root.localToWorld(placed[k].pos.copy(h.pos))
      placed[k].quat.copy(rootQ).multiply(h.quat)
      placed[k].grasp = h.grasp
    }
    return placed
  }
  let braced = 0, // how far the hands are against the airplane, 0 to 1
    noseWas = 0
  let lastGlowId: string | null = null
  let lastDotOpacity = '',
    lastDotTransform = '',
    lastDotTransition = ''

  // Items.
  const greenAt = 0.7 // boughs cut green are wetter than any dead wood
  function makeItem(kind: I.Kit, id = 'i' + ++serial, wet?: number, boards = 2): Item {
    const green = kind === 'firewood' && (wet ?? 0) >= greenAt
    const model = green ? firewood(mats, true) : itemModel(kind, mats, boards)
    if (kind === 'planks') {
      const { half: [x, y, z], mass, displaces, name } = catalog.planks
      const pair = register(id, kind, { half: [x, y * boards, z], mass: mass * boards, displaces: displaces * boards, name: boards > 1 ? 'boards' : name }, model)
      pair.boards = boards
      return pair
    }
    model.position.set(...modelOffset[kind])
    const item = register(id, kind, green ? { ...catalog.firewood, mass: 5, name: 'green boughs' } : catalog[kind], model)
    if (kind === 'firewood') item.wet = wet ?? 0.2
    return item
  }
  // A job's freight looks like the career's prop for it, tag and all; its box is measured from it.
  function makeFreight(id: string): Item | null {
    const prop = d.freight?.mesh(id)
    if (!prop) return null
    const box = new T.Box3().setFromObject(prop)
    const size = box.getSize(new T.Vector3())
    prop.position.sub(box.getCenter(new T.Vector3()))
    const half: Spec['half'] = [Math.max(0.05, size.x / 2), Math.max(0.05, size.y / 2), Math.max(0.05, size.z / 2)]
    const load = loads.get(id)
    const old = items.get(id)
    if (old) discard(old)
    return register(id, 'freight', { half, mass: load?.kg ?? 20, name: load?.label ?? 'freight' }, prop)
  }
  function register(id: string, kind: I.Kind, spec: Spec, model: T.Object3D): Item {
    const mesh = new T.Group()
    mesh.add(model)
    // Each placed item gets its own copy of its materials so it can glow when looked at.
    const copies = new Map<T.Material, T.MeshStandardMaterial>()
    // Snow lies on it while it is out on the ground, not in the hands or aboard.
    const open = { get value() { return item.place === 'world' ? 1 : 0 } }
    mesh.traverse((o) => {
      const m = o as T.Mesh
      if (!m.isMesh) return
      const src = m.material as T.MeshStandardMaterial
      if (!copies.has(src)) copies.set(src, snowedOn(src.clone(), open))
      m.material = copies.get(src)!
      m.castShadow = m.receiveShadow = true
    })
    const glow = [...copies.values()]
    const item: Item = {
      id,
      kind,
      spec,
      place: 'world',
      slot: -1,
      fuel: kind === 'jerrycan' ? canCapacity : 0,
      gun: kind === 'shotgun' || kind === 'revolver' ? newGun(kind) : null,
      mesh,
      glow,
      glowBase: glow.map((m) => m.emissive.clone()),
      collected: false,
      reported: [NaN, NaN],
    }
    items.set(id, item)
    return item
  }
  function discard(it: Item) {
    take(it)
    it.mesh.traverse((o) => (o as T.Mesh).geometry?.dispose())
    for (const m of it.glow) {
      // Freight tags are drawn on canvases of their own.
      if (it.kind === 'freight') for (const t of [m.map, m.emissiveMap]) t?.dispose()
      m.dispose()
    }
    items.delete(it.id)
  }
  function putInWorld(item: Item, pos: T.Vector3, quat: T.Quaternion, velocity?: T.Vector3, spin?: T.Vector3) {
    item.place = 'world'
    item.slot = -1
    if (item.laid) item.laid = false
    world.add(item.mesh)
    phys.addItem(item.id, item.spec.half, item.spec.mass + item.fuel * avgasKgPerL, pos, quat, velocity, spin, item.spec.displaces)
    item.mesh.position.copy(pos)
    item.mesh.quaternion.copy(quat)
  }
  function take(item: Item) {
    phys.removeItem(item.id)
    item.mesh.removeFromParent()
    item.place = 'carried'
    item.slot = -1
  }
  const bayHalfWidth = 0.27 // inside the fabric at the baggage floor, metres
  function putInCargo(item: Item, slot: number) {
    phys.removeItem(item.id)
    item.place = 'cargo'
    item.slot = slot
    item.mesh.visible = true
    fit.cargo.add(item.mesh)
    item.mesh.position.copy(fit.slot(slot))
    const c = item.spec
    item.mesh.position.y += Math.min(c.half[0], c.half[1])
    // Tall slim things (guns) lie on their side; anything wider than it is long turns to lie along
    // the fuselage, and slides inboard so it stays inside the skin of the narrow baggage bay.
    const roll = c.half[1] > c.half[0] && item.kind !== 'jerrycan'
    const turn = !roll && c.half[0] > c.half[2]
    const across = roll ? c.half[1] : Math.min(c.half[0], c.half[2])
    const room = Math.max(0, bayHalfWidth - across)
    item.mesh.position.x = Math.max(-room, Math.min(room, item.mesh.position.x))
    item.mesh.quaternion.setFromEuler(new T.Euler(0, turn ? Math.PI / 2 : 0, roll ? Math.PI / 2 : 0))
  }
  function freeSlot(kind: I.Kind) {
    const used = new Set([...items.values()].filter((it) => it.place === 'cargo' && it.kind !== 'freight').map((it) => it.slot))
    return slotsFor(kind).find((i) => !used.has(i)) ?? -1
  }
  const forward = (out: T.Vector3) => out.set(Math.sin(yaw), 0, -Math.cos(yaw))
  const eyePos = (out: T.Vector3) => out.set(drawnAt.x, drawnAt.y + drawnAt.eye, drawnAt.z)
  // Puts the body somewhere at once, and the eye with it.
  function stand(at: T.Vector3) {
    phys.place(at)
    walked.reset(phys.feet, eye, dip, bob)
    walked.at(1, drawnAt)
  }
  function lookDir(out: T.Vector3) {
    return lookForward(out, yaw + kickYaw, pitch + kickPitch)
  }
  // Sets something down in front of the feet, or throws it.
  function release(c: I.Carried, thrown: boolean) {
    const item = items.get(c.id)
    if (!item) return
    const f = forward(new T.Vector3())
    const e = eyePos(new T.Vector3())
    const half = item.spec.half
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
    if (item.kind === 'freight') setDown(item)
  }
  let selected: Station | undefined
  function pickUp(item: Item) {
    selected = loads.get(item.id)?.station
    // One board onto the other makes the pair again.
    const other = held()
    if (item.boards === 1 && other?.boards === 1) {
      inv = I.remove(inv, other.id)
      discard(other)
      discard(item)
      item = makeItem('planks')
    }
    item.mesh.visible = true
    take(item)
    const r = I.pickUp(inv, { id: item.id, kind: item.kind })
    inv = r.inv
    for (const c of r.dropped) release(c, false)
    sfx.handle()
  }
  // Lays one board down to roll on, and keeps the other in hand.
  function layBoard(at: Parameters<typeof bed>[0]) {
    let board = held()
    if (!board?.boards) return
    inv = I.remove(inv, board.id)
    if (board.boards > 1) {
      discard(board)
      board = makeItem('planks', undefined, undefined, 1)
      pickUp(makeItem('planks', undefined, undefined, 1))
    }
    take(board)
    board.place = 'world'
    board.laid = true
    board.mesh.visible = true
    world.add(board.mesh)
    bed(at, board.mesh.position, board.mesh.quaternion)
    sfx.board()
  }
  const held = () => {
    const c = I.heldItem(inv)
    return c ? items.get(c.id) ?? null : null
  }
  const burden = () => I.burden(inv, inv.hands ? (items.get(inv.hands.id)?.spec.mass ?? 0) : 0)
  // What is in the arms, kg: a jerry can weighs its fuel too.
  const handLoad = () => {
    const h = held()
    return h ? h.spec.mass + (h.kind === 'jerrycan' ? h.fuel * avgasKgPerL : 0) : 0
  }

  // Job freight. The career says where each load is; these keep the items in step with it.
  function refresh() {
    loads.clear()
    for (const l of d.freight?.list() ?? []) loads.set(l.id, l)
  }
  function sync() {
    if (!d.freight) return
    seen = d.freight.revision()
    refresh()
    const have = new Map<string, Place>()
    for (const it of items.values()) if (it.kind === 'freight' && !it.collected) have.set(it.id, it.place)
    for (const step of reconcile(have, [...loads.values()])) {
      if (step.do === 'collect') {
        collect(items.get(step.id)!)
        continue
      }
      const it = step.do === 'create' ? makeFreight(step.load.id) : items.get(step.load.id)!
      if (!it) continue
      if (step.load.at === 'aboard') stow(it)
      else ground(it, step.load)
    }
    arrange()
  }
  // Where the career last had a load on the ground, as it sat there.
  function ground(it: Item, load: Load) {
    let turn = 0
    for (const ch of it.id) turn = (turn * 31 + ch.charCodeAt(0)) % 628
    const pos = new T.Vector3(load.x, altitude(load.x, load.z) + it.spec.half[1] + 0.02, load.z)
    putInWorld(it, pos, new T.Quaternion().setFromEuler(new T.Euler(0, turn / 100, 0)))
    it.reported = [load.x, load.z]
  }
  // Aboard: freight rides in the cabin where the career's load sheet put it.
  function stow(it: Item, order = ++loadOrder) {
    if (it.place === 'carried') inv = I.remove(inv, it.id)
    phys.removeItem(it.id)
    it.place = 'cargo'
    it.slot = order
    fit.cargo.add(it.mesh)
    arrange()
  }
  const freightAboard = () => [...items.values()].filter((it) => it.kind === 'freight' && it.place === 'cargo').sort((a, b) => a.slot - b.slot)
  const stowedAs = (it: Item) => ({ id: it.id, station: loads.get(it.id)?.station ?? ('rear' as Station), half: it.spec.half })
  function arrange() {
    const aboard = freightAboard()
    const spots = layout(aboard.map(stowedAs))
    for (const it of aboard) {
      const spot = spots.get(it.id)!
      it.mesh.position.set(...spot.at)
      if (loads.get(it.id)?.shifted) it.mesh.position.z += shiftIn * 0.0254
      it.mesh.rotation.set(spot.lay === 'z' ? Math.PI / 2 : 0, spot.turn ? Math.PI / 2 : 0, spot.lay === 'x' ? Math.PI / 2 : 0, 'YXZ')
      it.mesh.visible = !spot.hidden
    }
  }
  // The job is over or the load was lost. Something lying nearby stays until the player walks off.
  function collect(it: Item) {
    if (!it.id.startsWith('shop-') && it.place === 'world' && d.camera.position.distanceToSquared(it.mesh.position) < 40 ** 2) it.collected = true
    else {
      if (it.place === 'carried') inv = I.remove(inv, it.id)
      discard(it)
    }
  }
  // Hands full at the open doorway: kit goes to a baggage slot, freight aboard if the career has room.
  function stowHeld(h: Item): true | string {
    if (h.kind === 'freight') {
      if (loads.get(h.id)?.at !== 'aboard' || selected) {
        // The first station, or the one picked, where the pile stays under the roof.
        const others = freightAboard().map(stowedAs)
        const open = selected ? [selected] : (d.freight?.stations(h.id) ?? [])
        const station = open.find((s) => fits(others, { id: h.id, station: s, half: h.spec.half }))
        if (open.length && !station) return 'It won’t go in under the roof'
        const r = d.freight?.load(h.id, station) ?? 'Not here'
        if (r !== true) return r
      }
      selected = undefined
      stow(h)
      sync()
      return true
    }
    const slot = freeSlot(h.kind)
    if (slot < 0) return 'The baggage bay is full'
    inv = I.remove(inv, h.id)
    putInCargo(h, slot)
    return true
  }
  // Set down off the airplane, freight is unloaded (and delivered, at its destination).
  function setDown(it: Item) {
    const p = it.mesh.position
    if (loads.get(it.id)?.at !== 'aboard') return report(it, p.x, p.z)
    const r = d.freight?.unload(it.id, p.x, p.z)
    if (typeof r === 'string') say(r)
    it.reported = [p.x, p.z]
    sync()
  }
  function report(it: Item, x: number, z: number) {
    if (Math.hypot(x - it.reported[0], z - it.reported[1]) < 0.1) return
    it.reported = [x, z]
    d.freight?.moved(it.id, x, z)
  }
  // Each frame: catch up with the career, and tell it where loads on the ground have got to.
  function tend() {
    if (!d.freight) return
    if (d.freight.revision() !== seen) sync()
    const cam = d.camera.position
    for (const it of items.values()) {
      if (it.kind !== 'freight') continue
      if (it.collected) {
        if (cam.distanceToSquared(it.mesh.position) > 40 ** 2) discard(it)
      } else if (loads.get(it.id)?.at === 'ground') {
        if (it.place === 'carried') report(it, phys.feet.x, phys.feet.z)
        else if (it.place === 'world') report(it, it.mesh.position.x, it.mesh.position.z)
      }
    }
  }

  // The kit laid out on a tarp behind the right wing at Spruce Creek, and a full can by the drums.
  const tarp = tarpModel(mats)
  world.add(tarp)
  function clearItems() {
    for (const it of items.values()) discard(it)
  }
  // The pilot's kit on the tarp; the career's freight follows on the next frame (sync).
  function layOut() {
    clearItems()
    camp.clear()
    inv = I.empty()
    seen = -1
    setDoor(false)
    const at = (x: number, z: number, lift: number) => new T.Vector3(x, altitude(x, z) + lift, z)
    const e = (x: number, y: number, z: number) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'YXZ'))
    tarp.position.copy(at(3.0, 16.2, 0))
    putInWorld(makeItem('crate'), at(3.4, 16.5, 0.21), e(0, 0.25, 0))
    putInWorld(makeItem('revolver'), at(3.4, 16.5, 0.45), e(0, 0.9, Math.PI / 2))
    putInWorld(makeItem('shotgun'), at(2.45, 16.0, 0.05), e(0, 1.25, Math.PI / 2))
    putInWorld(makeItem('jerrycan'), at(3.95, 15.6, 0.25), e(0, 0.35, 0))
    putInWorld(makeItem('toolbox'), at(2.35, 16.85, 0.13), e(0, -0.3, 0))
    putInWorld(makeItem('jerrycan'), at(-23.1, 10.6, 0.25), e(0, 1.2, 0))
    putInWorld(makeItem('shovel'), at(1.95, 16.45, 0.08), e(0, 0.15, 0))
    putInWorld(makeItem('snowshoes'), at(2.95, 15.65, 0.06), e(0, 1.4, 0))
    putInWorld(makeItem('planks'), at(2.9, 17.45, 0.06), e(0, 1.6, 0))
  }
  layOut()

  const lightable = (v: FireView) => v.fuelKg > 0 && !v.lit && !camp.lighting(v.id)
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
      const freight = it.kind === 'freight'
      if (it.place === 'world') {
        // Delivered freight stays where it was set down, signed for.
        if (it.collected || (freight && loads.get(it.id)?.at !== 'ground')) continue
        consider({ kind: 'item', id: it.id }, it.mesh.position, Math.min(0.45, Math.max(...it.spec.half)) + 0.1, 2.4, it.laid ? 'plane' : 'item')
      } else if (it.place === 'cargo' && fit.open > 0.8 && (!h || I.isGun(h.kind))) {
        // A pod load is hidden under the fuselage. Reach it just below the sill.
        if (loads.get(it.id)?.station === 'pod') {
          const latch = d.root.localToWorld(new T.Vector3(...anchors.cargo.pod))
          consider({ kind: 'cargo', id: it.id }, latch, 0.25, 2.4, 'plane')
          continue
        }
        // A load in the cabin fills the doorway: with the dot on it, it is what A takes.
        const on = freight && it.mesh.visible ? dotOn(it, e, dir) : null
        if (on !== null && on < 2.6 && on / 100 - 1 < score) {
          best = { kind: 'cargo', id: it.id }
          score = on / 100 - 1
        } else consider({ kind: 'cargo', id: it.id }, it.mesh.getWorldPosition(new T.Vector3()), 0.28, 2.4, 'plane')
      }
    }
    consider({ kind: 'door' }, fit.handle(), 0.16, 2.2, 'plane')
    if (fit.open > 0.8) {
      // Arms full of a load, the whole doorway takes it. Otherwise the doorway is the way in, with
      // a gun in hand slung on the way up, and the baggage bay behind the seat takes the gun.
      // The same doorway handles the initial load and a change of station.
      const load = h && I.slotOf[h.kind] === 'hands'
      if (!load) consider({ kind: 'board' }, fit.doorway(), 0.32, 2.2, 'plane')
      if (h && (h.kind === 'freight' || freeSlot(h.kind) >= 0)) {
        consider({ kind: 'stow' }, fit.cargoReach(), 0.6, 2.8, 'plane')
        if (load) consider({ kind: 'stow' }, fit.doorway(), 0.6, 2.8, 'plane')
      }
    }
    if (h?.kind === 'jerrycan') {
      // The caps sit on top of the wing; reach up from beside the fuselage or a tire.
      for (const i of [0, 1] as const) {
        const cap = fit.cap(i)
        if (Math.hypot(cap.x - e.x, cap.z - e.z) < 1.9) consider({ kind: 'cap', tank: i }, cap, 0.45, 2.6, 'plane')
      }
      for (const drum of drums) consider({ kind: 'drum' }, tmp2.set(...drum).clone(), 0.45, 2.2, 'obstacle')
    }
    anchors.wheels.forEach((w, wheel) => consider({ kind: 'wheel', wheel }, d.root.localToWorld(tmp2.set(...w)).clone(), 0.42, 2.2, 'plane'))
    // The tie-down rings take a free pair of hands.
    if (!h) for (const ring of [0, 1, 2]) consider({ kind: 'ring', ring }, ties.ring(ring, new T.Vector3()), 0.3, 2.4, 'plane')
    // The gascolator drain, low under the cowl: arms full of a load can't reach it.
    if (d.sump && h?.kind !== 'freight') consider({ kind: 'sump' }, d.root.localToWorld(tmp2.set(...anchors.sump)).clone(), 0.25, 2.2, 'plane')
    if (h?.kind === 'jerrycan' && h.fuel > 0) {
      const pt = d.pourTarget?.(e, dir)
      if (pt) {
        const s = pt.distance * 0.15
        if (s < score) {
          const hit = phys.ray(e, dir, pt.distance)
          const own = !!hit?.solid?.startsWith(pt.id + ':')
          if (!hit || own || hit.distance >= pt.distance - 0.12) {
            best = { kind: 'pourTarget', name: pt.name, blocked: pt.blocked, add: pt.add }
            score = s
          }
        }
      }
    }
    // Fires already laid, and with nothing else in reach, the ground: wood to gather or a place for it.
    if (!h || h.kind === 'firewood')
      for (const v of camp.views) if (h || lightable(v)) consider({ kind: 'fire', id: v.id }, new T.Vector3(v.at.x, v.at.y + 0.2, v.at.z), 0.55, 2.8)
    if (!best && shod() && dir.y < -0.9 && (!h || I.isGun(h.kind))) return { kind: 'straps' }
    if (!best && dir.y < -0.35 && !d.usable?.() && (!h || h.kind === 'firewood')) {
      const hit = phys.ray(e, dir, 2.8)
      if (hit?.what === 'terrain') {
        const { x, z } = hit.point
        if (h) best = { kind: 'lay', x, z }
        else {
          if (!(Math.hypot(x - copse.x, z - copse.z) < 1)) copse = { x, z, wood: !!d.timber?.(x, z) }
          if (copse.wood) best = { kind: 'gather' }
        }
      }
    }
    return best
  }
  // How far along the view a freight item's box is, if the dot is on it.
  const boxRay = new T.Ray(),
    toItem = new T.Matrix4(),
    itemBox = new T.Box3()
  function dotOn(it: Item, e: T.Vector3, dir: T.Vector3) {
    it.mesh.updateWorldMatrix(true, false)
    toItem.copy(it.mesh.matrixWorld).invert()
    boxRay.set(e, dir).applyMatrix4(toItem)
    const [x, y, z] = it.spec.half
    itemBox.min.set(-x, -y, -z)
    itemBox.max.set(x, y, z)
    const hit = boxRay.intersectBox(itemBox, tmp2)
    return hit ? hit.applyMatrix4(it.mesh.matrixWorld).distanceTo(e) : null
  }
  function interact() {
    const f = focus
    if (!f || (f.kind === 'pourTarget' && f.blocked)) {
      // The career or field says why when it can't: shown for a moment in the tip by the dot.
      const why = d.use?.()
      if (why) say(why)
      return
    }
    if (f.kind === 'item' || f.kind === 'cargo') {
      const item = items.get(f.id)
      if (item) pickUp(item)
    } else if (f.kind === 'door') {
      setDoor(!fit.opening)
      sfx.door(fit.opening)
    } else if (f.kind === 'board') climbIn()
    else if (f.kind === 'stow') {
      const h = held()
      if (!h) return
      const r = stowHeld(h)
      if (r === true) sfx.thud(0.8)
      else say(r)
    } else if (f.kind === 'wheel') {
      if (ties.any()) return say('Untie it and pull the chocks first')
      const next = d.plane.next(d.floats?.(), d.skis?.()), afloat = d.plane.floats
      const off = afloat ? 'floats' : d.plane.skis && d.plane.parked && 'skis'
      if (!next) return say(off ? 'The ' + off + ' come off at ' + strips[0].name : 'Bring the airplane to a stop first')
      d.plane.swap(d.floats?.(), d.skis?.())
      sfx.thud(1)
      if (d.plane.floats === afloat) return
      // The shop tows it to the water or back to the strip, and the pilot rides along.
      d.moved?.()
      phys.syncPlane(true)
      phys.step(walkStep)
      stand(outsidePose(new T.Vector3()))
      say(d.plane.floats ? 'On floats, afloat off the beach' : 'Back on wheels, on the strip')
    } else if (f.kind === 'lay' || f.kind === 'fire') {
      const h = held()
      if (h?.kind === 'firewood') {
        if (f.kind === 'fire') camp.feed(f.id, h.spec.mass, h.wet ?? 0.2)
        else {
          if (Math.hypot(f.x - d.plane.x, f.z - d.plane.z) < 6) return say('Too close to the airplane')
          const r = camp.build(f.x, f.z, h.spec.mass, h.wet ?? 0.2)
          if (r !== true) return say(r)
        }
        inv = I.remove(inv, h.id)
        discard(h)
        sfx.thud(0.5)
      } else if (f.kind === 'fire') {
        const v = camp.views.find((v) => v.id === f.id)
        if (!v || !lightable(v)) return
        camp.light(f.id)
        sfx.handle()
        if (v.wet > 0.55) say('Too wet to catch')
      }
    } else if (f.kind === 'ring') {
      const r = ties.tie(f.ring)
      if (r === true) sfx.handle()
      else say(r)
    } else if (f.kind === 'straps') {
      inv = I.strapOff(inv)
      trod.x = NaN
      sfx.strap()
    } else if (f.kind === 'sump' && d.sump) {
      say(d.sump())
      sfx.drain()
    }
  }
  function canStrap(f: Focus) {
    return !held() && fit.open > 0.8 && (f.kind === 'board' || f.kind === 'cargo' || f.kind === 'door') &&
      [...loads.values()].some(l => l.at === 'aboard' && l.secured === false)
  }
  const label = (f: Focus | null, pad: boolean) => {
    const x = prompt('foot', pad, 'a', 'KeyE')
    if (!f) return ''
    const alt = prompt('foot', pad, 'x', 'KeyR')
    const strap = canStrap(f) ? ' · ' + alt + ' Tie down' : ''
    switch (f.kind) {
      // Focus is refreshed each frame, but the tip can be read between an action and the next frame.
      case 'item':
      case 'cargo': {
        const it = items.get(f.id)
        if (!it) return ''
        if (it.kind !== 'freight') return x + ' Pick up ' + it.spec.name + strap
        // Freight says what it is, its weight and, on the ground, where it is going.
        const load = loads.get(it.id)
        const to = f.kind === 'item' && load?.to
        return x + (f.kind === 'cargo' ? ' Take from ' + load?.station + ' · ' : ' Pick up ') + it.spec.name + ', ' + Math.round(it.spec.mass) + ' kg' + (to ? ' for ' + to : '') + strap
      }
      case 'door':
        return x + (fit.opening ? ' Close door' : ' Open door') + strap
      case 'board':
        return x + ' Climb in' + strap
      case 'stow': {
        const h = held()
        if (h?.kind !== 'freight') return h ? x + ' Stow ' + h.spec.name : ''
        const slots = d.freight?.stations(h.id) ?? []
        return x + ' Load ' + (selected ?? slots[0] ?? '(full)') + (slots.length > 1 ? ' · ' + alt + ' Station' : '')
      }
      case 'cap':
        return 'Hold ' + x + ' Pour fuel'
      case 'pourTarget':
        return f.blocked ? x + ' ' + f.blocked : 'Hold ' + x + ' Pour fuel into ' + f.name
      case 'drum':
        return 'Hold ' + x + ' Fill can'
      case 'wheel':
        if (d.plane.floats) return ties.any() ? '' : d.plane.next() ? x + ' Put the wheels back on' : ''
        if (d.plane.skis) {
          const next = ties.any() ? undefined : d.plane.next(d.floats?.(), true)
          return [next && x + (next === 'Floats' ? ' Fit the floats' : ' Put the wheels back on'), d.plane.frozen > stuck && alt + ' Rock the frozen skis loose'].filter(Boolean).join(' · ')
        }
        return (ties.any() ? '' : x + ({ Floats: ' Fit the floats · ', Skis: ' Fit the skis · ' }[d.plane.next(d.floats?.(), d.skis?.()) as string] ?? ' Swap tires · ')) + alt + (ties.chock(f.wheel) ? ' Pull the chocks' : ' Chock the wheel')
      case 'ring':
        return x + (ties.rope(f.ring) ? ' Untie the ' : ' Tie down the ') + ties.names[f.ring]
      case 'gather':
        return 'Hold ' + x + ' Gather firewood · Hold ' + (pad ? 'X' : 'R') + ' Cut green boughs'
      case 'lay':
        return x + ' Lay a fire'
      case 'fire': {
        const h = held()
        return x + (!h ? ' Light it' : h.wet! >= greenAt ? ' Heap the boughs on for smoke' : ' Put it on the fire')
      }
      case 'sump':
        return x + ' Drain gascolator sump'
      case 'straps':
        return x + ' Take off the snowshoes'
    }
  }
  // What the fire button does with what is in the hands.
  const task = (pad: boolean) => {
    const x = prompt('foot', pad, 'rt', 'Left mouse')
    if (dig.grip) return pad ? 'Left stick: push, pull or swing it' : ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((k) => prompt('foot', false, 'a', k)).join(' ') + ' Push, pull or swing it'
    switch (dig.task?.kind) {
      case 'dig':
        return 'Hold ' + x + (dig.task.what === 'snow' ? ' Dig' : ' Scrape off the mud')
      case 'lay':
        return x + ' Lay a board'
      case 'strap':
        return x + ' Strap on the snowshoes'
      case 'push':
        return 'Hold ' + x + ' Push'
    }
    return ''
  }
  const words = (pad: boolean) => [dig.grip ? '' : label(focus, pad), task(pad)].filter(Boolean).join(' · ')

  // Boarding and climbing out: one continuous first-person move along the climb keyframes.
  const rootQ = new T.Quaternion(),
    turnQ = new T.Quaternion(),
    euler = new T.Euler(0, 0, 0, 'YXZ')
  // A world camera pose expressed in the aircraft's frame.
  function localPose(pos: T.Vector3, q: T.Quaternion): Pose {
    d.root.updateWorldMatrix(true, false)
    const p = d.root.worldToLocal(pos.clone())
    d.root.getWorldQuaternion(rootQ)
    euler.setFromQuaternion(turnQ.copy(rootQ).invert().multiply(q), 'YXZ')
    return { p: [p.x, p.y, p.z], yaw: -euler.y, pitch: euler.x, roll: euler.z }
  }
  function worldPose(pose: Pose, pos: T.Vector3, q: T.Quaternion) {
    d.root.updateWorldMatrix(true, false)
    d.root.localToWorld(pos.set(...pose.p))
    d.root.getWorldQuaternion(q)
    q.multiply(turnQ.setFromEuler(euler.set(pose.pitch, -pose.yaw, pose.roll, 'YXZ')))
  }
  // The ground (or frozen lake ice) below the door, in the aircraft's frame.
  function groundBelowDoor() {
    d.root.updateWorldMatrix(true, false)
    const at = d.root.localToWorld(new T.Vector3(...(d.plane.floats ? anchors.offFloat : anchors.outside)))
    const surface = contact(at.x, at.z, d.plane.season)
    at.y = surface.ice ? surface.bed : altitude(at.x, at.z)
    return d.root.worldToLocal(at).y
  }
  const standingEye = body.standing - body.eye
  // Seated, the door is "under the dot" when the view ray meets the door opening within reach.
  const doorBox = new T.Box3(
    new T.Vector3(0.3, anchors.door.hingeBottom, anchors.door.front),
    new T.Vector3(0.5, anchors.door.hingeTop, anchors.door.back),
  )
  function doorUnderDot(camera: T.Camera) {
    d.root.updateWorldMatrix(true, false)
    const o = d.root.worldToLocal(camera.getWorldPosition(new T.Vector3()))
    d.root.getWorldQuaternion(rootQ)
    const dir = camera.getWorldDirection(new T.Vector3()).applyQuaternion(turnQ.copy(rootQ).invert())
    const hit = new T.Ray(o, dir).intersectBox(doorBox, new T.Vector3())
    return !!hit && hit.distanceTo(o) < 1.2
  }
  const stopped = () => d.plane.parked
  function climbIn() {
    // Whatever is in both hands goes in first, or is set down by the door if there is no room.
    const h = held()
    if (h && I.slotOf[h.kind] === 'hands' && stowHeld(h) !== true) {
      inv = I.remove(inv, h.id)
      release({ id: h.id, kind: h.kind }, false)
    }
    // The snowshoes come off at the door.
    if (inv.feet) {
      const shoes = inv.feet, slot = freeSlot('snowshoes')
      inv = I.remove(inv, shoes.id)
      if (slot >= 0) putInCargo(items.get(shoes.id)!, slot)
      else release(shoes, false)
    }
    dig.release()
    inv = { ...inv, held: null }
    const cam = eyePos(new T.Vector3())
    const start = localPose(cam, new T.Quaternion().setFromEuler(new T.Euler(pitch, -yaw, 0, 'YXZ')))
    transition = { dir: 'in', t: 0, keys: inKeys(start, groundBelowDoor(), standingEye), cabin: false }
    setDoor(true)
    sfx.handle()
  }
  // Where the pilot comes out: by the door if there is room, stooped if the wing has come down, or else clear of the wreck.
  function outsidePose(pos: T.Vector3) {
    d.root.updateWorldMatrix(true, false)
    const by = d.plane.floats ? anchors.offFloat : anchors.outside
    const spots = [by, ...anchors.wayOut]
    for (const tall of [body.standing, body.crouching]) for (const spot of tall === body.standing ? [by] : spots) {
      d.root.localToWorld(pos.set(...spot))
      pos.y = altitude(pos.x, pos.z)
      if (!phys.clear(pos, tall)) continue
      crouched = tall === body.crouching
      return pos
    }
    // Nowhere under it either: standing, out past everything.
    d.root.localToWorld(pos.set(...anchors.wayOut[anchors.wayOut.length - 1]))
    pos.y = altitude(pos.x, pos.z)
    return pos
  }

  // Camera bob also moves the origin of a shot. Interactions continue
  // to use the standing/crouched eye, independent of the gait cycle.
  function walkingEye(out: T.Vector3) {
    const speed = grounded ? Math.min(1.5, horizontal.length() / move.walk) : 0
    const motion = speed * (1 - 0.85 * aim)
    eyePos(out)
    out.y += (0.014 - Math.abs(Math.cos(drawnAt.bob)) * 0.028) * motion + drawnAt.dip * 0.1
    return Math.sin(drawnAt.bob) * 0.006 * motion
  }

  // Shooting.
  function shoot(kind: GunKind) {
    const s = specs[kind]
    const e = new T.Vector3(), base = lookDir(new T.Vector3())
    walkingEye(e)
    const right = tmp.crossVectors(base, up).normalize().clone(),
      upward = tmp2.crossVectors(right, base).normalize().clone()
    const moving = Math.min(1, horizontal.length() / move.walk)
    const spread = s.spread * (1 + (1 - aim) * (kind === 'shotgun' ? 1.2 : 5)) * (1 + moving * (1 - aim))
    for (let i = 0; i < s.pellets; i++) {
      const dir = shotDirection(base, right, upward, spread, aim, i)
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
    d.pad.knock(kind === 'shotgun' ? 0.95 : 0.7, performance.now())
    for (const fn of shotListeners) fn(e.x, e.z)
    // The muzzle flips the view up on the frame of the shot; it peaks within about 40 ms and is
    // back on target in about a fifth of a second.
    const k = kind === 'shotgun' ? 3.2 : 2.4
    kickPitchV += k * (0.8 + 0.2 * Math.random()) * (1 - 0.35 * aim)
    kickYawV += (Math.random() - 0.5) * k * 0.4
    sfx.shot(kind)
    fx.muzzle(view.effectPoint(view[kind].muzzle, d.camera), base)
  }
  // The view's kick: the recoil spring, in small fixed steps so a long frame cannot make it blow
  // up, plus any blow from an animal.
  function recoil(dt: number) {
    const n = Math.ceil(dt / (1 / 240)),
      h = dt / n
    for (let j = 0; j < n; j++) {
      kickPitchV += (-springPitch * 576 - kickPitchV * 41) * h
      kickYawV += (-springYaw * 576 - kickYawV * 41) * h
      springPitch += kickPitchV * h
      springYaw += kickYawV * h
    }
    knockPitch *= Math.exp(-dt * 7.5)
    knockYaw *= Math.exp(-dt * 7.5)
    // Cold hands tremble and a winded chest heaves with each breath: the sight drifts, more with a
    // gun to the eye. Still when warm and rested.
    const hold = 0.35 + 0.65 * aim
    const shake = cue.tremor * 0.004 * hold,
      heave = cue.winded * 0.008 * hold,
      chest = 2 * Math.PI * puffs.cycle
    kickPitch = springPitch + knockPitch + shake * Math.sin(clock * 23) * Math.sin(clock * 2.3 + 1) + heave * Math.sin(chest)
    kickYaw = springYaw + knockYaw + shake * 0.8 * Math.sin(clock * 19 + 2) + heave * 0.35 * Math.sin(chest + 1)
  }
  // Animals near the dot for aim assist, and whether the view to something is clear of terrain
  // and obstacles, for the binocular lock.
  const aimPoints: AimPoint[] = []
  const sightings = () => [...targets].filter((t): t is Target & Sighting => !!t.sight && !!t.locate)
  function gather(eye: T.Vector3, range: number) {
    aimPoints.length = 0
    for (const t of targets)
      t.sight?.(eye, range, (_, p, radius, alive) => {
        if (alive) aimPoints.push({ x: p.x, y: p.y, z: p.z, radius })
      })
    return aimPoints
  }
  const sightDir = new T.Vector3()
  function clearView(from: T.Vector3, to: T.Vector3) {
    const distance = from.distanceTo(to)
    const steps = Math.min(80, Math.ceil(distance / 6))
    for (let j = 1; j < steps; j++) {
      const t = j / steps
      if (altitude(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t) > from.y + (to.y - from.y) * t) return false
    }
    const hit = phys.ray(from, sightDir.subVectors(to, from).normalize(), distance)
    return !hit || hit.distance > distance - 1
  }
  const spot = spotter(clearView)
  function emit(h: Hit) {
    for (const fn of listeners) fn(h)
  }
  let hullDelay = 0
  function gunEvents(kind: GunKind, events: string[], spentBefore: number) {
    for (const ev of events) {
      if (ev === 'fire') shoot(kind)
      else if (ev === 'dry') sfx.dry()
      else if (ev === 'pump') {
        sfx.pump()
        hullDelay = 0.09
      } else if (ev === 'insert') sfx.insert()
      else if (ev === 'open') sfx.open()
      else if (ev === 'eject') {
        sfx.eject()
        for (let i = 0; i < spentBefore; i++) {
          const c = new T.Mesh(new T.CylinderGeometry(0.0062, 0.0062, 0.032, 10), mats.brass)
          fx.eject(c, view.effectPoint(view.revolver.cylinder, d.camera), tmp2.set((Math.random() - 0.5) * 0.6, -0.5, (Math.random() - 0.5) * 0.6))
        }
      } else if (ev === 'load') sfx.load()
      else if (ev === 'close') sfx.close()
    }
  }

  // Per render frame: input, look, interaction, items, guns, the view model and the aircraft fittings.
  // `ahead` is the time main.ts has yet to step, so the walk is drawn exactly where it should be by now.
  function frame(dt: number, walking: boolean, zoom: number, ahead = 0) {
    clock += dt
    walked.at((physLag + ahead) / walkStep, drawnAt)
    tend()
    const exposed = d.exposure?.(phys.feet, !walking)
    // The work of getting about: the pace, what is in the arms, the climb and the water.
    const afoot = walking && !transition
    const activity = afoot ? Math.min(2, dig.work + S.effort(horizontal.length() / move.walk / (tread?.pace ?? 1), handLoad(), grounded ? grade : 0, exposed?.immersion ?? 0)) : 0
    if (exposed) {
      const e = { ...exposed, activity }
      survival = S.stepSurvival(survival, e, dt)
      cue = S.cues(survival, e)
      // Deep hypothermia wears the pilot down until the core warms back up or they reach warm
      // shelter; otherwise wounds mend, at the pace the body's warmth and dryness allow.
      const harm = Math.min(S.coldHarm(survival, e) * dt, health.points - coldFloor)
      health = harm > 0 ? H.wound(health, harm) : H.recover(health, dt, S.healing(survival, e))
    } else if (walking) health = H.recover(health, dt)
    if (afoot) puffs.update(dt, d.camera, cue.breath, cue.steam, cue.breathRate, cue.heave, { x: 0, z: 0 })
    else puffs.hide()
    fit.update(dt)
    fx.update(dt)
    ties.update()
    camp.update(dt, d.camera.position)
    // Game time only. A paused or hot-swapped scene cannot emit a late case.
    if (hullDelay > 0) {
      hullDelay = walking ? Math.max(0, hullDelay - dt) : 0
      if (!hullDelay && walking && view.shotgun.root.visible) {
        const v = tmp.set(1, 0.4, 0.1).applyQuaternion(tq.setFromEuler(new T.Euler(0, -yaw, 0))).multiplyScalar(2.6).add(horizontal)
        fx.eject(shellModel(mats), view.effectPoint(view.shotgun.port, d.camera), v)
      }
    }
    const cam = d.camera.position
    tarp.visible = cam.distanceToSquared(tarp.position) < 400 ** 2
    let boards: Board[] | undefined
    for (const it of items.values()) {
      if (it.place === 'world') it.mesh.visible = cam.distanceToSquared(it.mesh.position) < 140 ** 2
      const board = it.kind === 'planks' && it.place === 'world' && boardAt(it.mesh.position, it.mesh.quaternion)
      if (board) (boards ??= []).push(board)
    }
    dig.boards(boards)
    if (!walking) {
      fx.setArmed(false)
      if (walkingBefore) {
        controls.release()
        sfx.pour(false)
      }
      walkingBefore = false
      sampled = false
      jumpBuffer = 0
      forget()
      spot.release()
      dig.release()
      braced = 0
      holds = undefined
      physLag = 0
      view.rig.visible = false
      // The latch worked from inside opens or shuts the door.
      const open = d.latched ? !d.latched() : fit.opening
      if (open !== fit.opening) {
        fit.set(open)
        sfx.door(open)
      }
      // From the seat, the door glows when the dot is on it and the airplane is stopped.
      fit.highlight(stopped() && doorUnderDot(d.camera) ? 'door' : null, clock)
      resetDot()
      return
    }
    if (!walkingBefore) {
      controls.clear()
      look.reset()
      physLag = 0
    }
    walkingBefore = true
    phys.syncPlane()
    const i = input()
    sampled = false
    // The field-build tool is in hand: its own keys place and turn things, so the hands do nothing else.
    if (d.busy?.()) i.interact = i.interactHeld = i.drop = i.fire = i.fireHeld = i.aim = i.reload = i.useHeld = false
    const h = held()
    const gun = h?.gun ?? null
    const binoculars = zoom > 1.03
    if (!binoculars || transition) spot.release()
    // Look. The same stick turn sweeps the same part of the screen at any zoom.
    const currentFov = (fov.base + ((gun ? fov[gun.kind] : fov.base) - fov.base) * aim) / zoom
    const scale = zoomScale(currentFov, fov.base)
    let [dx, dy] = transition ? [0, 0] : look.delta(i.stickX, i.stickY, dt, scale)
    if (!transition) {
      dx += i.mouseX * mouse.radiansPerCount * scale
      dy += i.mouseY * mouse.radiansPerCount * scale
    }
    const eye = eyePos(rayOrigin)
    const turned = { yaw, pitch }
    if (spot.follow(turned, eye, dx, dy, Math.hypot(i.stickX, i.stickY), dt)) {
      dx = turned.yaw - yaw
      dy = pitch - turned.pitch
    } else if (gun && !binoculars && !transition && i.pad && !i.mouseX && !i.mouseY && (dx || dy)) {
      // Controller aim assist: slower over an animal and drawn gently toward it.
      const a = aimAssist(eye, yaw + kickYaw, pitch + kickPitch, gather(eye, specs[gun.kind].range), dx, dy, aim)
      dx = dx * a.scale + a.yaw
      dy = dy * a.scale - a.pitch
    }
    yaw += dx
    pitch = Math.max(pitchLimit[0], Math.min(pitchLimit[1], pitch - dy))
    lastTurn = [dx / Math.max(dt, 1e-3), -dy / Math.max(dt, 1e-3)]

    if (transition) {
      // A, X or B again skips to the end. The press that started climbing out is ignored.
      if (transition.t > 0.25 && (i.interact || i.reload || i.crouch)) skipTransition()
      advanceTransition(dt)
      recoil(dt)
      reach = 0
      updateView(dt, gun, binoculars)
      return
    }
    // Movement intents consumed by the fixed step.
    if (i.crouch) crouched = !crouched
    sprinting = i.sprint && burden().sprint && !shod() && !dig.grip && aim < 0.3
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
      if (r.dropped) {
        view.drop()
        // Guns and kit are tossed; a job's freight is set down.
        release(r.dropped, r.dropped.kind !== 'freight')
      }
    }
    // Interaction.
    focus = pick()
    if (i.reload && focus?.kind === 'wheel' && !d.plane.floats && !held()?.gun) {
      if (!d.plane.skis) ties.block(focus.wheel)
      else if (d.plane.frozen > stuck) say(d.plane.rock() > stuck ? 'Still frozen. Rock her again' : 'The skis are loose')
      sfx.thud(0.4)
    }
    if (i.reload && focus && d.freight) {
      const cargo = held()
      if (focus.kind === 'stow' && cargo?.kind === 'freight') {
        const slots = d.freight.stations(cargo.id)
        if (slots.length) selected = slots[(slots.indexOf(selected ?? slots[0]) + 1) % slots.length]
      } else if (canStrap(focus) && d.freight.secure()) {
        sync()
        sfx.handle()
        say('Freight secured')
      }
    }
    // With the glasses up, the use button locks onto the animal under the dot, or lets it go.
    const lockable = binoculars && !spot.locked && spot.can(sightings(), eye, yaw, pitch)
    if (i.interact && (spot.locked || lockable)) {
      if (spot.locked) spot.release()
      else spot.lock(sightings(), eye, yaw, pitch)
    } else if (i.interact) {
      interact()
      focus = pick() // what is in reach has changed
    }
    // The view turns with the airplane while the hands are on it.
    if (dig.grip) yaw += d.plane.heading - noseWas
    noseWas = d.plane.heading
    const free = d.busy?.() || binoculars || !grounded || held()?.gun
    if (dig.frame(dt, { eye: eyePos(rayOrigin), dir: lookDir(rayDir), kind: free ? undefined : (held()?.kind ?? null), fire: i.fire, held: i.fireHeld, pace: cue.pace * (1 - 0.35 * cue.stiffness) }) && ties.any())
      say('Untie it and pull the chocks first')
    braced += ((dig.grip ? 1 : 0) - braced) * Math.min(1, dt * 8)
    if (dig.grip && !holds) holds = handholds(dig.grip, d.root.worldToLocal(eyePos(new T.Vector3())))
    if (braced < 0.01) braced = 0
    if (!braced && !dig.grip) holds = undefined
    const h2 = held()
    // Hold to pour or fill.
    let pouring: number | null = null
    if ((i.interactHeld || i.useHeld) && h2?.kind === 'jerrycan' && focus?.kind === 'cap' && h2.fuel > 0) {
      pouring = focus.tank
      if (pourBlend > 0.7) {
        const side = focus.tank === 0 ? 'left' : 'right'
        const r = pour(h2.fuel, tanks()[side], dt, undefined, tankCap())
        h2.fuel = r.can
        tanks()[side] = r.tank
      }
    } else if ((i.interactHeld || i.useHeld) && h2?.kind === 'jerrycan' && focus?.kind === 'pourTarget' && !focus.blocked && h2.fuel > 0) {
      pouring = 2
      if (pourBlend > 0.7) {
        const added = focus.add(Math.min(h2.fuel, pourRate * dt))
        h2.fuel = Math.max(0, h2.fuel - added)
      }
    }
    // Breaking an armful of dead limbs takes a few seconds, and cutting boughs about as long.
    const cutting = i.useHeld || i.reloadHeld
    if (focus?.kind === 'gather' && !h2 && (i.interactHeld || cutting)) {
      const was = Math.floor(gathered * 4)
      gathered += dt / 3
      if (Math.floor(gathered * 4) > was) sfx.step('grass', 0.9)
      if (gathered >= 1) {
        gathered = 0
        pickUp(makeItem('firewood', undefined, cutting ? 0.85 : Math.min(greenAt - 0.05, 0.12 + 0.55 * (d.woodWet?.() ?? 0))))
      }
    } else gathered = 0
    const filling = (i.interactHeld || i.useHeld) && h2?.kind === 'jerrycan' && focus?.kind === 'drum' && h2.fuel < canCapacity
    if (filling && h2) {
      const before = h2.fuel
      h2.fuel = fill(h2.fuel, dt)
      drawn += h2.fuel - before
    }
    // The drum's fuel goes on the account once the pump stops.
    if (!filling && drawn > 0) {
      d.fueled?.(drawn)
      drawn = 0
    }
    if ((pouring !== null && pourBlend > 0.7) !== (pouringTank !== null)) sfx.pour(pouring !== null && pourBlend > 0.7)
    pouringTank = pouring !== null && pourBlend > 0.7 ? pouring : null
    if (filling) sfx.pour(true)
    else if (pouringTank === null) sfx.pour(false)
    // Numb fingers are slow at the cap, the pump and the loading gate.
    const deft = 1 - 0.35 * cue.stiffness
    pourBlend += ((pouring !== null ? 1 : 0) - pourBlend) * Math.min(1, dt * 6 * deft)
    // Guns.
    const g = h2?.gun ?? null
    fx.setArmed(!!g)
    const wantAim = !!g && i.aim && !binoculars && view.ready
    if (wantAim) sprinting = false
    // Aiming down the sights: a fast ease-out, 95% there in about 0.16 s and settled by 0.2 s at
    // any frame rate. The last few percent run out linearly instead of creeping.
    const toward = (wantAim ? 1 : 0) - aim
    const eased = toward * (1 - Math.exp(-dt / 0.05)),
      least = Math.sign(toward) * Math.min(Math.abs(toward), dt / 0.6)
    aim += Math.abs(eased) > Math.abs(least) ? eased : least
    if (lastGun !== h2) forget()
    lastGun = g ? h2 : null
    if (g && h2) {
      // The pull reaches the gun the frame it happens; one made while the gun is still coming up
      // or the pump is still cycling waits in the gun's buffer.
      const fire = i.fire && !binoculars
      if (fire) sprinting = false
      const spentBefore = g.kind === 'revolver' ? g.spent : 0
      const r = updateGun(g, { fire, reload: i.reload && view.ready, raised: view.ready && !binoculars }, dt * deft)
      h2.gun = r.gun
      gunEvents(g.kind, r.events, spentBefore)
    }
    recoil(dt)
    sprintBlend += ((sprinting && horizontal.length() > 2 ? 1 : 0) - sprintBlend) * Math.min(1, dt * 8)
    // The empty hand reaches toward what can be grabbed.
    reach += ((focus && !h2 && !dig.grip ? 1 : 0) - reach) * Math.min(1, dt * 7)
    highlight(lockable || spot.locked)
    syncItems()
    // Wall in front, for lowering the gun.
    wall = phys.ray(eyePos(rayOrigin), lookDir(rayDir), 1.2)?.distance ?? 9
    updateView(dt, g, binoculars)
  }
  let carrying = ''
  function updateView(dt: number, gun: Gun | null, hidden: boolean) {
    const h = held()
    const load = h && asFreight.find((k) => k === h.kind) ? 'freight' : (h?.kind as Exclude<I.Kind, (typeof asFreight)[number]> | undefined)
    if (h && load === 'freight' && h.id !== carrying) {
      carrying = h.id
      view.carry(h.mesh, h.spec.half)
    }
    // A camera is needed for the rig; it follows the pose computed in view().
    view.update(dt, {
      camera: cameraProxy,
      kind: load ?? null,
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
      stroke: dig.stroke,
      stride: pace(),
      sun: d.sun?.(),
      fuel: h?.kind === 'jerrycan' ? h.fuel / canCapacity : 0,
    })
  }
  const cameraProxy = new T.Object3D()
  const dot = document.getElementById('aim')
  const resetDot = () => {
    if (!dot) return
    if (lastDotOpacity !== '') {
      dot.style.opacity = ''
      lastDotOpacity = ''
    }
    if (lastDotTransform !== '') {
      dot.style.transform = ''
      lastDotTransform = ''
    }
  }
  function highlight(sighted = false) {
    const glow = 0.08 + 0.05 * Math.sin(clock * 6)
    const activeId = focus?.kind === 'item' || focus?.kind === 'cargo' ? focus.id : null
    if (lastGlowId && lastGlowId !== activeId) {
      const prev = items.get(lastGlowId)
      if (prev) prev.glow.forEach((m, i) => m.emissive?.copy(prev.glowBase[i]))
    }
    if (activeId) {
      const cur = items.get(activeId)
      if (cur) for (const m of cur.glow) m.emissive?.setRGB(glow, glow * 0.85, glow * 0.6)
    }
    lastGlowId = activeId
    const f = focus
    fit.highlight(
      f?.kind === 'door' || f?.kind === 'board' ? 'door' : f?.kind === 'cap' ? (f.tank === 0 ? 'cap0' : 'cap1') : f?.kind === 'stow' ? 'cargo' : null,
      clock,
    )
    // The center dot (main.ts draws it) fades while aiming down the sights and grows a little
    // over something that can be used.
    if (dot) {
      const op = String(1 - 0.85 * aim)
      const tr = f || dig.task || sighted || d.usable?.() ? 'scale(1.5)' : ''
      if (op !== lastDotOpacity) {
        dot.style.opacity = op
        lastDotOpacity = op
      }
      if (tr !== lastDotTransform) {
        dot.style.transform = tr
        lastDotTransform = tr
      }
      if (lastDotTransition !== 'transform 120ms ease-out') {
        dot.style.transition = 'transform 120ms ease-out'
        lastDotTransition = 'transform 120ms ease-out'
      }
    }
  }
  function syncItems() {
    for (const it of items.values()) if (it.place === 'world') phys.itemPose(it.id, it.mesh.position, it.mesh.quaternion)
  }


  function advanceTransition(dt: number) {
    const tr = transition!
    const total = tr.dir === 'in' ? climbTime.in : climbTime.out
    const before = tr.t
    tr.t = Math.min(total, tr.t + dt)
    for (const cue of cues(tr.keys, before, tr.t)) {
      if (cue === 'step') sfx.step(surface(), 0.9)
      else if (cue === 'land') sfx.land(0.5)
      else if (cue === 'seat') sfx.thud(0.5)
      else if (cue === 'door-close') {
        setDoor(false)
        sfx.door(false)
      }
    }
    // Inside the cabin for the first half of climbing out and the second half of climbing in.
    const inside = tr.dir === 'in' ? tr.t > total * 0.55 : tr.t < total * 0.45
    if (inside !== tr.cabin) {
      tr.cabin = inside
      d.cabin(inside)
    }
    if (tr.t < total) return
    transition = null
    if (tr.dir === 'in') return d.board()
    // Hand the view over to walking exactly where the move ended.
    const end = sample(tr.keys, total)
    const q = new T.Quaternion()
    worldPose(end, new T.Vector3(), q)
    euler.setFromQuaternion(q, 'YXZ')
    yaw = -euler.y
    pitch = euler.x
    // The airplane may have come down meanwhile: stoop under it, or get out from there.
    phys.syncPlane(true)
    phys.step(walkStep)
    if (phys.clear(phys.feet, phys.height)) return
    const at = outsidePose(new T.Vector3())
    phys.resize(crouched ? body.crouching : body.standing)
    if (at.distanceTo(phys.feet) > 0.2) {
      eye = phys.height - body.eye
      stand(at)
    }
  }
  function skipTransition() {
    const tr = transition!
    const total = tr.dir === 'in' ? climbTime.in : climbTime.out
    if (tr.dir === 'in' && fit.opening) {
      setDoor(false)
      sfx.door(false)
    }
    tr.t = total - 1e-3
  }

  // Fixed 60 Hz step: the body (downsampled from main's 120 Hz flight loop to avoid Rapier WASM churn).
  function step(dt: number) {
    if (transition || !walkingBefore) return
    const i = input()
    physLag += dt
    if (physLag < walkStep - 1e-6) return
    const stepDt = walkStep
    physLag -= walkStep
    const b = burden()
    if (d.tread && !(phys.feet.distanceToSquared(trod) < 0.01)) {
      trod.copy(phys.feet)
      tread = d.tread(phys.feet, handLoad(), shod())
    }
    // Standing up fails under a wing or the tail; stay crouched until there is room.
    if (!phys.resize(crouched ? body.crouching : body.standing)) crouched = true
    // Winded or deeply cold, the legs are heavy: the run shortens toward a walk and the walk slows.
    const run = move.walk + (move.sprint - move.walk) * cue.sprint
    const top = (crouched ? move.crouch : sprinting ? run : move.walk) * cue.pace * b.speed * (grounded ? tread?.pace ?? 1 : 1) * (shod() ? (tread?.on === 'snow' ? 0.9 : 0.65) : 1) * (1 - 0.45 * aim)
    const f = forward(tmp)
    const r = tmp2.set(Math.cos(yaw), 0, Math.sin(yaw))
    const wish = wishScratch.set(0, 0, 0).addScaledVector(f, i.moveY).addScaledVector(r, i.moveX)
    const amount = Math.min(1, wish.length())
    if (amount > 0) wish.normalize()
    // Walking uphill is slower.
    if (grounded && amount > 0) {
      const slope = (altitude(phys.feet.x + wish.x * 0.6, phys.feet.z + wish.z * 0.6) - altitude(phys.feet.x, phys.feet.z)) / 0.6
      if (slope > 0.08) wish.multiplyScalar(1 - Math.min(0.5, (slope - 0.08) * 0.9))
    }
    wish.multiplyScalar(top * amount)
    const accel = grounded ? (amount > 0 ? 34 : 24) : 3.5
    const dv = dvScratch.set(wish.x - vel.x, 0, wish.z - vel.z)
    const most = accel * stepDt
    if (dv.length() > most) dv.setLength(most)
    vel.add(dv)
    if (dig.grip) {
      // Hands on the airplane: the feet go where it goes.
      const v = drift(d.plane, phys.feet.x, phys.feet.z)
      vel.set(v.x, 0, v.z)
      // And up to it, if it was taken hold of from further off than the arms are long.
      if (holds) {
        const [a, b] = onto(holds)
        const x = (a.pos.x + b.pos.x) / 2 - phys.feet.x, z = (a.pos.z + b.pos.z) / 2 - phys.feet.z, off = Math.hypot(x, z)
        const more = Math.min(1.2, Math.max(0, off - arm) * 4)
        vel.addScaledVector(tmp.set(x / off, 0, z / off), more)
      }
      jumpBuffer = 0
    }
    coyote = grounded ? 0.1 : coyote - stepDt
    jumpBuffer -= stepDt
    if (jumpBuffer > 0 && coyote > 0 && !crouched && b.jump) {
      vy = move.jump
      jumpBuffer = coyote = 0
      grounded = false
      sfx.step(surface(), 0.8)
    } else if (grounded) vy = -0.3 // a gentle push down; snap-to-ground follows slopes and a harder one defeats autostep
    else vy -= move.gravity * stepDt
    const before = vy
    const under = altitude(phys.feet.x, phys.feet.z)
    const result = phys.move(moveScratch.set(vel.x * stepDt, vy * stepDt, vel.z * stepDt))
    const slope = altitude(phys.feet.x, phys.feet.z) - under
    // Hitting a wing from below ends the jump.
    if (vy > 0 && result.moved.y < vy * stepDt * 0.5) vy = 0
    const wasGrounded = grounded
    grounded = result.grounded && vy <= 0
    if (grounded && !wasGrounded && before < -2) {
      const impact = -before
      dipV -= Math.min(2.2, impact * 0.32)
      view.land(impact)
      sfx.land(Math.min(1, impact / 6))
    }
    horizontal.set(result.moved.x / stepDt, 0, result.moved.z / stepDt)
    const travelled = Math.hypot(result.moved.x, result.moved.z)
    const rise = grounded && travelled > 1e-4 ? result.moved.y / travelled : 0
    grade += (rise - grade) * Math.min(1, stepDt * 3)
    // Sliding along a wall drops the speed into it.
    if (horizontal.lengthSq() < vel.lengthSq() * 0.8) vel.set(horizontal.x, 0, horizontal.z)
    phys.step(stepDt)
    // Footsteps.
    if (grounded) {
      const speed = horizontal.length()
      const steps = Math.floor(bob / Math.PI)
      bob += (stepDt * speed * Math.PI) / pace()
      // A boot comes down, a little ahead of the body.
      if (Math.floor(bob / Math.PI) > steps) {
        sfx.step(surface(), Math.min(1.2, 0.35 + speed / 5) * (crouched ? 0.4 : 1))
        d.footfall?.(tmp2.copy(phys.feet).addScaledVector(horizontal, 0.07), forward(tmp), handLoad(), speed, shod())
      }
    }
    // Eye height and the landing dip.
    const target = phys.height - body.eye - (grounded ? tread?.depth ?? 0 : 0)
    eye += (target - eye) * Math.min(1, stepDt * 11)
    dipV += (-dip * 160 - dipV * 16) * stepDt
    dip += dipV * stepDt
    const planted = grounded && wasGrounded
    walked.step(phys.feet, eye, dip, bob, planted ? result.moved.y : 0, planted ? slope : 0, stepDt)
  }
  const pace = () => stepLength(horizontal.length(), crouched, shod())
  const surface = () => shod() && tread?.on === 'snow' ? 'snowshoe' : tread?.on ?? (runway(phys.feet.x, phys.feet.z) || apron(phys.feet.x, phys.feet.z) < 0 ? 'gravel' : 'grass')

  // The camera on foot.
  // `felt`: knocks arriving from round about (src/sim/jolt.ts), held off a sighted aim.
  function viewCamera(camera: T.PerspectiveCamera, zoom: number, felt = { pitch: 0, yaw: 0, roll: 0 }) {
    const loose = 1 - aim
    const h = held()
    const aimFov = h?.gun ? fov[h.gun.kind] : fov.base
    camera.fov = (fov.base + (aimFov - fov.base) * aim) / zoom
    if (transition) worldPose(sample(transition.keys, transition.t), camera.position, camera.quaternion)
    else {
      const roll = walkingEye(camera.position)
      // Shivering: a fine, irregular tremor of the head, only when the body is really cold.
      const tremor = cue.shiver * 0.0032
      camera.rotation.set(
        pitch + kickPitch + felt.pitch * loose + tremor * Math.sin(clock * 47) * Math.sin(clock * 3.1),
        -(yaw + kickYaw + felt.yaw * loose) + tremor * 0.7 * Math.sin(clock * 39 + 1),
        roll + felt.roll * loose + tremor * Math.sin(clock * 31 + 2),
        'YXZ',
      )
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
      items: [...items.values()].filter((it) => !it.collected).map((it) => ({
        id: it.id,
        kind: it.kind,
        place: it.place,
        slot: it.slot,
        fuel: it.fuel,
        wet: it.wet,
        boards: it.boards,
        laid: it.laid,
        gun: it.gun,
        pos: it.mesh.position.toArray(),
        quat: it.mesh.quaternion.toArray(),
      })),
      door: fit.opening,
      serial,
      health: health.points,
      body: survival,
      fires: camp.snapshot(),
    }
  }
  function restore(s: Saved | null | undefined) {
    if (!s || s.v !== 1) return false
    clearItems()
    camp.restore(s.fires)
    serial = s.serial
    health = { points: s.health ?? H.full, since: H.recoverDelay }
    survival = S.readSurvival(s.body) ?? S.fresh()
    // Freight comes back only if the career still has the load; sync() settles where it is.
    refresh()
    loadOrder = 0
    inv = s.inv
    for (const si of s.items) {
      const it = si.kind === 'freight' ? makeFreight(si.id) : makeItem(si.kind, si.id, si.wet, si.boards)
      if (!it) continue
      it.fuel = si.fuel
      it.gun = unqueued(si.gun)
      if (si.laid) {
        it.laid = true
        it.mesh.position.fromArray(si.pos)
        it.mesh.quaternion.fromArray(si.quat)
        world.add(it.mesh)
      } else if (si.place === 'world') putInWorld(it, new T.Vector3().fromArray(si.pos), new T.Quaternion().fromArray(si.quat))
      else if (si.place === 'cargo' && it.kind === 'freight') stow(it, si.slot)
      else if (si.place === 'cargo') putInCargo(it, si.slot)
      else it.place = 'carried'
      if (it.kind === 'freight') loadOrder = Math.max(loadOrder, it.slot)
    }
    for (const c of I.carried(inv)) if (!items.has(c.id)) inv = I.remove(inv, c.id)
    // Saves from before the snow and mud gear find it aboard.
    for (const kind of ['shovel', 'snowshoes', 'planks'] as const)
      if (![...items.values()].some((it) => it.kind === kind)) putInCargo(makeItem(kind), freeSlot(kind))
    carrying = ''
    sync()
    fit.snap(s.door)
    yaw = s.yaw
    pitch = s.pitch
    crouched = s.crouched
    stand(new T.Vector3().fromArray(s.feet))
    return true
  }

  const api = {
    step,
    frame,
    viewRig: view.rig,
    figure: figure.root,
    finishes: { glove: mats.glove, env: mats.env },
    /** The pilot's push on the airplane for one of its physics steps, if they are leaning on it. */
    shove(dt: number) {
      if (!dig.grip || !intent) return
      const { moveX, moveY } = intent, sin = Math.sin(yaw), cos = Math.cos(yaw), n = Math.hypot(moveX, moveY)
      // With no way chosen, straight ahead.
      const [x, z] = n > 0.15 ? [(sin * moveY + cos * moveX) / n, (sin * moveX - cos * moveY) / n] : [sin, -cos]
      const footing = tread?.on === 'mud' ? 0.65 : tread?.on === 'snow' && !shod() ? 0.85 : 1
      return dig.lean(x, z, cue.pace * footing, dt)
    },
    get handsFree() { return !transition && !held() && view.empty },
    view: viewCamera,
    posePilot(seated: boolean, walking: boolean, dt: number) {
      pilot.pose(seated, walking ? transition : null, d.camera, dt)
      // On the way through the door the pilot's body is the one in the airplane.
      const climbing = transition && (transition.dir === 'out' ? transition.t < gone : transition.t > come)
      if (!walking || climbing) return figure.hide()
      const { position, quaternion } = d.camera, [left, right] = view.hands
      euler.setFromQuaternion(quaternion, 'YXZ')
      view.rig.updateMatrixWorld()
      const drawn = (o: T.Object3D): Hold | undefined => view.rig.visible && o.visible
        ? { pos: o.getWorldPosition(new T.Vector3()), quat: o.getWorldQuaternion(new T.Quaternion()), grasp: 'stick' } : undefined
      figure.pose({
        eye: position,
        yaw: -euler.y,
        pitch: euler.x,
        ground: transition ? altitude(position.x, position.z) : drawnAt.y,
        depth: grounded ? tread?.depth ?? 0 : 0,
        grounded: grounded || !!transition,
        vx: transition ? 0 : horizontal.x,
        vz: transition ? 0 : horizontal.z,
        phase: drawnAt.bob,
        step: pace(),
        shod: shod(),
        busy: [drawn(left), drawn(right)],
        brace: holds && onto(holds),
        braced,
        sun: d.sun?.(),
      }, dt)
    },
    // Start a walk standing near the aircraft and the kit, facing them.
    spawn() {
      transition = null
      health = H.fresh()
      survival = S.fresh()
      d.root.updateWorldMatrix(true, false)
      const at = d.root.localToWorld(new T.Vector3(5.6, 0, 5.0))
      // Off a floatplane the walk begins on the beach, on the way home from it.
      if (d.plane.floats) {
        const home = strips[0], far = Math.hypot(home.x - at.x, home.z - at.z)
        const wet = () => { const w = contact(at.x, at.z, d.plane.season); return w.top - w.bed > 0.05 || w.bed < 0.1 }
        for (let gone = 0; gone < far && wet(); gone++) (at.x += (home.x - at.x) / (far - gone)), (at.z += (home.z - at.z) / (far - gone))
      }
      stand(at.setY(altitude(at.x, at.z)))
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
      worldPose({ p: [...anchors.seat.eye], yaw: 0, pitch: anchors.seat.pitch, roll: 0 }, from, fromQ)
      if (camera) {
        from.copy(camera.position)
        fromQ.copy(camera.quaternion)
      }
      phys.syncPlane(true)
      // The body stands or stoops at once; the eyes come after it.
      phys.resize(body.crouching)
      d.root.updateWorldMatrix(true, false)
      phys.place(d.root.localToWorld(new T.Vector3(...anchors.wayOut[3])).setY(0))
      phys.step(walkStep) // everything about is where it now stands
      const at = outsidePose(new T.Vector3())
      phys.place(at)
      if (!crouched) phys.resize(body.standing)
      eye = phys.height - body.eye
      stand(at)
      if (!fit.opening) {
        setDoor(true)
        sfx.door(true)
      }
      vel.set(0, 0, 0)
      vy = 0
      const spot = d.root.worldToLocal(tmp.copy(phys.feet))
      const keys = outKeys(localPose(from, fromQ), spot.y, eye, spot.toArray())
      // Walking stands upright in world space. End at that eye and bank so
      // the steeper three-point attitude doesn't cause a jump on handoff.
      const last = keys[keys.length - 1]
      last.p = d.root.worldToLocal(eyePos(new T.Vector3())).toArray()
      worldPose(last, from, fromQ)
      last.roll -= euler.setFromQuaternion(fromQ, 'YXZ').z
      transition = { dir: 'out', t: 0, keys, cabin: true }
      d.cabin(true)
    },
    // What the pilot has built and lit, for the heat on the body and whoever draws the flames.
    fires: camp.views,
    fireHeatAt: (at: T.Vector3) => camp.radiantAt(at),
    heldFreight: () => held()?.kind === 'freight' ? held()?.id : undefined,
    hasToolbox: () => held()?.kind === 'toolbox',
    // The body against the cold: its state and the cues it shows, for main.ts's frost at the edge of sight.
    body: {
      get state() {
        return survival
      },
      get cues() {
        return cue
      },
      reset() {
        survival = S.fresh()
        cue = S.rested()
        health = H.fresh()
      },
    },
    feet: () => phys.feet,
    yaw: () => yaw,
    // What the pilot has built: solid to walk into.
    solids: (list: Parameters<typeof phys.solids>[0]) => phys.solids(list),
    cargoThud: (loud = 1) => sfx.thud(loud),
    get aiming() {
      return aim > 0.3
    },
    // For main.ts: A from the seat climbs out when the dot is on the door.
    doorUnderDot: () => stopped() && doorUnderDot(d.camera),
    get boarding() {
      return transition?.dir === 'in'
    },
    // The few words main.ts shows under the dot: what A does here, or why it just couldn't.
    hint(pad: boolean) {
      if (transition) return ''
      return (clock < said.until ? said.text : '') || words(pad)
    },
    tip(pad: boolean) {
      if (transition) return transition.dir === 'in' ? 'Climbing in' : 'Climbing out'
      const h = held()
      const g = h?.gun
      const ammo = g ? ' · ' + rounds(g) + '+' + g.reserve + (busy(g) ? ' ' + g.phase : '') : h?.kind === 'jerrycan' ? ' · ' + (h.fuel / gallon).toFixed(1) + ' gal' : ''
      const holding = h ? h.spec.name + ammo : 'empty hands'
      const fuelText = 'Tanks L ' + (tanks().left / gallon).toFixed(1) + ' / R ' + (tanks().right / gallon).toFixed(1) + ' gal'
      const note = clock < said.until ? said.text : ''
      // With freight in hand and nothing in reach, say how to put it down.
      const hint = !focus && h?.kind === 'freight' ? prompt('foot', pad, 'down', 'KeyQ') + ' Set down' : ''
      return [note, words(pad), hint, holding, shod() ? 'on snowshoes' : '', fuelText].filter(Boolean).join(' · ')
    },
    describe() {
      const h = held()
      return {
        position: phys.feet.toArray().map((n) => Math.round(n * 10) / 10),
        holding: h?.kind ?? null,
        gun: h?.gun ? { rounds: rounds(h.gun), reserve: h.gun.reserve, phase: h.gun.phase, drawn: view.ready } : null,
        canLitres: h?.kind === 'jerrycan' ? Math.round(h.fuel * 10) / 10 : null,
        carried: I.carried(inv).map((c) => c.kind),
        cargo: [...items.values()].filter((it) => it.place === 'cargo').map((it) => (it.kind === 'freight' ? it.spec.name : it.kind)),
        freight: [...items.values()]
          .filter((it) => it.kind === 'freight')
          .map((it) => ({ id: it.id, name: it.spec.name, place: it.place, at: loads.get(it.id)?.at ?? null, collected: it.collected })),
        fuelGal: { left: Math.round((tanks().left / gallon) * 10) / 10, right: Math.round((tanks().right / gallon) * 10) / 10 },
        door: fit.opening ? 'open' : 'closed',
        looking: focus?.kind ?? null,
        doing: dig.grip ? 'pushing' : (dig.task?.kind ?? null),
        snowshoes: shod(),
        crouched,
        grounded,
        climb: transition ? { dir: transition.dir, t: Math.round(transition.t * 100) / 100 } : null,
        camera: {
          p: d.camera.getWorldPosition(new T.Vector3()).toArray().map((n) => Math.round(n * 1000) / 1000),
          d: d.camera.getWorldDirection(new T.Vector3()).toArray().map((n) => Math.round(n * 1000) / 1000),
        },
        aim: Math.round(aim * 100) / 100,
        lock: spot.locked,
        health: Math.round(health.points),
        body: {
          wetness: Math.round(survival.wetness * 100) / 100,
          chill: Math.round(survival.chill * 100) / 100,
          coreC: Math.round(survival.coreTempC * 100) / 100,
          exertion: Math.round(survival.exertion * 100) / 100,
        },
        yawDeg: Math.round((yaw * 180) / Math.PI),
        pitchDeg: Math.round((pitch * 180) / Math.PI),
      }
    },
    // Both wing tanks as one fuel port (litres), for the career's load sheet and fuel stands.
    tanks: {
      get capacityL() {
        return 2 * tankCap()
      },
      level: () => tanks().left + tanks().right,
      add(liters: number) {
        const t = tanks()
        const r = fillTanks(t, liters, tankCap())
        t.left = r.tanks.left
        t.right = r.tanks.right
        return r.into
      },
    },
    // The pilot's kit in the baggage bay, with a can's fuel, for the airplane's weight and balance.
    // Freight aboard is on the career's load sheet, and is counted there.
    stowed: () => kitAboard(items.values(), avgasKgPerL),
    plane: () => d.root.position.toArray(),
    // A blow from an animal: the view is knocked down and aside. Returns what's left (0: down).
    hurt(damage: number) {
      if (damage <= 0 || health.points <= 0) return health.points
      health = H.wound(health, damage)
      knockPitch -= 0.22 + 0.1 * Math.random()
      knockYaw += (Math.random() - 0.5) * 0.5
      dipV -= 2.2
      sfx.thud(1)
      d.pad.knock(0.9, performance.now())
      return health.points
    },
    onHit(fn: (h: Hit) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onShot(fn: (x: number, z: number) => void) {
      shotListeners.add(fn)
      return () => shotListeners.delete(fn)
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
      puffs.dispose()
      controls.dispose()
      sfx.dispose()
      audio.dispose()
      fx.dispose()
      pilot.dispose()
      figure.dispose()
      ties.dispose()
      camp.dispose()
      view.dispose()
      clearItems()
      fit.dispose()
      d.scene.remove(world)
      world.traverse((o) => (o as T.Mesh).geometry?.dispose())
      for (const t of mats.textures) t.dispose()
      for (const m of Object.values(mats)) if (m instanceof T.Material) m.dispose()
      phys.dispose()
      listeners.clear()
      shotListeners.clear()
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
