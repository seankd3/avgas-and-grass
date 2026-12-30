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
import { callsign } from './cast'
import type { Conditions } from '../weather/atmosphere'
import { chatter, type Weather } from './chatter'
import { clockText, dark, dateText, daylight, day, hour } from './clock'
import { engineHealth, squawks, upgrades, workOrder } from './economy'
import type { FieldWork } from '../sim/damage'
import * as machine from './machine'
import { describe, drags, stuck, survey, type Spot } from './ground'
import { kneeboard } from './kneeboard'
import { cub, departure, type LiveLoad, type Sheet } from './loadsheet'
import { Career, type CareerEvent, type CareerState, type Sample } from './model'
import { awayLayout, homeLayout, office } from './office'
import { shopCelsius, systemsNotes } from './paper'
import { placeAt, placesFrom, type Place, type StripLike } from './places'
import { freight } from './freight'
import { cargoMesh, fuelStand, release, type Target } from './props'
import { Radio, type Ear, type Transmission } from './radio'
import { mix, rng } from './rng'
import { resurvey } from './resurvey'
import * as saves from './save'
import type { Strike } from '../voice/fx'
import type { Going } from '../sim/soft'

export type { Target } from './props'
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
  aircraft?: () => Omit<LiveLoad, 'roll'> & { wx: number; wz: number; temperatureC: number; wetness: number; going?: Going; skis?: boolean; power: number }
  fuel?: FuelPort // the flight model's tanks; the career keeps its own gauge otherwise
  machine?: machine.Machine // the live systems, whose wear the career saves (./machine)
  quiet?: () => boolean // false while the crew radio or the player is speaking
  muted?: () => boolean
  radioOut?: () => AudioNode | undefined // the game mix input for radio static and voices (own context otherwise)
  radioPowered?: () => boolean // the aircraft radio has bus power (master on); always on otherwise
  engineRunning?: () => boolean
  season?: (name?: SeasonName, lowWater?: boolean) => Season
  fixedWeather?: () => Conditions | undefined
  cloudDrift?: () => { x: number; z: number }
  weather?: () => Weather
  legs?: boolean // draw the pilot's legs under the kneeboard (default true)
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
    pad: (p: (typeof places)[number], n: number) => (p.home ? home.pad(n) : awayLayout(p).pad(n)),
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
  const radio = new Radio({ altitude: deps.altitude, quiet: deps.quiet, muted: deps.muted, output: deps.radioOut })
  const listeners = new Set<(e: CareerEvent) => void>()
  let pad: ReturnType<typeof kneeboard> | undefined
  let lastPaper = '', paperIn = 0
  let looked: { strip: Place; spots: Spot[] } | undefined, lookIn = 0 // the strip underfoot, for the load sheet
  let plane: PlaneState | undefined
  let hovered: Target | undefined
  let chatterIn = 300 // a flight opens with only the airplane to hear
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

  function handle(e: CareerEvent) {
    if (e.type === 'spawn' || e.type === 'moved' || e.type === 'remove' || e.type === 'job') revision++
    switch (e.type) {
      case 'say':
        radio.say(e)
        break
      case 'spawn':
      case 'moved':
      case 'remove':
        dirty.pad = true
        break
      case 'job':
        dirty.pad = dirty.board = true
        if (['delivered', 'failed', 'abandoned', 'weather return'].includes(e.status)) {
          dirty.memory = dirty.log = true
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

  const ray = new T.Raycaster(),
    center = new T.Vector2(0, 0),
    rayHits: T.Intersection[] = []
  const fuelTargets = fuelSpots.map((f) => ({
    spot: f.spot,
    target: { object: f.object, kind: 'fuel' as const, id: f.place, reach: 2.6 },
  }))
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
    for (const f of fuelTargets) {
      const dx = cam.x - f.spot.x,
        dz = cam.z - f.spot.z
      if (dx * dx + dz * dz < 6 ** 2) test(f.target)
    }
    return best
  }

  const nearPlane = (x: number, z: number, d: number) => !!plane && Math.hypot(plane.x - x, plane.z - z) < d
  function interact(): string | null {
    const t = hovered
    if (!t) return null
    let result: true | string = 'Nothing happens'
    switch (t.kind) {
      case 'slip':
        result = model.accept(t.id)
        break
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
          result = current.work ? 'Squawk sheet updated. Check the quote' : 'No service due'
          break
        }
        result = !current.work
          ? 'No service due'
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
        const a = [...model.state.active].reverse().find((x) => !model.cargoOf(x.job.id).some((c) => c.at === 'aboard' || c.at === 'delivered'))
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
    if (world.mode !== 'home') {
      model.advance((dt * timeScale) / 60, weatherFactor())
      const sample = planeSample(world, deps.engineRunning?.())
      model.observe(sample, (dt * timeScale) / 60)
    }
    drain()
    const next = look(world)
    if (next !== hovered) {
      hovered = next
      shack.hover(next?.object)
    }
    radio.ear = ear(world)
    radio.update()
    if (radio.ear.kind === 'cockpit' && radio.idle) {
      chatterIn -= dt
      if (chatterIn < 0) {
        const r = rng(mix(model.state.seed, 'chatter', Math.floor(model.state.minutes)))
        chatterIn = 45 + r() * 70
        const line = chatter(r, places, model.state.minutes, model.weatherAt.bind(model), recent,
          groundAt, model.leg(plane.x, plane.z))
        recent.push(line.key)
        if (recent.length > 6) recent.shift()
        radio.say({ speaker: line.speaker, text: line.text, from: line.from, urgent: false })
      }
    }
    // The squawk sheet follows the airplane on the ground: the wear it flew home with, a sump
    // drained on foot. Checked every couple of seconds, redrawn only when the notes change.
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
  push() // the machine takes the saved career's wear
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
    // The kneeboard rides on the airplane.
    attachCockpit(root: T.Object3D) {
      pad?.dispose()
      pad = kneeboard(root, deps.legs ?? true)
      pad.refresh(model, fuelL())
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
      model = new Career(places, settle(saves.migrate(structuredClone(s.state), seed)), options)
      push()
      revision++
      // Old queues can contain scripted lines even on Flight Service.
      radio.restore(s.state.version === saves.currentVersion ? s.radio : [])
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
      shack.dispose()
      release(stands)
      pad?.dispose()
      listeners.clear()
    },
    callsign,
    fuelCapacity: () => deps.fuel?.capacityL ?? (model.kit.longRange ? cub.longRangeFuelL : cub.fuelL),
  }
}
export type CareerApi = ReturnType<typeof createCareer>
