import type { Season, SeasonName } from '../wilderness/seasons'
// Career and missions for Gravel & Gasoline. One entry point for main.ts:
//
//   const career = createCareer(scene, { strips, altitude, storage: localStorage })
//   career.attachCockpit(aircraftModel.root)
//   each frame:  career.update(dt, { mode, plane: p, camera, eye })
//   on the use key while on foot:  career.interact()
//   job freight is carried on foot:  career.freight (see ./freight)
//
// Everything the player sees is in the world: slips on the office corkboard, the kneeboard in
// the cockpit, the logbook and cash box on the counter, loads on the pad, and the radio.
import type { CustomStrip, PlacedBuild } from '../build/state'
import * as T from 'three'
import { callsign, cast, type SpeakerId } from './cast'
import { cast as roleCast, homes } from './story'
import type { Conditions } from '../weather/atmosphere'
import { chatter, type Weather } from './chatter'
import { clockText, dark, dateText, daylight, day, hour } from './clock'
import { engineHealth, squawks, upgrades, workOrder } from './economy'
import type { FieldWork } from '../sim/damage'
import * as machine from './machine'
import { describe, drags, stuck, survey, type Spot } from './ground'
import { kneeboard } from './kneeboard'
import { cub, departure, type LiveLoad, type Sheet } from './loadsheet'
import { Career, scenario, type CareerEvent, type CareerState, type Sample } from './model'
import { awayLayout, homeLayout, office } from './office'
import { shopCelsius, systemsNotes } from './paper'
import { placeAt, placesFrom, type Place, type StripLike } from './places'
import { freight } from './freight'
import { builtinCargo, camp, cargoMesh, flares, fuelStand, release, site, type CargoPort, type Target } from './props'
import { createPeople, type Footing, type Guide } from './people'
import { recall } from './recall'
import { Radio, type Ear, type Listener, type Transmission, type Voices } from './radio'
import { mix, rng } from './rng'
import { resurvey } from './resurvey'
import * as saves from './save'
import type { Wind } from './smoke'
import type { Strike } from '../voice/fx'
import type { Going } from '../sim/soft'

export type { CargoPort, Target } from './props'
export type { CareerEvent } from './model'

export interface FuelPort {
  capacityL: number
  level(): number
  add(liters: number): number // returns what actually went in
}
export interface CareerDeps {
  strips: readonly StripLike[]
  altitude: (x: number, z: number) => number
  storage?: Storage | null
  parked?: () => unknown // where the airplane and pilot are, saved with the career
  seed?: number
  timeScale?: number // game minutes per real minute; 6 by default
  going?: (x: number, z: number, reach?: number) => Going // the snow and mud at a point, with ruts up to `reach` metres off
  cargo?: CargoPort // the passengers on the pad and their walk; built-in props otherwise
  aircraft?: () => Omit<LiveLoad, 'roll'> & { wx: number; wz: number; temperatureC: number; wetness: number; going?: Going; skis?: boolean; power: number }
  fuel?: FuelPort // the flight model's tanks; the career keeps its own gauge otherwise
  machine?: machine.Machine // the live systems, whose wear the career saves (./machine)
  quiet?: () => boolean // false while the crew radio or the player is speaking
  muted?: () => boolean
  radioOut?: () => AudioNode | undefined // the game mix input for radio static and voices (own context otherwise)
  people?: () => Voices | undefined // where people beside the player are heard
  footing?: () => Footing | undefined // walls, water and the airplane, for people on their feet; open ground otherwise
  guide?: Guide // a route finder for them, when there is one
  radioPowered?: () => boolean // the aircraft radio has bus power (master on); always on otherwise
  engineRunning?: () => boolean
  doorOpen?: () => boolean // the cabin door is open; always open when omitted (headless tests)
  season?: (name?: SeasonName, lowWater?: boolean) => Season
  fixedWeather?: () => Conditions | undefined
  cloudDrift?: () => { x: number; z: number }
  weather?: () => Weather
  wind?: Wind // the moving air at a point, gusts and all; smoke drifts on it
  legs?: boolean // draw the pilot's legs under the kneeboard (default true)
  obstacles?: readonly { x: number; z: number }[] // trees and buildings, so search sites land in the open
}

// Counts obstacles near a point from a coarse grid, for picking open ground.
function crowding(list: readonly { x: number; z: number }[]) {
  const cell = 60
  const grid = new Map<string, { x: number; z: number }[]>()
  for (const o of list) {
    const k = Math.floor(o.x / cell) + ',' + Math.floor(o.z / cell)
    grid.get(k)?.push(o) ?? grid.set(k, [o])
  }
  return (x: number, z: number, r: number) => {
    let n = 0
    const reach = Math.ceil(r / cell)
    const cx = Math.floor(x / cell),
      cz = Math.floor(z / cell)
    for (let i = -reach; i <= reach; i++)
      for (let j = -reach; j <= reach; j++)
        for (const o of grid.get(cx + i + ',' + (cz + j)) ?? []) if (Math.hypot(o.x - x, o.z - z) < r) n++
    return n
  }
}
export interface PlaneState {
  x: number
  y: number
  z: number
  speed: number
  groundSpeed?: number
  ground: boolean
  crash: string
  touchdown: number
  throttle: number
  heading: number
  agl: number
  wheelContacts?: readonly { water: number }[]
}

export function departureStrip(
  places: readonly Place[],
  plane: Pick<PlaneState, 'x' | 'z' | 'ground' | 'wheelContacts'>,
  altitude?: (x: number, z: number) => number,
) {
  if (!plane.ground) return undefined
  if (plane.wheelContacts?.some((w) => w.water > 0)) return undefined
  if (altitude && altitude(plane.x, plane.z) <= 0) return undefined
  // Match land.ts runway() strict interior bounds (< width/2, < length/2).
  const strip = places.find((p) => {
    const dx = plane.x - p.x, dz = plane.z - p.z
    const c = Math.cos(p.heading), s = Math.sin(p.heading)
    return Math.abs(dx * c + dz * s) < p.width / 2 && Math.abs(dx * s - dz * c) < p.length / 2
  })
  return strip && strip.surface !== 'water' ? strip : undefined
}
export interface WorldState {
  mode: 'home' | 'flight' | 'walk'
  plane: PlaneState
  camera: T.Camera
  eye?: T.Vector3 // the player's eye on foot
}
export function planeSample(world: Pick<WorldState, 'mode' | 'plane' | 'eye'>, running?: boolean): Sample {
  return {
    ...world.plane,
    groundSpeed: world.plane.groundSpeed,
    mode: world.mode,
    running,
    eye: world.eye && { x: world.eye.x, z: world.eye.z },
  }
}
// External facts the career listens for.
export type Notice = { type: 'refueled'; liters: number; place?: string }
export interface Snapshot {
  state: CareerState
  radio: Transmission[]
}

export function createCareer(scene: T.Scene, deps: CareerDeps) {
  const places = placesFrom(deps.strips)
  const seed = deps.seed ?? 1997
  const store = deps.storage ?? undefined
  let loaded = saves.load(store, seed)
  const home = homeLayout(places[0])
  const options = {
    altitude: deps.altitude,
    crowd: deps.obstacles ? crowding(deps.obstacles) : undefined,
    pad: (p: (typeof places)[number], n: number) => (p.home ? home.pad(n) : awayLayout(p).pad(n)),
    weather: deps.weather,
    fixedWeather: deps.fixedWeather,
    cloudDrift: deps.cloudDrift,
    temperatureBias: () => deps.season?.().seasonalTempBiasC ?? 0,
  }
  // What the player should be told before flying: read once through news().
  const news: string[] = []
  const passedOver = () => {
    if (loaded.unread)
      news.push(`Your saved career could not be read (${loaded.unread}). It is kept as it was, and a separate career is open.`)
  }
  passedOver()
  const settle = (state: CareerState) => {
    news.push(...resurvey(state, { places, altitude: deps.altitude, pad: options.pad }))
    return state
  }
  let model = new Career(places, settle(loaded.state), options)
  // The saved wear follows the live machine's, which the flight wears in place.
  const pull = () => machine.pull(model, deps.machine)
  const push = () => machine.push(model, deps.machine)
  const topSquawk = () => {
    const p = model.state.plane
    const work = squawks(p)[0]
    return { work, cost: work ? workOrder(p, work).cost : 0 }
  }
  const wearKey = () => {
    const p = model.state.plane
    const due = squawks(p)
    return JSON.stringify([
      due.map((w) => [w, workOrder(p, w)]),
      systemsNotes(p.wear, shopCelsius(model), { charge: p.charge, line: p.lineWater }),
    ])
  }
  // Only the tab that is playing writes the career. Starting to play in another tab takes it over.
  let playing = false
  let trouble: 'superseded' | 'unsaved' | undefined
  let letGo = () => {}
  const persist = () => {
    if (!playing || trouble === 'superseded') return false
    pull()
    const parked = deps.parked?.()
    if (parked) model.state.parked = parked
    else delete model.state.parked
    const saved = saves.save(store, model.state, loaded.slot)
    if (store) trouble = saved ? undefined : saves.superseded(store, model.state, loaded.slot) ? 'superseded' : 'unsaved'
    return saved
  }
  function hold() {
    const locks = store && globalThis.navigator?.locks
    if (!locks) return
    let held = true
    const done = new Promise<void>((free) => (letGo = () => ((held = false), free())))
    // Two tabs could both pass the stamp check in the same instant. The lock lets only one try.
    locks.request(loaded.slot, { steal: true }, () => done).catch(() => {
      if (held) trouble = 'superseded'
    })
  }
  const timeScale = deps.timeScale ?? 6
  const wind: Wind = deps.wind ?? ((x, y, z, out) => {
    const w = model.weatherAt({ x, y: Math.max(0, deps.altitude(x, z)), z })
    out.x = w.windX
    out.z = w.windZ
  })
  const open: Footing = { height: (x, z) => Math.max(0, deps.altitude(x, z)), depth: (x, z) => -deps.altitude(x, z), clear: () => true }
  const people = createPeople(scene, () => deps.footing?.() ?? open, deps.guide)
  const port = deps.cargo ?? builtinCargo(people)
  const shack = office(scene, model.base, deps.altitude)
  const stands = new T.Group()
  stands.name = 'career-fuel'
  scene.add(stands)
  const fuelSpots = places
    .filter((p) => p.fuelPrice !== null)
    .map((p) => {
      const spot = p.home ? home.fuel : awayLayout(p).fuel
      return { place: p.id, spot, object: fuelStand(stands, model.fuelPrice(p.id)!, deps.altitude, spot) }
    })
  stands.matrixAutoUpdate = false
  stands.matrixWorldAutoUpdate = false
  const headAt = new T.Vector3()
  const radio = new Radio({ altitude: deps.altitude, quiet: deps.quiet, muted: deps.muted, output: deps.radioOut, people: deps.people, mouth: (who) => people.speaker(who, headAt)?.mouth, aboard: people.aboard })
  const listeners = new Set<(e: CareerEvent) => void>()
  const sites = new Map<string, ReturnType<typeof site>>()
  const effects = new Map<string, { update(dt: number): void; dispose(): void }>()
  let pad: ReturnType<typeof kneeboard> | undefined
  let lastPaper = '', paperIn = 0
  let looked: { strip: Place; spots: Spot[] } | undefined, lookIn = 0 // the strip underfoot, for the load sheet
  let door: T.Mesh | undefined
  let plane: PlaneState | undefined
  let hovered: Target | undefined
  let chatterIn = 300 // a flight opens with only the airplane to hear
  const heard = new Set<string>()
  const ahead = new T.Vector3()
  let onFoot = 0 // seconds since climbing out
  const recent: string[] = [] // the last few chatter calls, so the next says something else
  let dirty = { board: true, money: true, log: true, plane: true, memory: true, calendar: true, pad: true }
  let saveIn = 0
  let lastDay = -1
  let wearIn = 0,
    lastWear = '',
    shownSquawk = topSquawk()
  // Counts changes to where loads are, so the on-foot layer knows when to look again.
  let revision = 0

  const fuelL = () => (deps.fuel ? deps.fuel.level() : model.state.fuelL)
  const nameOf = (id: string) => model.place(id)?.name ?? id

  function spawn(c: (typeof model.state.cargo)[string]) {
    const job = model.activeJob(c.spec.job)?.job
    port.spawn(c, job ? nameOf(c.spec.drop ?? job.to) : '', job?.serial ?? 0)
  }
  function effect(kind: string, jobId: string) {
    const a = model.activeJob(jobId)
    if (!a || effects.has(jobId + kind)) return
    // Fish camps and lanterns are where the load waits; flares light the destination.
    const p = model.place(kind === 'camp' || kind === 'lanterns' ? a.job.from : a.job.to)
    if (!p) return
    if (kind === 'flares' || kind === 'lanterns') effects.set(jobId + kind, flares(scene, p, deps.altitude))
    if (kind === 'camp') effects.set(jobId + kind, camp(scene, p, deps.altitude, wind, people))
  }
  function clearJob(jobId: string) {
    sites.get(jobId)?.dispose()
    sites.delete(jobId)
    for (const [k, e] of effects) if (k.startsWith(jobId)) (e.dispose(), effects.delete(k))
  }
  // Whoever is about to speak in person is here to do it. In the air they are already aboard, and a
  // stranded party is already at its fire.
  function meet(who: SpeakerId) {
    if (!radio.listener || radio.listener.airborne || who === 'rescued' || people.aboard(who)) return
    const { turn } = radio.listener
    ahead.set(0, 0, -1).applyQuaternion(turn)
    people.host(who, cast[who].name, headAt, Math.atan2(ahead.x, ahead.z))
  }
  // A person who lives where you have just climbed out brings up what you did for them.
  function reminisce() {
    if (!plane?.ground || !radio.idle) return
    const place = placeAt(places, headAt.x, headAt.z, 150)
    if (!place) return
    const roles = roleCast(places)
    const neighbours = (Object.keys(homes) as SpeakerId[]).filter((s) => roles[homes[s]!] === place)
    const told = recall(model.state.memory, { minutes: model.state.minutes, how: 'person', place: place.id, speakers: neighbours, heard })[0]
    if (!told) return
    heard.add(told.key)
    meet(told.speaker)
    radio.say({ speaker: told.speaker, text: told.text, from: 'person', urgent: false })
  }
  // Put the world back the way the state says: loads, search sites, story effects already fired.
  function sync() {
    for (const c of Object.values(model.state.cargo)) if (!['waiting', 'lost', 'delivered'].includes(c.at)) spawn(c)
    for (const a of model.state.active) {
      if (a.job.search) {
        const s = site(scene, a.job, deps.altitude, wind, people, a.found)
        if (a.found) s.found()
        sites.set(a.job.id, s)
      }
      const beats = scenario(a.job.scenario)?.beats ?? []
      for (const key of a.fired) {
        const b = beats[Number(key.split('#')[1])]
        for (const e of b?.effects ?? []) effect(e, a.job.id)
      }
    }
  }

  function handle(e: CareerEvent) {
    if (e.type === 'spawn' || e.type === 'moved' || e.type === 'remove' || e.type === 'job') revision++
    switch (e.type) {
      case 'say':
        if (e.from === 'person') meet(e.speaker)
        radio.say(e)
        break
      case 'spawn':
        spawn(e.cargo)
        break
      case 'moved':
        port.move(e.cargo)
        dirty.pad = true
        break
      case 'remove':
        port.remove(e.id)
        dirty.pad = true
        break
      case 'site':
        if (e.on && !sites.has(e.job.id)) sites.set(e.job.id, site(scene, e.job, deps.altitude, wind, people))
        if (!e.on) clearJob(e.job.id)
        break
      case 'effect':
        effect(e.effect, e.job.id)
        break
      case 'job':
        dirty.pad = dirty.board = true
        if (e.status === 'found') sites.get(e.job.id)?.found()
        if (['delivered', 'failed', 'abandoned', 'weather return'].includes(e.status)) {
          dirty.memory = dirty.log = true
          clearJob(e.job.id)
        }
        saveIn = Math.min(saveIn, 1)
        break
      case 'money':
        dirty.money = true
        if (e.amount === 0) dirty.memory = true // freight receipt or dispatch note
        break
      case 'board':
        dirty.board = true
        break
      case 'story':
        dirty.memory = dirty.money = dirty.board = true
        saveIn = Math.min(saveIn, 1)
        break
      case 'flight':
        dirty.log = dirty.plane = true
        if (e.what === 'stopped' || e.what === 'crash') saveIn = Math.min(saveIn, 1)
        break
    }
    for (const l of listeners) l(e)
  }
  function drain() {
    const list = model.events
    model.events = []
    for (const e of list) handle(e)
  }

  const groundAt = (p: Place) => (deps.going && p.surface !== 'water' ? describe(p, survey(p, deps.going)) : undefined)

  function weatherFactor() {
    const w = deps.weather?.() ?? {}
    const wind = w.windKt ?? 6,
      vis = w.visibilityKm ?? 16
    return 1 + Math.max(0, Math.min(1, (wind - 15) / 25)) * 0.3 + (vis < 5 ? 0.2 : 0)
  }

  function ear(world: WorldState): Ear {
    const p = world.plane
    // The aircraft radio needs bus power; the office set is on the mains.
    const powered = deps.radioPowered?.() ?? true
    if (world.mode === 'flight') return powered ? { kind: 'cockpit', at: { x: p.x, y: p.y, z: p.z } } : { kind: 'none' }
    if (world.mode === 'walk' && world.eye) {
      const at = { x: world.eye.x, y: world.eye.y, z: world.eye.z }
      if (world.eye.distanceTo(shack.position) < 16) return { kind: 'office', at }
      if (powered && Math.hypot(world.eye.x - p.x, world.eye.z - p.z) < 7) return { kind: 'door', at: { x: p.x, y: p.y, z: p.z } }
    }
    return { kind: 'none' }
  }
  // Where the player's head is, for people speaking in person.
  function listener(world: WorldState): Listener | null {
    const p = world.plane, { quaternion } = world.camera
    if (world.mode === 'flight') headAt.set(p.x, p.y + 0.8, p.z)
    else if (world.mode === 'walk' && world.eye) headAt.copy(world.eye)
    else return null
    return { at: headAt, turn: quaternion, airborne: world.mode === 'flight' && !p.ground, seated: world.mode === 'flight' }
  }

  const ray = new T.Raycaster(),
    center = new T.Vector2(0, 0),
    rayHits: T.Intersection[] = []
  const fuelTargets = fuelSpots.map((f) => ({
    spot: f.spot,
    target: { object: f.object, kind: 'fuel' as const, id: f.place, reach: 2.6 },
  }))
  let doorTarget: Target | undefined
  function look(world: WorldState) {
    if (world.mode !== 'walk') return undefined
    const cam = world.camera.position
    ray.setFromCamera(center, world.camera)
    let best: Target | undefined,
      near = Infinity
    const test = (t: Target) => {
      ray.far = Math.min(t.reach, near)
      rayHits.length = 0
      ray.intersectObject(t.object, true, rayHits)
      const hit = rayHits[0]
      if (hit && hit.distance <= t.reach && hit.distance < near) {
        best = t
        near = hit.distance
      }
    }
    if (cam.distanceToSquared(shack.position) < 12 ** 2) {
      for (const t of shack.targets()) test(t)
    }
    for (const t of port.targets()) test(t)
    for (const f of fuelTargets) {
      const dx = cam.x - f.spot.x,
        dz = cam.z - f.spot.z
      if (dx * dx + dz * dz < 6 ** 2) test(f.target)
    }
    if (door && doorTarget && plane) {
      const dx = cam.x - plane.x,
        dz = cam.z - plane.z
      if (dx * dx + dz * dz < 7 ** 2 && passengerAtDoor()) test(doorTarget)
    }
    return best
  }

  const nearPlane = (x: number, z: number, d: number) => !!plane && Math.hypot(plane.x - x, plane.z - z) < d
  // The airplane's door is the career's only for passengers: one who followed the pilot over climbs
  // in, or one aboard climbs out (the one for this strip first). Freight goes in and out by hand.
  function passengerAtDoor() {
    if (!plane) return undefined
    const people = Object.values(model.state.cargo).filter((c) => c.spec.passenger)
    const following = people.find((c) => c.at === 'following' && nearPlane(c.x, c.z, 8))
    if (following) return { board: following }
    const here = placeAt(places, plane.x, plane.z, 80)
    const aboard = people.filter((c) => c.at === 'aboard')
    const out = aboard.find((c) => model.activeJob(c.spec.job)?.job.to === here?.id) ?? aboard[aboard.length - 1]
    return out && { out }
  }
  // The use key: take a slip, call or board a passenger, fuel up, sign for work, turn in.
  function interact(): string | null {
    const t = hovered
    if (!t) return null
    let result: true | string = 'Nothing happens'
    switch (t.kind) {
      case 'slip':
        result = model.accept(t.id)
        break
      case 'cargo': {
        const c = model.state.cargo[t.id]
        if (!c) break
        // Only passengers are career targets: asked to come along, or into the seat by the airplane.
        if (c.at !== 'following' && !nearPlane(c.x, c.z, 6)) result = model.follow(t.id) ? true : 'They stay put'
        else if (nearPlane(c.x, c.z, 15)) result = deps.doorOpen && !deps.doorOpen() ? 'Open the door first' : model.load(t.id)
        else result = 'Bring the airplane closer'
        break
      }
      case 'door': {
        const who = passengerAtDoor()
        if (!plane || !who) break
        if (deps.doorOpen && !deps.doorOpen()) {
          result = 'Open the door first'
          break
        }
        if (who.board) {
          result = model.load(who.board.spec.id)
          break
        }
        const side = plane.heading + Math.PI / 2
        const x = plane.x + Math.sin(side) * 2.4,
          z = plane.z - Math.cos(side) * 2.4
        result = model.unload(who.out.spec.id, x, z)
        break
      }
      case 'fuel': {
        const spot = fuelSpots.find((f) => f.place === t.id)!
        if (!nearPlane(spot.spot.x, spot.spot.z, 16)) {
          result = 'Taxi up to the drum first'
          break
        }
        const want = (deps.fuel?.capacityL ?? model.fuelCapacity) - fuelL()
        const got = deps.fuel ? deps.fuel.add(want) : want
        result = machine.refuel(model, got, t.id, deps.machine) > 0 ? true : 'Tanks are full'
        dirty.pad = true
        break
      }
      case 'squawk': {
        pull()
        const current = topSquawk()
        if (current.work !== shownSquawk.work || current.cost !== shownSquawk.cost) {
          shack.refresh(model, false, { plane: true })
          shownSquawk = current
          lastWear = wearKey()
          result = current.work ? 'Hank updated the squawk sheet — check the quote' : 'Hank has nothing to do'
          break
        }
        result = !current.work
          ? 'Hank has nothing to do'
          : machine.repair(model, current.work, deps.machine)
            ? true
            : 'Bring N72AK back to Spruce Creek'
        dirty.plane = dirty.calendar = true
        break
      }
      case 'catalog': {
        const next = shack.offer(model)
        result = !next
          ? 'All upgrades installed'
          : model.money >= upgrades[next].price && model.buy(next)
            ? true
            : 'Not enough money'
        dirty.pad = true
        break
      }
      case 'leaf':
        shack.turnPage()
        dirty.money = true
        result = true
        break
      case 'tray': {
        const a = [...model.state.active].reverse().find((x) => !x.job.optional && !model.cargoOf(x.job.id).some((c) => c.at === 'aboard' || c.at === 'delivered'))
        if (a) {
          model.abandon(a.job.id)
          result = true
        } else result = 'Nothing to hand back'
        break
      }
      case 'rest':
        model.rest()
        dirty.calendar = true
        result = true
        break
      case 'logbook':
      case 'cash':
        result = true
        break
    }
    drain()
    return result === true ? null : result
  }

  function update(dt: number, world: WorldState) {
    plane = world.plane
    radio.listener = listener(world) // before anything this frame says a line
    if (world.mode !== 'home') {
      model.advance((dt * timeScale) / 60, weatherFactor())
      const sample = planeSample(world, deps.engineRunning?.())
      model.observe(sample, (dt * timeScale) / 60)
    }
    for (const m of port.update(dt, { eye: world.mode === 'walk' ? world.eye : undefined })) model.moved(m.id, m.x, m.z)
    people.update(dt, radio.listener ? headAt : undefined, world.mode === 'flight')
    const before = onFoot
    onFoot = world.mode === 'walk' ? onFoot + dt : 0
    if (before < 8 && onFoot >= 8) reminisce()
    drain()
    const next = look(world)
    if (next !== hovered) {
      hovered = next
      shack.hover(next?.object)
    }
    for (const s of sites.values()) s.update(dt)
    for (const e of effects.values()) e.update(dt)
    // Radio: who can hear it, the ELT of an active search, and traffic between calls.
    radio.ear = ear(world)
    const elt = model.state.active.find((a) => a.job.search?.elt && !a.found)?.job.search
    radio.beacon = elt ? { x: elt.x, z: elt.z, y: deps.altitude(elt.x, elt.z) + 1 } : null
    radio.update()
    if (radio.ear.kind === 'cockpit' && radio.idle) {
      chatterIn -= dt
      if (chatterIn < 0) {
        const r = rng(mix(model.state.seed, 'chatter', Math.floor(model.state.minutes)))
        chatterIn = 45 + r() * 70
        const line = chatter(r, places, model.state.minutes, model.weatherAt.bind(model), model.state.memory, squawks(model.state.plane), heard, recent,
          groundAt, model.leg(plane.x, plane.z))
        if (line.once) heard.add(line.once)
        recent.push(line.key)
        if (recent.length > 6) recent.shift()
        const from = typeof line.from === 'object' ? line.from : line.from === 'base' ? { x: model.base.x, z: model.base.z } : 'sky'
        radio.say({ speaker: line.speaker, text: line.text, from, urgent: false })
      }
    }
    // The squawk sheet follows the airplane on the ground: the wear it flew home with, a sump
    // drained on foot. Checked every couple of seconds, redrawn only when Hank's notes change.
    wearIn -= dt
    if (deps.machine && world.mode !== 'flight' && wearIn <= 0) {
      wearIn = 2
      pull()
      const key = wearKey()
      if (key !== lastWear) dirty.plane = true
      lastWear = key
    }
    // Paper and props catch up with the state.
    const today = day(model.state.minutes)
    if (today !== lastDay) {
      lastDay = today
      dirty.calendar = true
    }
    if (dirty.board || dirty.money || dirty.log || dirty.plane || dirty.memory || dirty.calendar) {
      shack.refresh(model, false, dirty)
      if (dirty.plane) {
        shownSquawk = topSquawk()
        lastWear = wearKey()
      }
      if (dirty.board) shack.hover((hovered = undefined))
    }
    // Check wind and fuel twice a second, repaint only when the figures change.
    paperIn -= dt
    lookIn -= dt
    if (pad && (dirty.pad || dirty.money || paperIn <= 0)) {
      paperIn = 0.5
      const live = deps.aircraft?.()
      const strip = departureStrip(places, plane, deps.altitude)
      const roll = live && strip ? departure(strip, plane.heading, live.grossKg, model.kit, {
        ...live, engine: engineHealth(model.state.plane) * live.power,
      }) : undefined
      // The whole strip changes slowly, so look down it again only every few seconds.
      if (strip && deps.going && (looked?.strip !== strip || lookIn <= 0)) {
        looked = { strip, spots: survey(strip, deps.going) }
        lookIn = 5
      }
      const ground = live && strip && looked?.strip === strip ? describe(strip, looked.spots, live.grossKg) : undefined
      const fuel = fuelL()
      const key = JSON.stringify([Math.round(fuel), live?.arm.toFixed(1), live && Math.round(live.grossKg),
        live?.baggageKg, live?.companionKg, live?.grounded, roll, ground && [ground.state, ground.end, ground.held >= stuck, ground.held >= drags]])
      if (dirty.pad || dirty.money || key !== lastPaper) pad.refresh(model, fuel, live && { ...live, roll, ground })
      lastPaper = key
    }
    dirty.board = dirty.money = dirty.log = dirty.plane = dirty.memory = dirty.calendar = dirty.pad = false
    pad?.seated(world.mode === 'flight')
    const cam = world.camera.position
    shack.update(model.state.minutes, dark(model.state.minutes), cam)
    for (const f of fuelSpots) {
      const dx = cam.x - f.spot.x,
        dz = cam.z - f.spot.z
      f.object.visible = dx * dx + dz * dz < 650 ** 2
    }
    saveIn -= dt
    if (saveIn <= 0) {
      persist()
      saveIn = 30
    }
  }

  model.advance(1 / 60, weatherFactor()) // posts the first board if it's past six
  // Routine traffic doesn't replay on load; a story or rescue line that falls due right now still plays.
  model.events = model.events.filter((e) => e.type !== 'say' || e.urgent)
  push() // the machine takes the saved career's wear
  sync()
  drain()

  return {
    model: () => model,
    season: deps.season,
    discover(id: string) {
      const notes = model.state.discoveries ??= []
      if (notes.includes(id)) return
      notes.push(id)
      persist()
    },
    // What the pilot has built in the field and the strips they staked (src/build), kept and saved
    // with the career. Read it again after a restore or a new career: the model is replaced.
    field: {
      get: () => ({ builds: model.state.builds, strips: model.state.customStrips }),
      set(builds: PlacedBuild[], strips: CustomStrip[], save = true) {
        model.state.builds = builds
        model.state.customStrips = strips
        if (save) {
          drain()
          persist()
        }
      },
    },
    // Lightning, as the aircraft and office radios hear it (weather/lightning.ts `onStrike`).
    strike: (s: Strike) => radio.strike(s),
    flightService(waypoint: number, action: 'report' | 'hold' | 'return') {
      const place = places[waypoint]
      if (!plane || !place || radio.ear.kind !== 'cockpit' || deps.radioPowered?.() === false) return
      model.flightService(place, action, plane, groundAt(place))
      drain()
    },
    note: loaded.note,
    // Lines the player has not been told yet, about the save or the land under it.
    news: () => news.splice(0),
    /**
     * This tab plays the career from here on, and the others stop writing it. From the title it
     * first catches up with the save; a flight carried over a code swap may not, and is
     * `superseded` instead.
     */
    play(carriedOn = false) {
      if (playing) return
      if (!carriedOn) this.catchUp()
      playing = true
      trouble = undefined
      saveIn = 0
      hold()
      this.check()
    },
    /** Back to the title: the career is another tab's to take. */
    leave() {
      persist()
      playing = false
      trouble = undefined
      letGo()
    },
    /** Another tab may have written the save. */
    check() {
      if (playing && saves.superseded(store, model.state, loaded.slot)) trouble = 'superseded'
    },
    /** While nobody plays here, open what is stored now. */
    catchUp(again = false) {
      if (playing || !(again || saves.superseded(store, model.state, loaded.slot))) return
      const { slot } = loaded
      loaded = saves.load(store, seed)
      if (loaded.slot !== slot) passedOver()
      this.restore({ state: loaded.state, radio: [] })
    },
    /** Why progress here is not being kept, if it isn't. */
    trouble: () => trouble,
    obstacles: shack.obstacles,
    // The kneeboard and the door the cargo goes through ride on the airplane.
    attachCockpit(root: T.Object3D) {
      pad?.dispose()
      door?.removeFromParent()
      pad = kneeboard(root, deps.legs ?? true)
      pad.refresh(model, fuelL())
      door = new T.Mesh(new T.BoxGeometry(0.4, 1.2, 1.4), new T.MeshBasicMaterial({ visible: false }))
      door.position.set(0.55, 0.55, 0.15)
      doorTarget = { object: door, kind: 'door', id: 'door', reach: 3 }
      root.add(door)
      port.attachAircraft?.(root)
    },
    update,
    interact,
    // What the player is looking at, for whoever wants to show it physically.
    hovered: () => hovered && { kind: hovered.kind, id: hovered.id },
    // Job freight for the on-foot player to carry, load and set down.
    freight: {
      ...freight(() => model, drain),
      revision: () => revision,
      // The load as it sits on the pad: its own shape, with the tag naming where it goes.
      mesh(id: string) {
        const c = model.state.cargo[id]
        if (!c || c.spec.passenger) return null
        const job = model.activeJob(c.spec.job)?.job
        return cargoMesh(c, job ? nameOf(c.spec.drop ?? job.to) : '', job?.serial ?? 0)
      },
    },
    notify(n: Notice) {
      if (n.type === 'refueled' && plane) {
        const at = n.place ?? placeAt(places, plane.x, plane.z, 120)?.id
        if (at) machine.refuel(model, n.liters, at, deps.machine)
      }
      drain()
    },
    on(fn: (e: CareerEvent) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    shiftFreight() {
      if (!model.straps('shift')) return false
      drain()
      return true
    },
    // For the flight model: what's aboard, total weight and balance.
    payload(): Sheet & { totalKg: number } {
      const s = model.sheet(fuelL())
      return { ...s, totalKg: s.payloadKg }
    },
    condition: () => ({ ...model.state.plane }),
    // The airplane's damage, which the flight model flies with and changes in place. A repair
    // replaces it, so read it again each frame.
    get damage() {
      return model.state.plane.damage
    },
    // A field repair with the toolbox. Returns false when there's nothing that kind of work fixes.
    fieldRepair(work: FieldWork) {
      const done = model.fieldRepair(work)
      if (done) dirty.plane = dirty.calendar = dirty.money = true
      drain()
      return done
    },
    time() {
      const m = model.state.minutes
      return { minutes: m, day: day(m), hour: hour(m), clock: clockText(m), date: dateText(m), dark: dark(m), ...daylight(m) }
    },
    money: () => model.money,
    // The strip the work in hand sends the pilot to next (see Career.leg), for navigation.
    leg: (x?: number, z?: number) => model.leg(x, z),
    resetFlight: () => model.resetFlight(),
    snapshot(): Snapshot {
      // Saved first, so what is carried is what is stored and its owner can go on writing it.
      if (!persist()) pull()
      const parked = deps.parked?.()
      return {
        state: structuredClone({ ...model.state, parked: parked && JSON.parse(JSON.stringify(parked)) }),
        radio: radio.snapshot(),
      }
    },
    restore(s: Snapshot) {
      for (const c of Object.values(model.state.cargo)) port.remove(c.spec.id)
      for (const id of [...sites.keys()]) clearJob(id)
      for (const [k, e] of effects) (e.dispose(), effects.delete(k))
      model = new Career(places, settle(saves.migrate(structuredClone(s.state), seed)), options)
      push()
      revision++
      radio.restore(s.radio)
      sync()
      dirty = { board: true, money: true, log: true, plane: true, memory: true, calendar: true, pad: true }
    },
    save: persist,
    // Start over: a new career from a fresh seed.
    reset(newSeed = Date.now() % 100000) {
      const { stamp } = model.state // the new career takes the place of this one
      this.restore({ state: { ...saves.migrate({ version: 0, times: {} }, newSeed), stamp }, radio: [] })
      persist()
    },
    // Saving is snapshot's: another write here would leave what it carried behind.
    dispose() {
      playing = false
      letGo()
      radio.dispose()
      port.dispose()
      people.dispose()
      shack.dispose()
      release(stands)
      for (const id of [...sites.keys()]) clearJob(id)
      for (const e of effects.values()) e.dispose()
      pad?.dispose()
      door?.removeFromParent()
      listeners.clear()
    },
    callsign,
    fuelCapacity: () => deps.fuel?.capacityL ?? (model.kit.longRange ? cub.longRangeFuelL : cub.fuelL),
  }
}
export type CareerApi = ReturnType<typeof createCareer>
