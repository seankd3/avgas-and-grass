// Building in the field, first person: walk somewhere, see the ghost of what you are about to put
// up standing on the real ground in front of you, turn it, put it down. Snap a lamp, a panel, a
// battery, a heater or a tube onto what is already there. Probe anything with the multimeter. Stake
// a strip where the ground is fit for one. Every build is a real engineering assembly running live
// in the weather where it stands (wind, and the snow falling and lying there), and its heat is real
// heat to a cold, wet pilot. A damaged part takes a new one from a Workshop drawing or a crate, or a
// temporary brace of raw stock that holds until the weather asks more of it.
//
//   V  build mode on foot          Q / E   turn the ghost        [ / ]  previous / next thing
//   click or Enter  put it down     Backspace  take down the build under the dot
//   X  (in build mode) stake a strip along the way you face
//   K  (in build mode) save the build under the dot to the Vehicle Workshop as a named drawing
//   M  the multimeter               E (otherwise)  work a switch or stoke a stove under the dot
//
// Xbox, on foot: D-pad → tap builds, held the multimeter (a tap or B puts it away). Building: A or RT
// put it down, LB / RB turn, LT / Y previous / next, X stake a strip, D-pad ↓ take down, B or D-pad → done.
//
// The things to build are the starter blueprints, the Workshop's named drawings (src/build/workshop.ts),
// then the parts to snap on. The Workshop's are read again each time build mode opens and whenever
// the Workshop saves in another tab.
//
// main.ts creates one per module instance and disposes it on a live swap. The field itself is kept
// in the career (src/career/save.ts), so it survives reloads, swaps and restarts of the walk.

import * as T from 'three'
import { createPlant, label, range, type Action } from './plant'
import { fuelled, manual, tankL, type Station } from './power'
import { shopEffects, type ShopAudio } from './shopEffects'
import { equipment, fixture, machineType, requirements, toolId, type Job } from './equipment'
import { availableTools, consume, issue, nearby, packed, packDrawing, packTool, shopAt, shortage, unpack, type Order, type Outfit } from './outfit'
import { button, type Xbox } from '../gamepad'
import { bindings, prompt } from '../ui/bindings'
import { addNode, rotate, compileAssembly, type CompiledAssembly, emptyAssembly, identityPose, partNode, type Quat, type Vec3 } from '../engineering'
import { stripDistance, strips as liveStrips } from '../land'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import type { Obstacle } from '../world'
import { attach, PART_KITS, type PartHit, type PartKit, raycastField, snapOn, standalone } from './attach'
import { createMachines, type Reading, snowLoadPa, type Weather } from './machines'
import { createMeter, lcd } from './meter'
import { createFieldRenderer, solidsOf, type Solid } from './render'
import {
  addStrip, assemblyOf, type Blueprint, BLUEPRINTS, bounds, compiledOf, type CustomStrip, dismantle, emptyField, type FieldState,
  type PlacedBuild, place, radiusOf, remember, toLocal, toWorld, yawQuat,
} from './state'
import { type Extent, extentOf, footprintsOverlap, raycastShopModel, shopMachineId } from './shop'
import { gradeSite, STAKE, stripName, syncStrips } from './strips'
import { fitPart, partOrder, replacePart } from './repair'
import { addWorkshopDrawing, type WorkshopBlueprint, workshopBlueprints } from './workshop'

export type FieldDeps = {
  scene: T.Scene
  camera: T.PerspectiveCamera
  canvas: HTMLCanvasElement
  altitude: (x: number, z: number) => number
  season: () => Season
  /** The weather around the pilot now: sea-level temperature, wind, precipitation and cloud cover, and the sun's direction. */
  conditions: () => { temp: number; wx: number; wz: number; rain: number; snow: number; cover: number; sun: T.Vector3 }
  /**
   * The weather where a build stands: the air temperature there, the wind a few metres up, the cloud
   * cover overhead, and the snow falling (0–1, none when left out).
   */
  weatherAt: (at: { x: number; y: number; z: number }) => { temp: number; wx: number; wz: number; cover: number; snow?: number }
  /** The career's record of the field, and a way to change it. */
  load: () => { builds: readonly PlacedBuild[]; strips: readonly CustomStrip[] }
  save: (builds: PlacedBuild[], strips: CustomStrip[], persist: boolean) => void
  walking: () => boolean
  feet: () => T.Vector3
  yaw: () => number
  /** Solids for the walking body, and boxes for the airplane to hit. */
  solids: (list: Solid[]) => void
  built?: (list: Obstacle[]) => void
  /** Pencil the staked strips onto the chart. */
  stakes?: (list: readonly CustomStrip[]) => void
  timber?: (x: number, z: number, r: number) => number
  keepClear?: () => readonly { x: number; z: number; radius: number; name: string }[]
  /** The Vehicle Workshop's drawing file (src/build/workshop.ts) as text, null when there is none. */
  shopAudio?: ShopAudio
  outfit?: Outfit
  workshop?: { read: () => string | null; write: (text: string) => void }
}

// `key` names what an item looks like, so a Workshop drawing saved again is drawn and sited afresh.
type Item =
  | { kind: 'blueprint'; id: string; key: string; name: string; bp: Blueprint }
  | { kind: 'part'; id: string; key: string; name: string; kit: PartKit }
const catalog = (workshop: readonly WorkshopBlueprint[], freight: Blueprint[] = []): readonly Item[] => [
  ...BLUEPRINTS.map((bp): Item => ({ kind: 'blueprint', id: bp.id, key: bp.id, name: bp.name, bp })),
  ...workshop.map((bp): Item => ({ kind: 'blueprint', id: bp.id, key: bp.id + '#' + bp.version, name: 'Workshop · ' + bp.name, bp })),
  ...freight.map((bp): Item => ({ kind: 'blueprint', id: bp.id, key: bp.id, name: bp.name, bp })),
  ...PART_KITS.map((kit): Item => ({ kind: 'part', id: kit.id, key: kit.id, name: kit.name, kit })),
]
// A placed build's id and record stay inside what a saved field accepts (state.ts readBuild).
const BUILD_FROM = 48, BUILD_NAME = 80
const REACH = 2.6 // how far a hand reaches to a switch or stove, m
const PROBE = 3.2 // how far the probe leads reach, m
const AIM = 4.5 // how far a part can be snapped on, m
const TURN = Math.PI / 12 // Q / E turn 15°
const HOLD = 0.35 // D-pad → held this long takes out the multimeter, s
/** A part that takes a new one: damaged, or carried by a temporary brace. */
const worn = (r: Reading | undefined) => !!(r?.damaged || r?.braced)

export function createField(d: FieldDeps) {
  const plant = d.outfit && createPlant(d.outfit)
  const effects = plant && shopEffects(d.scene, plant, d.altitude, d.shopAudio)
  const machines = createMachines(plant)
  const view = createFieldRenderer(d.scene)
  const meter = createMeter()
  d.scene.add(meter.rig)
  let field: FieldState = emptyField()
  let written: { builds: readonly PlacedBuild[]; strips: readonly CustomStrip[] } | undefined
  let building = false, metering = false
  let workshop: WorkshopBlueprint[] = [], items = catalog(workshop), selected = 0, turn = 0
  // The controller: how long D-pad → has been down (and whether that hold already worked the meter),
  // and whether this frame's B or D-pad → was the field's, so on foot does not crouch on it too.
  let rightHeld = 0, rightHold = false, rightIgnore = false, inputTaken = false
  let said = { text: '', until: 0 }
  let clock = 0, rememberAt = 15
  const say = (text: string) => (said = { text, until: clock + 3.5 })

  // ── weather where a build stands, sampled there about once a second ──
  const sampled = new WeakMap<PlacedBuild['pose'], { at: number; w: Weather }>()
  function weather(b: Pick<PlacedBuild, 'pose'>): Weather {
    const had = sampled.get(b.pose)
    if (had && clock - had.at < 1) return had.w
    const l = d.weatherAt(b.pose)
    const w: Weather = {
      ambientTempC: l.temp,
      windSpeedMs: Math.hypot(l.wx, l.wz),
      sunIrradiance: 1000 * Math.max(0, d.conditions().sun.y) * (1 - 0.75 * Math.min(1, l.cover)),
      snowLoadPa: snowLoadPa({ snow: l.snow, tempC: l.temp, y: b.pose.y }, d.season()),
    }
    sampled.set(b.pose, { at: clock, w })
    return w
  }

  // ── keeping everything in line with the field ──
  let solidKey = ''
  // A number per saved document, so a rebuilt assembly (a part snapped on) is noticed.
  const revisions = new WeakMap<PlacedBuild['document'], number>()
  let revisionCount = 0
  const revision = (b: PlacedBuild) => {
    let r = revisions.get(b.document)
    if (r === undefined) revisions.set(b.document, (r = ++revisionCount))
    return r
  }
  function refresh() {
    machines.sync(field, weather)
    plant?.sync(field.builds, b => machines.runtime(b.id), weather)
    effects?.sync()
    view.sync(field)
    const key = field.builds.map((b) => b.id + '#' + revision(b)).join(',')
    if (key !== solidKey) {
      solidKey = key
      d.solids(field.builds.flatMap((b) => solidsOf(compiledOf(b), b)))
      d.built?.(field.builds.map(obstacle))
    }
    syncStrips(field.strips)
    view.strips(field.strips, d.altitude)
    d.stakes?.(field.strips)
  }
  // The airplane meets a build as one box around it.
  function obstacle(b: PlacedBuild): Obstacle {
    const { min, max } = extent(b)
    const corners = [toWorld(b.pose, [min[0], 0, min[2]]), toWorld(b.pose, [max[0], 0, min[2]]), toWorld(b.pose, [min[0], 0, max[2]]), toWorld(b.pose, [max[0], 0, max[2]])]
    const xs = corners.map((c) => c[0]), zs = corners.map((c) => c[2])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs)
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, y: b.pose.y + min[1], w: x1 - x0, d: z1 - z0, h: max[1] - min[1] }
  }
  function commit(next: FieldState, persist = true) {
    field = next
    const builds = [...next.builds], strips = [...next.strips]
    written = { builds, strips }
    d.save(builds, strips, persist)
    refresh()
  }
  /**
   * Adopt the career's field when it changed under us (a load, a restore, a new career). Every
   * machine starts again from the record: what a restored build remembers is what it has.
   */
  function adopt() {
    const src = d.load()
    if (written && src.builds === written.builds && src.strips === written.strips) return
    field = { builds: [...src.builds], strips: [...src.strips] }
    written = { builds: src.builds, strips: src.strips }
    machines.clear()
    snapCache = undefined
    refresh()
  }
  /** Fold what the machines remember (wood, switches) back into the saved builds. */
  function rememberAll(persist: boolean) {
    adopt()
    let next = field
    for (const b of field.builds) {
      const r = machines.remembered(b.id)
      if (r) next = remember(next, b.id, r)
    }
    commit(next, persist)
  }

  // ── aiming ──
  const eye = new T.Vector3(), dir = new T.Vector3()
  function aim(range: number): PartHit | undefined {
    d.camera.getWorldPosition(eye)
    d.camera.getWorldDirection(dir)
    return raycastField(field, [eye.x, eye.y, eye.z], [dir.x, dir.y, dir.z], range)
  }
  // The fixed machines are already part of the hangar mesh. Pick their
  // castings without creating a duplicate field assembly or collision body.
  function fixedAim(distance: number) {
    d.camera.getWorldPosition(eye)
    d.camera.getWorldDirection(dir)
    return fixedHit(eye, dir, distance)?.station
  }
  function fixedHit(from: T.Vector3, look: T.Vector3, distance: number) {
    if (!d.outfit?.hangarPose || !plant || range(from, d.outfit.home) > 20) return
    let target: Station | undefined
    for (const s of plant.devices.values()) {
      if (!s.fixed || range(s.pose, from) > distance + 2) continue
      const hit = raycastShopModel(
        s.tool,
        toLocal(s.pose, [from.x, from.y, from.z]),
        rotate(yawQuat(-s.pose.yaw), [look.x, look.y, look.z]),
        distance,
      )
      if (hit) {
        distance = hit.t
        target = s
      }
    }
    return target && { station: target, distance }
  }
  function inspectAt(hit: PartHit | undefined, distance: number) {
    if (hit) return machines.read(hit.build.id, hit.path)
    const unit = fixedAim(distance)
    if (unit) return machines.read(unit.id, shopMachineId(unit.tool))
  }
  /** Where the view meets the ground within reach. */
  function groundAt(range: number) {
    d.camera.getWorldPosition(eye)
    d.camera.getWorldDirection(dir)
    for (let t = 0.3; t <= range; t += 0.1) {
      const x = eye.x + dir.x * t, y = eye.y + dir.y * t, z = eye.z + dir.z * t
      const g = d.altitude(x, z)
      if (y <= g) return new T.Vector3(x, g, z)
    }
    return undefined
  }

  // ── where a blueprint would stand ──
  const jobs = new WeakMap<CompiledAssembly, Job>()
  function job(c: CompiledAssembly) {
    let cost = jobs.get(c)
    if (!cost) jobs.set(c, (cost = requirements(c)))
    return cost
  }
  const blueprints = new Map<string, CompiledAssembly>()
  const compiledBlueprint = (item: Extract<Item, { kind: 'blueprint' }>) => {
    let c = blueprints.get(item.key)
    if (!c) blueprints.set(item.key, (c = compileAssembly(item.bp.make())))
    return c
  }
  const alone = new Map<string, CompiledAssembly>()
  const standaloneShape = (kit: PartKit) => {
    let c = alone.get(kit.id)
    if (!c) alone.set(kit.id, (c = compileAssembly(standalone(kit))))
    return c
  }
  const partShapes = new Map<string, CompiledAssembly>()
  const partShape = (kit: PartKit) => {
    let c = partShapes.get(kit.id)
    if (!c) partShapes.set(kit.id, (c = compileAssembly(addNode(emptyAssembly(kit.name), partNode(kit.id, kit.make(12), identityPose())))))
    return c
  }

  const extent = (b: PlacedBuild) => extentOf(b.blueprint, compiledOf(b))
  const blueprintExtent = (item: Extract<Item, { kind: 'blueprint' }>) => extentOf(item.bp.id, compiledBlueprint(item))

  /** Whether a footprint can stand here, or the physical reason it cannot. */
  function site(box: Extent, pose: { x: number; z: number; yaw: number }, self?: string): { ok: boolean; y: number; reason?: string } {
    const { min, max } = box
    const pts = [[0, 0], [min[0], min[2]], [max[0], min[2]], [min[0], max[2]], [max[0], max[2]]].map(([x, z]) => toWorld({ ...pose, y: 0 }, [x, 0, z]))
    const season = d.season()
    let lo = Infinity, hi = -Infinity
    for (const p of pts) {
      const y = d.altitude(p[0], p[2])
      const w = contact(p[0], p[2], season, y)
      if (y < 0.15 || (!w.ice && w.top - w.bed > 0.05)) return { ok: false, y, reason: 'standing water there' }
      lo = Math.min(lo, y)
      hi = Math.max(hi, y)
    }
    if (hi - lo > 0.8) return { ok: false, y: lo, reason: `the ground falls ${(hi - lo).toFixed(1)} m across it` }
    const r = radiusOf(box)
    for (const b of field.builds) {
      if (b.id === self) continue
      if (footprintsOverlap(box, pose, extent(b), b.pose))
        return { ok: false, y: lo, reason: `it runs into the ${b.name.toLowerCase()}` }
    }
    for (const s of liveStrips) if (stripDistance(s, pose.x, pose.z) < r) return { ok: false, y: lo, reason: `it would stand on the runway at ${s.name}` }
    return { ok: true, y: lo }
  }

  // Each frame in build mode: the ghost, and what putting it down would do.
  type Plan =
    | {
        kind: 'blueprint'
        item: Extract<Item, { kind: 'blueprint' }>
        pose: { x: number; y: number; z: number; yaw: number }
        ok: boolean
        reason?: string
      }
    | { kind: 'snap'; kit: PartKit; hit: PartHit; ok: boolean; reason?: string; world?: { readonly position: Vec3; readonly quaternion: Quat } }
    | { kind: 'free'; kit: PartKit; pose: { x: number; y: number; z: number; yaw: number }; ok: boolean; reason?: string }
  let plan: Plan | null = null
  let snapCache: { key: string; doc: PlacedBuild['document']; result: ReturnType<typeof snapOn> } | undefined
  const sinkFor = (bb: Extent) => Math.min(0.02, Math.max(0, bb.max[1] - bb.min[1] - 0.15) * 0.2)
  // Recheck eligibility at the instant of placement, even if the preview was green.
  function quote(bp: Blueprint, c: CompiledAssembly) {
    const out = d.outfit
    if (!out) return
    const feet = d.feet()
    if (bp.id.startsWith('workshop:')) return shortage(job(c), shopAt(out, feet, field.builds))
    if (machineType(bp.id) || bp.id.startsWith('packed:')) {
      if (!nearby(out, feet).some((c) => bp.id === c.spec.job || bp.id === 'packed:' + c.spec.id)) return 'Set the crate down nearby'
    }
  }
  function planFor(item: Item): Plan | null {
    const facing = d.yaw()
    const fwd = new T.Vector3(Math.sin(facing), 0, -Math.cos(facing))
    const feet = d.feet()
    const yaw = -facing + turn
    if (item.kind === 'blueprint') {
      const c = compiledBlueprint(item)
      const box = blueprintExtent(item)
      const at = feet.clone().addScaledVector(fwd, radiusOf(box) + 1.2)
      const s = site(box, { x: at.x, z: at.z, yaw })
      const reason = s.reason ?? quote(item.bp, c)
      return { kind: 'blueprint', item, pose: { x: at.x, y: s.y - sinkFor(box), z: at.z, yaw }, ok: !reason, reason }
    }
    const hit = aim(AIM)
    if (hit) {
      if (machineType(hit.build.blueprint))
        return { kind: 'snap', kit: item.kit, hit, ok: false, reason: "shop machines don't take add-on parts", world: undefined }
      // Re-snap only when the dot moves a few centimetres, or the build changed.
      const key = `${hit.build.id}|${hit.path}|${hit.point.map((v) => Math.round(v * 20)).join(',')}|${item.kit.id}|${solidKey}`
      if (snapCache?.key !== key || snapCache.doc !== hit.build.document)
        snapCache = { key, doc: hit.build.document, result: snapOn(hit, item.kit) }
      const r = snapCache.result
      return { kind: 'snap', kit: item.kit, hit, ok: r.ok, reason: r.reason, world: r.world }
    }
    const g = groundAt(6)
    if (!g) return null
    const s = site(bounds(standaloneShape(item.kit)), { x: g.x, z: g.z, yaw })
    return { kind: 'free', kit: item.kit, pose: { x: g.x, y: s.y, z: g.z, yaw }, ok: s.ok, reason: s.reason }
  }
  const yAxis = new T.Vector3(0, 1, 0)
  function showGhost() {
    if (!plan) return view.ghost(null)
    if (plan.kind === 'blueprint' || plan.kind === 'free') {
      const c = plan.kind === 'blueprint' ? compiledBlueprint(plan.item) : standaloneShape(plan.kit)
      return view.ghost({
        key: plan.kind === 'blueprint' ? 'bp:' + plan.item.key : 'free:' + plan.kit.id, compiled: c, ok: plan.ok,
        blueprint: plan.kind === 'blueprint' ? plan.item.bp.id : undefined,
        position: new T.Vector3(plan.pose.x, plan.pose.y, plan.pose.z), quaternion: new T.Quaternion().setFromAxisAngle(yAxis, plan.pose.yaw),
      })
    }
    if (!plan.world) return view.ghost(null)
    view.ghost({
      key: 'part:' + plan.kit.id, compiled: partShape(plan.kit), ok: plan.ok,
      position: new T.Vector3(...plan.world.position),
      quaternion: new T.Quaternion(...plan.world.quaternion),
    })
  }

  // ── actions ──
  function put(explicit?: Plan | null): { ok: boolean; reason?: string; id?: string } {
    adopt()
    const p = explicit !== undefined ? (plan = explicit) : building && d.walking() ? (plan = planFor(items[selected])) : plan
    if (!p) return { ok: false, reason: 'nowhere to put it' }
    if (!p.ok) {
      say("Can't put it there: " + (p.reason ?? 'it does not fit'))
      return { ok: false, reason: p.reason }
    }
    if (p.kind === 'blueprint') {
      const { bp } = p.item
      const crate = d.outfit && (machineType(bp.id) || bp.id.startsWith('packed:'))
        ? nearby(d.outfit, d.feet()).find((c) => c.spec.job === bp.id || 'packed:' + c.spec.id === bp.id)
        : undefined
      const r = place(field, bp.id.slice(0, BUILD_FROM), bp.name.slice(0, BUILD_NAME), bp.make(), p.pose, crate?.drive, crate?.condition)
      if (d.outfit) {
        let reason: string | undefined
        if (bp.id.startsWith('workshop:')) reason = consume(d.outfit, d.feet(), field.builds, job(compiledBlueprint(p.item)))
        else if (machineType(bp.id) || bp.id.startsWith('packed:')) reason = unpack(d.outfit, d.feet(), bp.id)
        if (reason) {
          say(reason)
          return { ok: false, reason }
        }
      }
      commit(r.field)
      if (d.outfit && (machineType(bp.id) || bp.id.startsWith('packed:'))) {
        restock()
        // The on-foot handler still sees this press before field.frame clears it.
        inputTaken = true
        setBuilding(false)
      }
      say('Put up the ' + bp.name.toLowerCase())
      return { ok: true, id: r.build.id }
    }
    if (p.kind === 'free') {
      const r = place(field, 'part:' + p.kit.id, p.kit.name, standalone(p.kit), p.pose)
      commit(r.field)
      say('Set down the ' + p.kit.name.toLowerCase())
      return { ok: true, id: r.build.id }
    }
    // Keep the wood and switches it has now: the rebuilt machine carries the rest over.
    rememberAll(false)
    const now = field.builds.find((b) => b.id === p.hit.build.id)
    const r = now ? attach(field, { ...p.hit, build: now }, p.kit) : undefined
    if (!r?.attachment.ok) {
      say("It won't fit: " + (r?.attachment.reason ?? 'it is gone'))
      return { ok: false, reason: r?.attachment.reason }
    }
    commit(r.field)
    snapCache = undefined
    say(`Fitted the ${p.kit.name.toLowerCase()} to the ${p.hit.build.name.toLowerCase()}`)
    return { ok: true, id: p.hit.build.id }
  }
  function takeDown(id?: string): { ok: boolean; reason?: string } {
    adopt()
    const b = id ? field.builds.find((x) => x.id === id) : aim(AIM)?.build
    if (!b) return { ok: false, reason: 'nothing built there' }
    const tool = machineType(b.blueprint)
    const out = b.drive && d.outfit
    if (out) {
      if (Math.hypot(b.pose.x - d.feet().x, b.pose.z - d.feet().z) > AIM) return { ok: false, reason: 'Move closer to the equipment' }
      if (b.drive?.batch) return { ok: false, reason: 'Finish the workpiece before packing the bench' }
      if (tool) packTool(out.model(), tool, b.pose, b.drive)
      else packDrawing(out.model(), b, machines.remembered(b.id))
    }
    commit(dismantle(field, b.id))
    if (b.drive) restock()
    say((out ? 'Packed the ' : 'Took down the ') + b.name.toLowerCase())
    return { ok: true }
  }
  function stake(at?: { x: number; z: number; heading: number }): { ok: boolean; reason?: string; strip?: CustomStrip } {
    adopt()
    const heading = at?.heading ?? d.yaw()
    const feet = d.feet()
    const half = STAKE.lengthM / 2 + 4
    const x = at?.x ?? feet.x + Math.sin(heading) * half, z = at?.z ?? feet.z - Math.cos(heading) * half
    const built = field.builds.map((b) => ({ ...obstacle(b), name: b.name.toLowerCase() }))
    const g = gradeSite(x, z, heading, { altitude: d.altitude, season: d.season(), timber: d.timber, keepClear: d.keepClear?.(), built })
    if (!g.ok) {
      say("Can't stake a strip here: " + g.reason)
      return { ok: false, reason: g.reason }
    }
    const names = new Set([...liveStrips.map((s) => s.name), ...field.strips.map((s) => s.name)])
    let n = field.strips.length + 1
    while (names.has(stripName(n))) n++
    const r = addStrip(field, { ...g.strip, name: stripName(n) })
    commit(r.field)
    const deg = Math.round((((heading * 180) / Math.PI) % 360 + 360) % 360)
    say(`Staked ${r.strip.name}: ${STAKE.lengthM} m of ${r.strip.surface} on ${String(deg).padStart(3, '0')}°`)
    return { ok: true, strip: r.strip }
  }
  /** Work what is under the dot: stoke a stove, throw a switch. Undefined when nothing built is there. */
  function partControl(hit: PartHit) {
    return machines.switches(hit.build.id).includes(hit.path) || machines.stoves(hit.build.id).includes(hit.path)
  }
  function use(): string | undefined {
    adopt()
    const hit = aim(REACH)
    const id = hit?.build.id ?? fixedAim(REACH)?.id
    if (!id) return
    if (plant?.devices.has(id) && !(hit && partControl(hit))) {
      const note = plant.command(d.feet(), id, 'operate')
      rememberAll(true)
      return note
    }
    if (!hit) return
    const stoves = machines.stoves(id), switches = machines.switches(id)
    let words: string | undefined
    if (stoves.includes(hit.path) || (!switches.length && stoves.length)) {
      const s = stoves.includes(hit.path) ? hit.path : stoves[0]
      const kg = machines.stoke(id, s, 4)
      words = kg > 0.05 ? `Stoked the stove with ${Math.round(kg * 10) / 10} kg of spruce` : 'The firebox is full'
    } else if (switches.length) {
      const changed = machines.toggle(id, switches.includes(hit.path) ? hit.path : undefined)
      words = changed.length ? `Switched ${changed[0].on ? 'on' : 'off'}` : undefined
    }
    if (words) rememberAll(true)
    return words
  }
  function useLabel(pad: boolean): string {
    const hit = aim(REACH)
    const x = prompt('foot', pad, 'a', 'KeyE')
    const unit = hit ? plant?.devices.get(hit.build.id) : fixedAim(REACH)
    if (unit && plant && !(hit && partControl(hit))) {
      const action = unit.drive.trip
        ? 'Reset'
        : manual(unit.tool)
          ? 'Pump'
          : unit.tool === 'bench'
            ? 'Feed'
            : unit.tool === 'generator'
              ? unit.drive.on
                ? 'Stop'
                : 'Start'
              : 'Switch'
      return x + ' ' + action + ' · ' + plant.status(unit) + ' · ' + (pad ? 'Menu' : bindings.name('keys', 'foot', 'KeyO')) + ' Workshop'
    }
    if (!hit) return ''
    const stoves = machines.stoves(hit.build.id), switches = machines.switches(hit.build.id)
    if (stoves.includes(hit.path) || (!switches.length && stoves.length)) return x + ' Stoke the stove'
    if (switches.length) {
      const rt = machines.runtime(hit.build.id)!
      const path = switches.includes(hit.path) ? hit.path : switches[0]
      return x + (rt.state.closed[rt.model.elementOf.get(path)!] ? ' Switch off' : ' Switch on')
    }
    return ''
  }

  // ── the Vehicle Workshop's drawings ──
  /** Read the Workshop's drawings again, keeping the same thing selected when it is still there. */
  function restock() {
    let raw: string | null = null
    try {
      raw = d.workshop?.read() ?? null
    } catch {
      // No storage here (a private window, or headless): only the starter blueprints.
    }
    const was = items[selected]?.id
    workshop = workshopBlueprints(raw)
    const freight: Blueprint[] = []
    if (d.outfit) {
      for (const t of availableTools(d.outfit, d.feet())) freight.push({ id: toolId(t), name: equipment[t].name, make: () => fixture(t) })
      for (const c of nearby(d.outfit, d.feet())) {
        const bp = packed(c)
        if (bp) freight.push(bp)
      }
    }
    items = catalog(workshop, freight)
    const keep = new Set(items.map((i) => i.key))
    for (const key of blueprints.keys()) if (!keep.has(key)) blueprints.delete(key)
    const i = items.findIndex((it) => it.id === was)
    selected = i >= 0 ? i : Math.min(selected, items.length - 1)
    snapCache = undefined
  }
  restock()
  /** Save a build as it stands now (parts snapped on and all) into the Workshop as a named drawing. */
  function toWorkshop(id?: string, name?: string): { ok: boolean; reason?: string; name?: string } {
    adopt()
    const b = id ? field.builds.find((x) => x.id === id) : aim(AIM)?.build
    if (!b) return { ok: false, reason: 'nothing built there' }
    if (machineType(b.blueprint)) {
      const reason = 'store-bought shop machines cannot be edited in the Workshop'
      say("Can't save it to the Workshop: " + reason)
      return { ok: false, reason }
    }
    if (!d.workshop) return { ok: false, reason: 'no Workshop here' }
    let r: ReturnType<typeof addWorkshopDrawing>
    try {
      r = addWorkshopDrawing(d.workshop.read(), name ?? b.name, assemblyOf(b))
      if (r.ok) d.workshop.write(r.text)
    } catch {
      r = { ok: false, reason: 'the Workshop file could not be saved' }
    }
    if (!r.ok) {
      say("Can't save it to the Workshop: " + r.reason)
      return r
    }
    restock()
    say(`Saved the ${b.name.toLowerCase()} to the Workshop as “${r.name}”`)
    return { ok: true, name: r.name }
  }

  // ── input ──
  function setBuilding(on: boolean) {
    building = on
    turn = 0
    if (on) restock()
    else (plan = null), view.ghost(null)
    say(on ? 'Building: ' + items[selected].name : '')
  }
  function choose(step: number) {
    selected = (selected + step + items.length) % items.length
    snapCache = undefined
    say(items[selected].name)
  }
  function key(code: string): boolean {
    if (!d.walking()) return false
    if (code === 'KeyV') {
      setBuilding(!building)
      return true
    }
    if (code === 'KeyM') {
      metering = !metering
      return true
    }
    if (!building) return false
    switch (code) {
      case 'KeyQ':
        turn -= TURN
        return true
      case 'KeyE':
        turn += TURN
        return true
      case 'BracketLeft':
      case 'BracketRight':
        choose(code === 'BracketRight' ? 1 : -1)
        return true
      case 'Enter':
        put()
        return true
      case 'Backspace':
        takeDown()
        return true
      case 'KeyX':
        stake()
        return true
      case 'KeyK':
        toWorkshop()
        return true
    }
    return false
  }
  /**
   * The controller on foot, once a frame before src/player reads it. D-pad → is free on foot: a tap
   * builds (or puts the meter away), a hold takes out the multimeter. In build mode the face buttons,
   * bumpers and triggers are the build tool's; B or D-pad → puts it away.
   */
  function pad(x: Xbox, dt: number) {
    if (!d.walking()) {
      if (x.down(button.right)) rightIgnore = true
      rightHeld = 0
      rightHold = false
      return
    }
    let tap = false
    if (x.down(button.right)) {
      if (rightIgnore) return
      rightHeld += dt
      if (!rightHold && rightHeld >= HOLD) (rightHold = true), (metering = !metering), (inputTaken = true)
    } else {
      if (rightIgnore) {
        rightIgnore = false
      } else {
        tap = rightHeld > 0 && !rightHold
      }
      rightHeld = 0
      rightHold = false
    }
    if (tap) {
      inputTaken = true
      if (building) setBuilding(false)
      else if (metering) metering = false
      else setBuilding(true)
      return
    }
    if (x.pressed(button.b) && (building || metering)) {
      inputTaken = true
      if (building) setBuilding(false)
      else metering = false
      return
    }
    if (!building) return
    if (x.pressed(button.lb)) turn -= TURN
    if (x.pressed(button.rb)) turn += TURN
    if (x.pressed(button.lt)) choose(-1)
    if (x.pressed(button.y)) choose(1)
    if (x.pressed(button.a) || x.pressed(button.rt)) put()
    if (x.pressed(button.x)) stake()
    if (x.pressed(button.down)) takeDown()
  }
  const click = (e: PointerEvent) => {
    if (building && d.walking() && e.button === 0 && document.pointerLockElement === d.canvas) put()
  }
  d.canvas.addEventListener('pointerdown', click)

  let reading: Reading | null = null
  let readAt = 0
  return {
    get building() {
      return building
    },
    get metering() {
      return metering
    },
    /** Hands on the build tool, or the input just consumed was the field's: on foot ignores its own. */
    busy: () => (building && d.walking()) || inputTaken,
    key,
    pad,
    /** The Workshop saved in another tab. */
    restock,
    use,
    usable: () => !building && !!(aim(REACH) ?? fixedAim(REACH)),
    notice: say,
    orders() {
      const out = d.outfit
      if (!out || !plant) throw Error('Field supplies unavailable')
      adopt()
      restock()
      const at = d.feet().clone()
      const site = shopAt(out, at, field.builds)
      const hit = aim(REACH)
      const inspect = inspectAt(hit, REACH)
      const spare = hit && machines.service(hit.build.id, hit.path)
      const splint = hit && machines.brace(hit.build.id, hit.path)
      const quotedBrace = splint?.quote
      let bracedDone = false
      // A temporary brace takes raw stock by hand: no drawing, no bench.
      const brace = splint ? { kg: splint.kg, safetyFactor: splint.safetyFactor, why: shortage({ kg: splint.kg, watts: 0, needed: [] }, site) } : undefined
      const ready = items.filter((it) => machineType(it.id) || it.id.startsWith('packed:'))
      // A damaged part takes a new one: made here from a Workshop drawing, ordered made, or out of a crate.
      const swaps: { id: string; name: string; kind: 'drawing' | 'crate'; job?: Job; why?: string; order?: Blueprint }[] = []
      const quotedDoc = hit?.build.document
      const quotedVersion = new Map<string, string>()
      if (hit && worn(inspect)) {
        for (const bp of workshop) {
          const fit = fitPart(hit.build, hit.path, bp.make())
          if (!fit.ok) continue
          const work = requirements(compileAssembly(fit.alone))
          quotedVersion.set(bp.id, bp.version)
          swaps.push({ id: bp.id, name: bp.name, kind: 'drawing', job: work, why: shortage(work, site), order: partOrder(fit) })
        }
        for (const c of nearby(out, at)) {
          const bp = packed(c)
          if (bp && fitPart(hit.build, hit.path, bp.make()).ok) swaps.push({ id: bp.id, name: c.spec.label, kind: 'crate' })
        }
      }
      return {
        site,
        at,
        ready,
        workshop,
        all: field.builds,
        plant,
        operate(id: string, action: Action) {
          adopt()
          const result = plant.command(d.feet(), id, action)
          rememberAll(true)
          return result
        },
        machine(id: string, order: Blueprint) {
          adopt()
          const result = plant.start(d.feet(), id, order)
          rememberAll(true)
          return result
        },
        inspect,
        spare,
        swaps,
        brace,
        /** Fit a new part in place of the one inspected, from a Workshop drawing (made here) or a crate. */
        swap(id: string): string {
          if (!hit) return 'Inspect the part again'
          adopt()
          const b = field.builds.find((x) => x.id === hit.build.id)
          if (!b || b.document !== quotedDoc || !worn(machines.read(b.id, hit.path))) return 'Inspect the part again'
          const crate = nearby(out, at).find((c) => 'packed:' + c.spec.id === id)
          const bp = crate ? packed(crate) : workshop.find((w) => w.id === id)
          if (!bp) return 'Crate or drawing unavailable'
          if (!crate && (!quotedVersion.has(id) || workshop.find((w) => w.id === id)?.version !== quotedVersion.get(id)))
            return 'The drawing changed — reopen the desk to check the fit'
          const fit = fitPart(b, hit.path, bp.make())
          if (!fit.ok) return "It won't fit: " + fit.reason
          const why = crate ? unpack(out, at, id) : consume(out, at, field.builds, requirements(compileAssembly(fit.alone)))
          if (why) return why
          rememberAll(false)
          commit(replacePart(field, b.id, hit.path, fit.assembly))
          machines.renew(b.id, hit.path)
          rememberAll(true)
          if (crate) restock()
          return `Fitted a ${fit.part.name} as ${hit.path}`
        },
        /** Brace the inspected part's damage with raw stock where it stands. Everything else stays as it is. */
        fitBrace(): string {
          if (!hit || !quotedBrace || bracedDone) return 'Inspect the part again'
          adopt()
          const b = field.builds.find((x) => x.id === hit.build.id)
          const now = b && b.document === quotedDoc ? machines.brace(b.id, hit.path) : undefined
          if (!now || now.quote !== quotedBrace) return 'Inspect the part again'
          const why = consume(out, at, field.builds, { kg: now.kg, watts: 0, needed: [] })
          if (why) return why
          bracedDone = true
          now.fit()
          rememberAll(true)
          return `Braced ${hit.path} with ${now.kg} kg of stock · temporary, braced SF ${now.safetyFactor.toFixed(2)}`
        },
        repair() {
          if (!spare || !hit || !field.builds.includes(hit.build)) return 'Inspect the part again'
          const needed: Job = { kg: spare.kg, watts: 0, needed: out.toolbox?.() ? [] : ['bench'] }
          const why = consume(out, at, field.builds, needed)
          if (why) return why
          spare.replace()
          rememberAll(true)
          return 'Replaced ' + hit.path
        },
        pack: (id: string) => takeDown(id),
        /** Set an ordered crate down on the floor ahead, to be carried and loaded by hand. */
        buy(order: Order) {
          const drop = at.clone().addScaledVector(new T.Vector3(Math.sin(d.yaw()), 0, -Math.cos(d.yaw())), 1.5)
          const result = issue(out, at, drop, order)
          if (result === true) {
            commit(field)
            restock()
          }
          return result
        },
        preview(id: string) {
          setBuilding(true)
          const i = items.findIndex((it) => it.id === id)
          if (i < 0) {
            setBuilding(false)
            say('Crate or drawing unavailable')
            return
          }
          selected = i
          const both = (slot: Parameters<typeof prompt>[2], key: string) => [prompt('foot', false, slot, key), prompt('foot', true, slot, key)]
          const [q, lb] = both('lb', 'KeyQ'), [e, rb] = both('rb', 'KeyE'), [enter, a] = both('a', 'Enter')
          say(`${items[i].name} · ${q}/${e} or ${lb}/${rb} to turn · ${enter} or ${a} to place`)
        },
      }
    },
    /** Each frame, after the camera is placed. */
    frame(dt: number, workshopDt = dt) {
      clock += dt
      adopt()
      const walking = d.walking()
      inputTaken = false
      // Off foot (in the airplane, a menu, a restart), the tools are put away.
      if (!walking && (building || metering || rightHeld || rightHold)) {
        if (building) setBuilding(false)
        metering = false
        if (rightHeld > 0 || rightHold) rightIgnore = true
        rightHeld = 0
        rightHold = false
      }
      if (
        workshopDt > 0 &&
        plant?.update(
          workshopDt,
          (s) => weather(s).ambientTempC,
          (message, s) => {
            if (range(d.feet(), s.pose) < 24) say(message)
          },
        )
      ) {
        rememberAll(true)
        if (building) restock()
      }
      // Something gave way: keep it in the save now, not at the next 15 s fold.
      if (machines.step(dt, weather, (b) => Math.hypot(b.pose.x - d.camera.position.x, b.pose.z - d.camera.position.z) < 400)) rememberAll(true)
      const c = d.conditions()
      effects?.update(workshopDt, d.camera.position)
      view.update(dt, machines, { x: c.wx, z: c.wz }, d.camera.position)
      if ((rememberAt -= dt) <= 0) {
        rememberAt = 15
        if (field.builds.length) rememberAll(false)
      }
      plan = building && walking ? planFor(items[selected]) : null
      showGhost()
      if (metering && walking) {
        if ((readAt -= dt) <= 0) {
          readAt = 0.25
          const hit = aim(PROBE)
          reading = inspectAt(hit, PROBE) ?? null
        }
      } else reading = null
      meter.update(d.camera, metering && walking, reading)
    },
    /** The few words by the dot. */
    hint(pad: boolean) {
      if (!d.walking()) return ''
      const note = clock < said.until ? said.text : ''
      if (building) {
        const what = items[selected].name
        if (note) return note
        if (plan && !plan.ok && plan.reason) return `${what}: ${plan.reason}`
        if (!pad) return what
        const verb = plan?.kind === 'snap' ? 'Fit' : 'Put down'
        const b = (slot: Parameters<typeof prompt>[2]) => prompt('foot', true, slot, '')
        return `${what} · ${b('a')} ${verb} · ${b('lb')} ${b('rb')} Turn · ${b('lt')} ${b('y')} Change · ${b('b')} Done`
      }
      return note || useLabel(pad) || (pad && metering ? prompt('foot', true, 'b', '') + ' Put the meter away' : '')
    },
    /** A fuelled generator under the aim ray, built in the field or standing in the hangar, that can take fuel from a jerry can. */
    pourTarget(from: T.Vector3, lookDir: T.Vector3) {
      if (!plant) return undefined
      adopt()
      const hit = raycastField(field, [from.x, from.y, from.z], [lookDir.x, lookDir.y, lookDir.z], REACH)
      const fixed = fixedHit(from, lookDir, hit?.distance ?? REACH)
      const s = fixed?.station ?? (hit && plant.devices.get(hit.build.id))
      const distance = fixed?.distance ?? hit?.distance
      if (!s || distance === undefined || !fuelled(s)) return undefined
      // Full tank yields back to ordinary generator controls (E to start).
      if (tankL - s.drive.fuelL < 0.001) return undefined
      const name = s.fixed ? label(s) : (s.name ?? equipment[s.tool].name)
      if (s.drive.on) return { id: s.id, name, distance, blocked: 'Stop the generator first', add: () => 0 }
      const target = s
      return {
        id: s.id,
        name,
        distance,
        add(litres: number) {
          const room = Math.max(0, tankL - target.drive.fuelL)
          const into = Math.min(room, Math.max(0, litres))
          if (into > 0) {
            target.drive.fuelL += into
            rememberAt = Math.min(rememberAt, 1)
          }
          return into
        },
      }
    },
    /** The shelter a point is inside, and the radiant heat reaching it from everything built, W/m². */
    shelterAt: (at: T.Vector3) => machines.shelterAt([at.x, at.y, at.z]),
    radiantAt(at: T.Vector3) {
      let q = 0
      for (const e of machines.emitters()) {
        const r = Math.max(0.6, Math.hypot(e.at[0] - at.x, e.at[1] - at.y, e.at[2] - at.z))
        if (r < 30) q += e.radiantW / (4 * Math.PI * r * r)
      }
      return Math.min(1500, q)
    },
    /** Write what the machines remember into the career before a swap. */
    flush: () => rememberAll(false),
    // The development handle (window.__gg.build).
    api: {
      blueprints: () => BLUEPRINTS.map((b) => b.id),
      workshopList: () => workshop.map((bp) => ({ id: bp.id, name: bp.name })),
      saveToWorkshop: (buildId?: string, name?: string) => toWorkshop(buildId, name),
      /** What build mode has in hand now. */
      selected: () => items[selected].id,
      parts: () => PART_KITS.map((k) => k.id),
      list: () => field.builds.map((b) => ({ id: b.id, name: b.name, blueprint: b.blueprint, pose: b.pose, parts: compiledOf(b).parts.length })),
      strips: () => field.strips,
      mode(on?: boolean) {
        if ((on ?? !building) !== building) setBuilding(!building)
        return building
      },
      meter(on?: boolean) {
        metering = on ?? !metering
        return metering
      },
      select(id: string) {
        const i = items.findIndex((it) => it.id === id)
        if (i >= 0) selected = i
        return i >= 0
      },
      turn(radians: number) {
        turn = radians
      },
      /** Put down the selected thing where the ghost is now, or a blueprint at a given pose. */
      place(id?: string, at?: { x: number; z: number; yaw?: number }) {
        if (id && !this.select(id)) return { ok: false, reason: `nothing called "${id}"` }
        if (at) {
          const item = items[selected]
          if (item.kind !== 'blueprint') return { ok: false, reason: 'parts snap on where you look' }
          const box = blueprintExtent(item)
          const s = site(box, { x: at.x, z: at.z, yaw: at.yaw ?? 0 })
          return put({ kind: 'blueprint', item, pose: { x: at.x, y: s.y - sinkFor(box), z: at.z, yaw: at.yaw ?? 0 }, ok: s.ok, reason: s.reason })
        }
        return put(planFor(items[selected]))
      },
      dismantle: (id?: string) => takeDown(id),
      stake: (at?: { x: number; z: number; heading: number }) => stake(at),
      probe(id: string, path?: string) {
        const r = path ? machines.read(id, path) : reading
        return r ? { ...r, lcd: lcd(r) } : null
      },
      reading: () => reading && { ...reading, lcd: lcd(reading) },
      toggle: (id: string, path?: string) => machines.toggle(id, path),
      stoke: (id: string, kg = 4, path?: string) => {
        const s = path ?? machines.stoves(id)[0]
        if (s) machines.stoke(id, s, kg)
        return !!s
      },
      use: () => use() ?? null,
      hint: () => (clock < said.until ? said.text : ''),
      machines, plant,
    },
    dispose() {
      d.canvas.removeEventListener('pointerdown', click)
      effects?.dispose()
      view.dispose()
      meter.dispose()
      machines.clear()
      d.solids([])
      d.built?.([])
      // The staked strips go with the field: the next one puts back what the career holds.
      syncStrips([])
    },
  }
}

export type Field = ReturnType<typeof createField>
