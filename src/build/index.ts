// Building in the field, first person: walk somewhere, see the ghost of what you are about to put
// up standing on the real ground in front of you, turn it, put it down. Snap a lamp, a panel, a
// battery, a heater or a tube onto what is already there. Probe anything with the multimeter. Stake
// a strip where the ground is fit for one. Every build is a real engineering assembly running live
// in the weather where it stands, and its heat is real heat to a cold, wet pilot.
//
//   V  build mode on foot          Q / E   turn the ghost        [ / ]  previous / next thing
//   click or Enter  put it down     Backspace  take down the build under the dot
//   X  (in build mode) stake a strip along the way you face
//   M  the multimeter               E (otherwise)  work a switch or stoke a stove under the dot
//
// main.ts creates one per module instance and disposes it on a live swap. The field itself is kept
// in the career (src/career/save.ts), so it survives reloads, swaps and restarts of the walk.

import * as T from 'three'
import { addNode, compileAssembly, type CompiledAssembly, emptyAssembly, identityPose, partNode, type Quat, type Vec3 } from '../engineering'
import { stripDistance, strips as liveStrips } from '../land'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import type { Obstacle } from '../world'
import { attach, PART_KITS, type PartHit, type PartKit, partKit, raycastField, snapOn, standalone } from './attach'
import { createMachines, type Reading, type Weather } from './machines'
import { createMeter, lcd } from './meter'
import { createFieldRenderer, solidsOf, type Solid } from './render'
import {
  addStrip, blueprint, BLUEPRINTS, bounds, compiledOf, type CustomStrip, dismantle, emptyField, type FieldState, footprintRadius,
  type PlacedBuild, place, remember, toWorld,
} from './state'
import { gradeSite, STAKE, stripName, syncStrips } from './strips'

export type FieldDeps = {
  scene: T.Scene
  camera: T.PerspectiveCamera
  canvas: HTMLCanvasElement
  altitude: (x: number, z: number) => number
  season: () => Season
  /** The weather around the pilot now: sea-level temperature, wind, precipitation and cloud cover, and the sun's direction. */
  conditions: () => { temp: number; wx: number; wz: number; rain: number; snow: number; cover: number; sun: T.Vector3 }
  /** The weather where a build stands: the air temperature there, the wind a few metres up, and the cloud cover overhead. */
  weatherAt: (at: { x: number; y: number; z: number }) => { temp: number; wx: number; wz: number; cover: number }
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
}

type Item = { kind: 'blueprint'; id: string; name: string } | { kind: 'part'; kit: PartKit; name: string }
const ITEMS: readonly Item[] = [
  ...BLUEPRINTS.map((b): Item => ({ kind: 'blueprint', id: b.id, name: b.name })),
  ...PART_KITS.map((k): Item => ({ kind: 'part', kit: k, name: k.name })),
]
const REACH = 2.6 // how far a hand reaches to a switch or stove, m
const PROBE = 3.2 // how far the probe leads reach, m
const AIM = 4.5 // how far a part can be snapped on, m
const TURN = Math.PI / 12 // Q / E turn 15°

export function createField(d: FieldDeps) {
  const machines = createMachines()
  const view = createFieldRenderer(d.scene)
  const meter = createMeter()
  d.scene.add(meter.rig)
  let field: FieldState = emptyField()
  let written: { builds: readonly PlacedBuild[]; strips: readonly CustomStrip[] } | undefined
  let building = false, metering = false
  let selected = 0, turn = 0
  let said = { text: '', until: 0 }
  let clock = 0, rememberAt = 15
  const say = (text: string) => (said = { text, until: clock + 3.5 })

  // ── weather where a build stands, sampled there about once a second ──
  const sampled = new WeakMap<PlacedBuild['pose'], { at: number; w: Weather }>()
  function weather(b: PlacedBuild): Weather {
    const had = sampled.get(b.pose)
    if (had && clock - had.at < 1) return had.w
    const l = d.weatherAt(b.pose)
    const w: Weather = {
      ambientTempC: l.temp,
      windSpeedMs: Math.hypot(l.wx, l.wz),
      sunIrradiance: 1000 * Math.max(0, d.conditions().sun.y) * (1 - 0.75 * Math.min(1, l.cover)),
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
    const { min, max } = bounds(compiledOf(b))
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
    written = src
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
  const blueprints = new Map<string, CompiledAssembly>()
  const compiledBlueprint = (id: string) => {
    let c = blueprints.get(id)
    if (!c) blueprints.set(id, (c = compileAssembly(blueprint(id)!.make())))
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

  /** Whether a footprint can stand here, or the physical reason it cannot. */
  function site(c: CompiledAssembly, pose: { x: number; z: number; yaw: number }, self?: string): { ok: boolean; y: number; reason?: string } {
    const { min, max } = bounds(c)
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
    const r = footprintRadius(c)
    for (const b of field.builds) {
      if (b.id === self) continue
      const gap = Math.hypot(b.pose.x - pose.x, b.pose.z - pose.z) - r - footprintRadius(compiledOf(b))
      if (gap < -0.4) return { ok: false, y: lo, reason: `it runs into the ${b.name.toLowerCase()}` }
    }
    for (const s of liveStrips) if (stripDistance(s, pose.x, pose.z) < r) return { ok: false, y: lo, reason: `it would stand on the runway at ${s.name}` }
    return { ok: true, y: lo }
  }

  // Each frame in build mode: the ghost, and what putting it down would do.
  type Plan =
    | { kind: 'blueprint'; id: string; name: string; pose: { x: number; y: number; z: number; yaw: number }; ok: boolean; reason?: string }
    | { kind: 'snap'; kit: PartKit; hit: PartHit; ok: boolean; reason?: string; world?: { readonly position: Vec3; readonly quaternion: Quat } }
    | { kind: 'free'; kit: PartKit; pose: { x: number; y: number; z: number; yaw: number }; ok: boolean; reason?: string }
  let plan: Plan | null = null
  let snapCache: { key: string; doc: PlacedBuild['document']; result: ReturnType<typeof snapOn> } | undefined
  function planFor(item: Item): Plan | null {
    const facing = d.yaw()
    const fwd = new T.Vector3(Math.sin(facing), 0, -Math.cos(facing))
    const feet = d.feet()
    const yaw = -facing + turn
    if (item.kind === 'blueprint') {
      const c = compiledBlueprint(item.id)
      const at = feet.clone().addScaledVector(fwd, footprintRadius(c) + 1.2)
      const s = site(c, { x: at.x, z: at.z, yaw })
      return { kind: 'blueprint', id: item.id, name: item.name, pose: { x: at.x, y: s.y - 0.02, z: at.z, yaw }, ok: s.ok, reason: s.reason }
    }
    const hit = aim(AIM)
    if (hit) {
      // Re-snap only when the dot moves a few centimetres, or the build changed.
      const key = `${hit.build.id}|${hit.path}|${hit.point.map((v) => Math.round(v * 20)).join(',')}|${item.kit.id}|${solidKey}`
      if (snapCache?.key !== key || snapCache.doc !== hit.build.document) snapCache = { key, doc: hit.build.document, result: snapOn(hit, item.kit) }
      const r = snapCache.result
      return { kind: 'snap', kit: item.kit, hit, ok: r.ok, reason: r.reason, world: r.world }
    }
    const g = groundAt(6)
    if (!g) return null
    const s = site(standaloneShape(item.kit), { x: g.x, z: g.z, yaw })
    return { kind: 'free', kit: item.kit, pose: { x: g.x, y: s.y, z: g.z, yaw }, ok: s.ok, reason: s.reason }
  }
  const yAxis = new T.Vector3(0, 1, 0)
  function showGhost() {
    if (!plan) return view.ghost(null)
    if (plan.kind === 'blueprint' || plan.kind === 'free') {
      const c = plan.kind === 'blueprint' ? compiledBlueprint(plan.id) : standaloneShape(plan.kit)
      return view.ghost({
        key: plan.kind === 'blueprint' ? 'bp:' + plan.id : 'free:' + plan.kit.id, compiled: c, ok: plan.ok,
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
  function put(): { ok: boolean; reason?: string; id?: string } {
    adopt()
    const p = plan
    if (!p) return { ok: false, reason: 'nowhere to put it' }
    if (!p.ok) {
      say("Can't put it there: " + (p.reason ?? 'it does not fit'))
      return { ok: false, reason: p.reason }
    }
    if (p.kind === 'blueprint') {
      const r = place(field, p.id, p.name, blueprint(p.id)!.make(), p.pose)
      commit(r.field)
      say('Put up the ' + p.name.toLowerCase())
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
    commit(dismantle(field, b.id))
    say('Took down the ' + b.name.toLowerCase())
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
  function use(): string | undefined {
    adopt()
    const hit = aim(REACH)
    if (!hit) return
    const id = hit.build.id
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
    if (!hit) return ''
    const x = pad ? 'A' : 'E'
    const stoves = machines.stoves(hit.build.id), switches = machines.switches(hit.build.id)
    if (stoves.includes(hit.path) || (!switches.length && stoves.length)) return x + ' Stoke the stove'
    if (switches.length) {
      const rt = machines.runtime(hit.build.id)!
      const path = switches.includes(hit.path) ? hit.path : switches[0]
      return x + (rt.state.closed[rt.model.elementOf.get(path)!] ? ' Switch off' : ' Switch on')
    }
    return ''
  }

  // ── input ──
  function key(code: string): boolean {
    if (!d.walking()) return false
    if (code === 'KeyV') {
      building = !building
      turn = 0
      if (!building) (plan = null), view.ghost(null)
      say(building ? 'Building: ' + ITEMS[selected].name : '')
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
        selected = (selected + (code === 'BracketRight' ? 1 : ITEMS.length - 1)) % ITEMS.length
        snapCache = undefined
        say(ITEMS[selected].name)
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
    }
    return false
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
    /** Hands on the build tool: on-foot ignores its own Q, E, fire and use buttons. */
    busy: () => building && d.walking(),
    key,
    use,
    usable: () => !building && !!aim(REACH),
    /** Each frame, after the camera is placed. */
    frame(dt: number) {
      clock += dt
      adopt()
      const walking = d.walking()
      machines.step(dt, weather, (b) => Math.hypot(b.pose.x - d.camera.position.x, b.pose.z - d.camera.position.z) < 400)
      const c = d.conditions()
      view.update(dt, machines, { x: c.wx, z: c.wz }, d.camera.position)
      if ((rememberAt -= dt) <= 0) {
        rememberAt = 15
        if (field.builds.length) rememberAll(false)
      }
      plan = building && walking ? planFor(ITEMS[selected]) : null
      showGhost()
      if (metering && walking) {
        if ((readAt -= dt) <= 0) {
          readAt = 0.25
          const hit = aim(PROBE)
          reading = hit ? machines.read(hit.build.id, hit.path) ?? null : null
        }
      } else reading = null
      meter.update(d.camera, metering && walking, reading)
    },
    /** The few words by the dot. */
    hint(pad: boolean) {
      if (!d.walking()) return ''
      const note = clock < said.until ? said.text : ''
      if (building) {
        const what = ITEMS[selected].name
        return note || (plan && !plan.ok && plan.reason ? `${what}: ${plan.reason}` : what)
      }
      return note || useLabel(pad)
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
      parts: () => PART_KITS.map((k) => k.id),
      list: () => field.builds.map((b) => ({ id: b.id, name: b.name, blueprint: b.blueprint, pose: b.pose, parts: compiledOf(b).parts.length })),
      strips: () => field.strips,
      mode(on?: boolean) {
        building = on ?? !building
        return building
      },
      meter(on?: boolean) {
        metering = on ?? !metering
        return metering
      },
      select(id: string) {
        const i = ITEMS.findIndex((it) => (it.kind === 'blueprint' ? it.id : it.kit.id) === id)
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
          const item = ITEMS[selected]
          if (item.kind !== 'blueprint') return { ok: false, reason: 'parts snap on where you look' }
          const c = compiledBlueprint(item.id)
          const s = site(c, { x: at.x, z: at.z, yaw: at.yaw ?? 0 })
          plan = { kind: 'blueprint', id: item.id, name: item.name, pose: { x: at.x, y: s.y - 0.02, z: at.z, yaw: at.yaw ?? 0 }, ok: s.ok, reason: s.reason }
        } else plan = planFor(ITEMS[selected])
        return put()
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
      machines,
    },
    dispose() {
      d.canvas.removeEventListener('pointerdown', click)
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
