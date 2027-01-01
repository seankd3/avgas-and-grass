import { sizeDrawingBuffer } from './render/drawingBuffer'
import { discoveryNear } from './wilderness/sites'
import * as T from 'three'
import { createPipeline, defaultQuality, quality } from './render'
import { createQualityGovernor } from './render/qualityGovernor'
import { temporalAA } from './render/post/surface'
import { fsrUpscale } from './render/post/fsr'
import type { PostQuality } from './render/post'
import { createFrameClock, createGpuTimer, createPerfTelemetry } from './render/telemetry'
import { Plane, heelBrakes, neutral, step, kt, ft, rad, type Controls, type Load } from './flight'
import { altitude, bank, clamp, ecology, localPoint, runway, smooth, strips, stripsBy, worldBounds, worldReady } from './land'
import { Practice, airState, restoreAir } from './record/practice'
import { angle, course, degrees, nearestStrips, runwayHeadings } from './nav/course'
import { browserStore } from './ui/store'
import { FlightAxes } from './ui/flightAxes'
import type { Choice } from './ui/settings'
import { Search, beaconPulse } from './nav/search'
import { legEstimate } from './nav/leg'
import { createNavigation } from './nav'
import { createEffects } from './fx'
import { createTracks } from './fx/tracks'
import { Drifts } from './sim/drifts'
import { aircraft } from './aircraft'
import { cockpitState } from './cockpit/interaction'
import { createTapes, type TapeFrame } from './cockpit/tape'
import { landscape } from './world'
import { arrivals } from './env/arrival'
import { loadPlants } from './env/flora/atlas'
import { createDog } from './dog'
import { rooms } from './render/rooms'
import { castShade } from './env/shade'
import { sides } from './places/solid'
import { fires } from './fx/flame'
import { blaze } from './player/blaze'
import { createWildlife, type Env as WildlifeEnv } from './wildlife'
import { Against, collisions, standing } from './collision'
import { walkMap } from './wildlife/paths'
import { trails, trailsReady } from './wildlife/trails'
import { soundscape, type Surroundings as WildScene } from './audio/soundscape'
import { country } from './audio/country'
import { brokenStems } from './trees/broken'
import { fallenTrees } from './trees/fallen'
import { Xbox, button, controllers, easeRudder } from './gamepad'
import { bindings, prompt, type Place } from './ui/bindings'
import { comfort, comfortSettings, textSizes } from './ui/comfort'
import { createSettings } from './ui/settings'
import { listControls } from './ui/tree'
import { Sound, type AudioState } from './audio'
import type { EngineOutput } from './audio/engine'
import { configurations, createSystems, UNUSABLE_FUEL, type Start } from './systems'
import { onFoot as walkAround } from './player/onfoot'
import { waveAt } from './env/water/seaWaves'
import type { Swell } from './sim/floats'
import { chaseView } from './player/chase'
import { drainSump } from './player/sump'
import type { Exposure } from './player/survival'
import { createField } from './build'
import { orders } from './build/orders'
import { bayFloor } from './build/outfit'
import { WORKSHOP_KEY } from './build/workshop'
import { contact } from './wilderness/water'
import { hangarBay, hangarRoof, shopStations } from './places/hangar'
import type { Live } from './live'
import { presets, surfaceVisibility, type Preset, type Regional } from './weather/atmosphere'
import { cloudOrigin } from './weather/fronts'
import { ambience, type Ambience } from './weather/ambience'
import { thunder } from './weather/thunder'
import { creaky, quiet, softAudio, softSound } from './weather/softAudio'
import { muddyBoots, soil } from './fx/mud'
import { createCareer, type FuelPort } from './career'
import { tankLimit } from './career/machine'
import { saveKey } from './career/save'
import { cargoJolt } from './career/loadsheet'
import { aboard, changed } from './career/aboard'
import * as Damage from './sim/damage'
import { Jolts } from './sim/jolt'
import { DamageSound } from './audio/damage'
import { country as echoLand, snowHush } from './audio/echo'
import { depthInside, hangarRoom, roomUnder, Surroundings, type Room } from './audio/rooms'
import { snowLoadPa } from './build/machines'

// During `npm run live`, an edit to this module or anything it imports re-runs this module in
// place (see the end of the file). The renderer, controller, sound and crew radio carry over,
// and so does the game state, so play continues without a page reload.
type Carry = {
  renderer: T.WebGLRenderer
  pad: Xbox
  sound: Sound
  live: Live
  // The world and the airplane are rebuilt only when their own code changed, since building the
  // forest and terrain takes seconds. These identify which build functions made the carried ones.
  scene: T.Scene
  landscape: typeof landscape
  world: ReturnType<typeof landscape>
  collision: Awaited<ReturnType<typeof collisions>>
  aircraft: typeof aircraft
  aircraftModel: ReturnType<typeof aircraft>
  career: ReturnType<ReturnType<typeof createCareer>['snapshot']>
  forecast: string
  sky: { preset: string; next: number }
}
const carried: Partial<Carry> = import.meta.hot?.data ?? {}
const $ = (id: string) => document.getElementById(id)!
const canvas = $('view') as HTMLCanvasElement
function createRenderer() {
  const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' })
  if (!context) {
    $('loading').textContent = 'WebGL 2 unavailable. Enable hardware acceleration or try another browser.'
    throw new Error('WebGL 2 unavailable')
  }
  const renderer = new T.WebGLRenderer({
    canvas,
    context,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  return renderer
}
const renderer = carried.renderer ?? createRenderer()
const keepWorld = !!carried.scene && carried.landscape === landscape && carried.collision !== undefined
if (!keepWorld && carried.scene) release(carried.scene, carried.collision)
const scene = keepWorld ? carried.scene! : new T.Scene(),
  camera = new T.PerspectiveCamera(55, 1, 0.045, 64000)
const queryParams = new URLSearchParams(location.search)
const qualityParam = queryParams.get('quality') as keyof typeof quality | null
const postParam = queryParams.get('post') as PostQuality | null
const baseQuality = qualityParam && qualityParam in quality ? quality[qualityParam] : defaultQuality
const activeQuality =
  postParam && postParam in quality ? { ...baseQuality, post: postParam } : baseQuality
if (worldReady) {
  try {
    await Promise.all([worldReady, trailsReady])
  } catch (error) {
    $('loading').textContent = 'Could not load the simulated world. Reload to try again.'
    throw error
  }
}
if (!keepWorld) {
  try {
    await loadPlants(activeQuality.highDetailCrowns)
  } catch (error) {
    $('loading').textContent = 'Could not load the plant textures. Check the connection and reload.'
    throw error
  }
}
const world = keepWorld ? carried.world! : landscape(scene, renderer, activeQuality)
const keepAircraft = keepWorld && carried.aircraft === aircraft && !!carried.aircraftModel
if (keepWorld && !keepAircraft && carried.aircraftModel) {
  carried.aircraftModel.root.removeFromParent()
  release(carried.aircraftModel.root)
}
const aircraftModel = keepAircraft ? carried.aircraftModel! : aircraft(scene),
  p = new Plane(world.season)
const effects = createEffects(scene, aircraftModel.root, world.weather)
const tracks = createTracks(renderer, world.season, trails, new Drifts(world.obstacles), { scene, soil: world.soil })
const nav = createNavigation(aircraftModel.root)
// Engine, fuel, electrics, pitot and exterior lights. The gauges read `systems.read`, passed to
// the airplane model each frame (never hung on the plane, whose fields a code swap copies over).
const systems = createSystems({ weather: world.weather, root: aircraftModel.root, scene })
// How flights begin: engine running, or cold and dark for the full start.
let start: Start = 'running'
const { cockpitControls } = aircraftModel
cockpitControls.navigation(nav, toggleChart)
cockpitControls.connectTrim((change) => {
  p.trim = clamp(p.trim + change, -1, 1)
})
const canInteract = () => mode === 'flight' && cockpit && !modal && (!binoculars || tilt <= -0.2)
let adjustingLever = false
const pipeline = createPipeline(
  renderer,
  scene,
  aircraftModel.root,
  world.weather.sun,
  { ...activeQuality, temporal: temporalAA, fsr: fsrUpscale },
  world.prepareReflection,
  world.clouds,
)
arrivals(scene, camera, p)
// The career: jobs on the office corkboard, the kneeboard, cargo, the radio and the logbook.
// The wing tanks are owned by the on-foot module (src/player), which is created below; until then
// they read empty. The career's load sheet, fuel stands and gauge all go through this port.
let fuelPort: FuelPort | undefined
const tanks: FuelPort = {
  get capacityL() {
    return fuelPort?.capacityL ?? 0
  },
  level: () => fuelPort?.level() ?? 0,
  add: (liters: number) => fuelPort?.add(liters) ?? 0,
}
// A manual preset holds until switched back to auto. Stage locks take priority.
const requestedWeather = new URLSearchParams(location.search).get('weather')
const forecast: Preset | 'auto' =
  requestedWeather && (requestedWeather === 'auto' || Object.prototype.hasOwnProperty.call(presets, requestedWeather))
    ? (requestedWeather as Preset | 'auto')
    : 'auto'
let stageLock: StageLock | null = null
let preLockWeather: { mode: ReturnType<typeof world.weather.snapshotMode>; preset: string } | null = null
const autoWeather = () => world.weather.automatic(!!stageLock)
if (carried.forecast !== forecast) world.weather.set(forecast, carried.forecast ? 20 : 0)
/** Standing on the land or on lake ice. */
const onGround = (feet: { x: number; y: number; z: number }) => Math.abs(feet.y - contact(feet.x, feet.z, world.season()).bed) < 0.15
const career = createCareer(scene, {
  legs: false, // The articulated pilot stays with the player through the doorway.
  fuel: tanks,
  // The systems' wear: the career saves it, loads it back onto them and services them at the shop.
  machine: systems,
  aircraft: () => {
    const { wx, wz, temp } = world.weather.conditions
    const faults = p.faults
    return {
      ...p.balance, grossKg: p.mass, companionKg: p.load.passenger,
      baggageKg: onFoot.stowed().reduce((sum, item) => sum + item.kg, 0),
      wx, wz, wetness: p.surfaceWetness, going: tracks.at(p.x, p.z, false), temperatureC: temp - 0.0065 * Math.max(0, p.y),
      skis: p.skis, power: faults.power * faults.thrust, grounded: faults.seized,
    }
  },
  strips,
  altitude,
  going: (x, z, reach) => tracks.at(x, z, true, reach),
  storage: localStorage,
  // A wreck or a mauling is not somewhere to come back to.
  parked: () => (mode === 'home' || modal === 'result' || p.crash ? undefined : snapshot()),
  radioPowered: () => systems.read.busPowered,
  engineRunning: () => systems.running,
  season: world.season,
  fixedWeather: () => autoWeather() ? undefined : world.weather.conditions,
  cloudDrift: () => ({ x: world.weather.driftX, z: world.weather.driftZ }),
  // The weather the pilot is flying in: fares read it.
  weather: () => {
    const c = world.weather.conditions
    return {
      windKt: Math.hypot(c.wx, c.wz) * 1.944,
      windFromDeg: ((Math.atan2(-c.wx, c.wz) * 180) / Math.PI + 360) % 360,
      visibilityKm: c.range / 1000,
      ceilingFt: c.base * 3.281,
      temperatureC: c.temp,
    }
  },
})
career.attachCockpit(aircraftModel.root)
if (carried.career) career.restore(carried.career)
tracks.restore(career.model().state.tracks)
// Marks age by the weather over the airplane, including any the pilot slept through.
const trackAir = (minutes: number) =>
  career.model().weatherAt({ x: p.x, z: p.z, y: Math.max(0, altitude(p.x, p.z)) }, minutes).conditions
const collision = keepWorld ? carried.collision! : await collisions(world.obstacles, career.obstacles, brokenStems)
brokenStems.restore(career.model().state.brokenTrees)
scene.getObjectByName('broken trees')?.removeFromParent()
const timber = fallenTrees(scene, brokenStems, altitude, world.prototypes)
const sky = carried.sky ?? { preset: 'clear', next: 0 }
if (forecast !== 'auto') sky.preset = forecast
const windsockAir = new T.Vector3()
world.weather.stripWind = (mast) => {
  const d = Math.hypot(p.x - mast.x, p.z - mast.z)
  // The near sock and its smoke feel the same gusts as the wings. Blend
  // toward the distant valley's weather as our local air stops applying.
  const far = smooth(1000, 2000, d)
  if (far === 1) {
    const w = career.model().weatherAt(mast)
    return { x: w.windX, z: w.windZ }
  }
  const local = world.weather.windAt(mast.x, mast.y, mast.z, undefined, windsockAir)
  if (!far) return local
  const w = career.model().weatherAt(mast)
  return { x: local.x + far * (w.windX - local.x), z: local.z + far * (w.windZ - local.z) }
}
// Sample twice a second and interpolate over the next half second. Gusts
// and the aircraft's interaction with the air still run at the physics rate.
let lesson: Practice | undefined
let beforePractice: { origin: number; start: Start; air: ReturnType<typeof airState>; systems: ReturnType<typeof systems.snapshot>; read: typeof systems.read } | undefined
function weatherDirector() {
  if (lesson) return
  const now = world.weather.time
  if (!autoWeather() || now < sky.next) return
  const w = career.model().weatherAt({ x: p.x, z: p.z, y: Math.max(0, altitude(p.x, p.z)) })
  world.weather.followFront(w.conditions, !!stageLock, sky.next ? 0.5 : 0, w.altimeterInHg)
  sky.preset = w.preset
  sky.next = now + 0.5
}
if (!keepWorld) {
  const origin = cloudOrigin(career.model().state.seed, career.time().minutes)
  world.weather.driftX = origin.x
  world.weather.driftZ = origin.z
}
const overhead: Regional = (x, z, elevationM, out) => career.model().frontOver(x, z, elevationM, out)
world.weather.regional = () => autoWeather() ? overhead : undefined
weatherDirector()
// Frees GPU memory and physics for a world or model that is being replaced.
function release(root: T.Object3D, physics?: { dispose(): void }) {
  physics?.dispose()
  // Snapshot nodes first: material/geometry dispose listeners remove pooled meshes from the scene.
  const nodes: T.Object3D[] = []
  root.traverse((o) => nodes.push(o))
  const textures = new Set<T.Texture>()
  for (const o of nodes) {
    const m = o as T.Mesh
    if (m instanceof T.BatchedMesh) {
      m.dispose()
    } else {
      if (m instanceof T.InstancedMesh) m.dispose()
      m.geometry?.dispose()
    }
    for (const material of [m.material ?? []].flat()) {
      for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value)
      if (material instanceof T.ShaderMaterial) {
        for (const uniform of Object.values(material.uniforms)) {
          if (uniform?.value instanceof T.Texture) textures.add(uniform.value)
        }
      }
      material.dispose()
    }
  }
  for (const texture of textures) texture.dispose()
}
const hardware = new FlightAxes(browserStore())
const pad = carried.pad instanceof Xbox ? carried.pad : new Xbox()
let usingPad = false
if (carried.sound && !(carried.sound instanceof Sound)) (carried.sound as { stop?: () => void }).stop?.()
const sound = carried.sound instanceof Sound ? carried.sound : new Sound(),
  keys = new Set<string>()
// The crunch, scrape, rip and splash of the airplane getting hurt, as their own one-shots.
const damageSound = new DamageSound(() => {
  const ctx = sound.context,
    bus = sound.bus('environment')
  return ctx && bus ? { ctx, bus } : undefined
})
// The land's echoes and the rooms, built with the sound's context.
let surroundings: Surroundings | undefined, surroundingsOn: BaseAudioContext | undefined
const hushAt = (y: number) => {
  const c = world.weather.conditions
  return snowHush(snowLoadPa({ snow: c.snow, tempC: c.temp - 0.0065 * Math.max(0, y), y }, world.season()))
}
const listening = { ear: camera.position, right: { x: 1, z: 0 }, room: undefined as Room | undefined, inside: 0, hush: 0 }
let lookAgain = 0 // which room and how much snow, ten times a second
function hearPlace() {
  const ctx = sound.context, mix = sound.mixer
  if (ctx !== surroundingsOn) {
    surroundings?.dispose()
    surroundings = ctx && mix ? new Surroundings(ctx, mix, echoLand(hushAt)) : undefined
    surroundingsOn = ctx
    surroundings?.prepare(hangarRoom)
  }
  const at = camera.position, e = camera.matrixWorld.elements, level = Math.hypot(e[0], e[2]) || 1
  listening.right.x = e[0] / level
  listening.right.z = e[2] / level
  if (ctx && ctx.currentTime < lookAgain && ctx.currentTime > lookAgain - 1) return surroundings?.update(listening)
  lookAgain = (ctx?.currentTime ?? 0) + 0.1
  const roof = world.weather.shelters.at(at)
  listening.room = roof && roomUnder(roof)
  listening.inside = roof ? depthInside(roof, at) : 0
  listening.hush = hushAt(at.y)
  surroundings?.update(listening)
}
// Window listeners are removed when this module is swapped out.
const off: (() => void)[] = []
function on<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) {
  addEventListener(type, fn)
  off.push(() => removeEventListener(type, fn))
}
// What stands in the way of anyone on foot but the pilot, and the one walking map they share.
const solids = standing(world.obstacles, career.obstacles, aircraftModel.root, brokenStems)
const ways = walkMap({
  height: altitude, clear: solids.clear, open: solids.open,
  depth: (x, z, y) => { const w = contact(x, z, world.season(), y); return w.ice ? 0 : w.top - y },
})
off.push(
  comfortSettings.watch((c) => {
    document.documentElement.style.setProperty('--text', String(textSizes[c.text]))
    sound.levels = c
  }),
)
// Bears, moose, caribou, sheep and birds, spawned by habitat around the player.
const wildlife = createWildlife(scene, {
  altitude, obstacles: world.obstacles, sound, solids, ways, trails, kills: () => (career.model().state.kills ??= []),
  print: tracks.print,
})
// Loons, wolves, mosquitoes and the rest that are heard and not seen.
const wild = soundscape(sound, career.model().state.seed, country)
const dog = createDog(scene, aircraftModel.root, {
  season: world.season,
  blocked: collision.blocked, nearby: world.obstacles.nearby, danger: wildlife.nearestDanger, sound, standing: solids, ways,
  print: (x, z, dx, dz) => tracks.print('dog', x, z, dx, dz),
})
type Mode = 'home' | 'flight' | 'walk'
let mode: Mode = 'home',
  modal = '',
  cockpit = false,
  practice = false,
  from = 0,
  drag = false
// ── On foot (src/player): walking, guns, items, fueling, the door, climbing in and out. ──
const onFoot = await walkAround({
  scene,
  root: aircraftModel.root,
  plane: p,
  obstacles: [...world.obstacles, ...career.obstacles], // the career's office porch is solid too
  pad,
  canvas,
  camera,
  doors: aircraftModel,
  cockpitControls,
  latch: (latched) => (aircraftModel.cockpitControls.state.doorLatched = latched),
  latched: () => aircraftModel.cockpitControls.state.doorLatched,
  audio: () => sound.context,
  muted: () => sound.muted,
  walking: () => mode === 'walk' && !modal,
  board: () => {
    setMode('flight')
    cockpit = true
  },
  cabin: (inside) => (cockpit = inside),
  pause: () => pause(),
  tanks: () => systems.fuel,
  tankCapacityL: () => tankLimit(career.model().kit.longRange),
  pourTarget: (eye, dir) => field.pourTarget(eye, dir),
  // The use button falls through to field repairs with the toolbox, then to the career (slips,
  // freight, the office), when nothing of the on-foot module's is under the dot. Job freight
  // is carried and loaded on foot.
  // Before them, what the pilot has built: a switch to throw or a stove to stoke (src/build).
  use: () => tapePlayers.use() ?? field.use() ?? fieldRepair() ?? career.interact(),
  usable: () => tapePlayers.usable() || field.usable() || canFieldRepair() || !!career.hovered(),
  exposure: (feet, seated) => exposure(feet, seated),
  busy: () => field.busy(),
  floats: () => career.model().state.upgrades.includes('floats'),
  skis: () => career.model().state.upgrades.includes('skis'),
  moved: () => aircraftModel.place(p),
  snowCold: () => creaky(world.weather.conditions.temp - 0.0065 * Math.max(0, camera.position.y)),
  ground: tracks,
  tread: (feet, kg, shod) => onGround(feet) ? tracks.walk(feet.x, feet.z, kg, shod) : undefined,
  footfall: (feet, facing, kg, speed, shod) => {
    // Not on a floor, a porch or a wing.
    const water = contact(feet.x, feet.z, world.season())
    const wading = water.ice ? 0 : Math.max(0, water.top - feet.y)
    if (onGround(feet)) {
      if (shod) tracks.tramp(feet.x, feet.z, facing.x, facing.z, kg)
      else tracks.boot(feet.x, feet.z, facing.x, facing.z, kg, speed)
      muddyBoots(world.weather, tracks.at(feet.x, feet.z), tracks.walk(feet.x, feet.z, kg, shod).depth, wading)
    } else if (wading) muddyBoots(world.weather, { soak: 0, fresh: 0 }, 0, wading)
  },
  // Avgas pumped from the drums into a can is bought like any other fuel at this strip.
  fueled: (liters) => career.notify({ type: 'refueled', liters }),
  // The gascolator drain under the cowl: sumping on foot clears the systems' water.
  sump: () => drainSump(systems),
  freight: career.freight,
  weatherAt: (at) => {
    if (world.weather.shelters.at(at)) return { rain: 0, windX: 0, windZ: 0 }
    const { rain, wx, wz } = world.weather.conditions
    return { rain, windX: wx, windZ: wz }
  },
  timber: (x, z) => treesNear(x, z, 9) > 0,
  woodWet: () => world.weather.wetness,
})
pipeline.setViewModel(onFoot.viewRig)
rooms.lightAll(onFoot.viewRig)
rooms.lightAll(dog.mesh)
// Shots on foot reach the animals: each pellet is tested against them, hits are reported back,
// and the report of the gun startles nearby wildlife even on a warning shot.
onFoot.addTarget(wildlife.target)
onFoot.onHit(wildlife.onHit)
onFoot.onShot(wildlife.notifyShot)
onFoot.onShot(() => wild.hush.startle())
fuelPort = onFoot.tanks
// ── end on foot ──
function treesNear(x: number, z: number, r: number) {
  let n = 0
  for (const o of world.obstacles) if (o.w === o.d && o.w < 4.5 && o.h > 4 && Math.abs(o.x - x) < r && Math.abs(o.z - z) < r) n++
  if (!n && world.obstacles.nearby?.(new T.Vector3(x, 0, z), (o) => o.h > 4 && Math.abs(o.x - x) < r && Math.abs(o.z - z) < r)) n++
  return n
}
// ── Building in the field (src/build): real assemblies placed anywhere, staked strips, the multimeter. ──
const hangarAt = localPoint(strips[0], hangarBay.x, hangarBay.z)
const outfit = {
  model: career.model,
  plane: () => p,
  home: hangarAt,
  held: onFoot.heldFreight,
  toolbox: onFoot.hasToolbox,
  // The bay itself, or its open door: not the runway or the apron beyond it.
  inHangar: bayFloor(strips[0], hangarBay),
  hangarPose(x: number, z: number, turns: number) {
    const strip = strips[0]
    return {
      ...localPoint(strip, hangarBay.x + x, hangarBay.z + z),
      y: strip.y + hangarBay.floor,
      yaw: (turns * Math.PI) / 2 - Math.atan2(strip.sin, strip.cos),
    }
  },
}
// The settlements' walls shade the ground beyond the live shadow map. Trees have their own stamp there.
castShade('places', world.obstacles.filter((o) => o.h > 1.8 && !(o.w === o.d && o.w < 4.5 && o.h > 4)).map(sides))
const field = createField({
  outfit,
  shopAudio: () => {
    const ctx = sound.context, bus = sound.bus('environment')
    return ctx && bus ? { ctx, bus } : undefined
  },
  scene,
  camera,
  canvas,
  altitude,
  season: () => world.season(),
  conditions: () => {
    const c = world.weather.conditions
    return { temp: c.temp, wx: c.wx, wz: c.wz, rain: c.rain, snow: c.snow, cover: c.cover, sun: world.weather.clock.sun }
  },
  // Each build stands in its own weather: the regional front the airplane's weather follows, sampled where it is,
  // snowfall included, so what is built carries the snow falling on it.
  weatherAt: (at) => {
    const w = career.model().weatherAt(at)
    return { temp: w.temperatureC, wx: w.windX, wz: w.windZ, cover: w.cover, snow: w.snow }
  },
  load: () => career.field.get(),
  save: (builds, strips, persist) => career.field.set(builds, strips, persist),
  walking: () => mode === 'walk' && !modal,
  feet: () => onFoot.feet(),
  yaw: () => onFoot.yaw(),
  solids: (list) => (onFoot.solids(list), solids.setParts(list)),
  built: (list) => {
    ;(collision as { setBuilt?: (l: typeof list) => void }).setBuilt?.(list)
    castShade('builds', list.map(sides))
  },
  stakes: (list) => nav.stakes(list),
  // Standing trees: the forest's stems are obstacles, as are the streamed stands near the camera.
  timber: treesNear,
  keepClear: () => world.sites.map((s) => ({ x: s.x, z: s.z, radius: s.radius, name: s.name })),
  // The Vehicle Workshop's named drawings can be built here, and a build saved back to it (K).
  workshop: { read: () => localStorage.getItem(WORKSHOP_KEY), write: (text) => localStorage.setItem(WORKSHOP_KEY, text) },
})
// The cassette players (src/cockpit/tape.ts): one on the dash, one on the hangar workbench.
const [, benchX, benchZ] = shopStations.find(([id]) => id === 'workbench')!
const benchTop = outfit.hangarPose(benchX + 0.12, benchZ - 0.05, 0)
const tapePlayers = createTapes({
  aircraft: aircraftModel.root, scene, controls: cockpitControls, sound,
  bench: { ...benchTop, y: benchTop.y + 0.92 },
  indoors: (at) => world.weather.shelters.at(at)?.kind === 'hangar',
})
const tapeFrame: TapeFrame = { run: false, seated: false, door: 0, volts: 0, camera }
// A drawing saved in the Workshop in another tab is in the build list at once.
on('storage', (e) => (e.key === WORKSHOP_KEY || e.key === null) && field.restock())
// What the pilot's body is exposed to (src/player/survival.ts): the Cub's cabin when seated, a
// built shelter's air, the hangar, or the open weather; water to wade in; radiant heat from stoves
// and heaters that are really burning and powered. Falling rain asks the same roofs.
const { shelters } = world.weather
shelters.fixed = [
  hangarRoof(strips[0]),
  ...career.obstacles.map(o => ({ kind: 'cabin' as const, x: o.x, z: o.z, yaw: 0, halfX: o.w / 2, halfZ: o.d / 2, floor: o.y - 0.3, top: o.y + o.h })),
]
shelters.built = field.roofs
const peal = thunder(world.weather.lightning)
// Blowing snow, and what the wheels are rolling through.
const softBeds = softAudio(), softLevels = quiet()
const chest = new T.Vector3()
// The roof over someone standing at `feet`, shared by the body and the ears.
// Leaves `chest` at their chest.
function cover(feet: T.Vector3) {
  chest.set(feet.x, feet.y + 1.1, feet.z)
  return shelters.at(chest)
}
function exposure(feet: T.Vector3, seated: boolean): Omit<Exposure, 'activity'> {
  const c = world.weather.conditions
  const y = seated ? p.y : feet.y
  const air = c.temp - 0.0065 * Math.max(0, y)
  const water = 3 // glacial meltwater
  if (seated) {
    // Out of the wind and wet; the exhaust-shroud heater warms the cabin once the engine is warm.
    return { airTempC: air + 3 + 26 * systems.read.defrost, windMs: 0.3, rain: 0, snow: 0, immersion: 0, waterTempC: water, radiantWm2: 0 }
  }
  const roof = cover(feet)
  const radiant = Math.min(1500, field.radiantAt(chest) + onFoot.fireHeatAt(chest))
  const w = contact(feet.x, feet.z, world.season(), altitude(feet.x, feet.z))
  const immersion = w.ice ? 0 : clamp((w.top - feet.y) / 1.7)
  if (roof?.airTempC !== undefined)
    return { airTempC: roof.airTempC, windMs: 0, rain: 0, snow: 0, immersion, waterTempC: water, radiantWm2: radiant }
  if (roof) return { airTempC: air + 2, windMs: 0.4, rain: 0, snow: 0, immersion: 0, waterTempC: water, radiantWm2: radiant }
  const sun = 1000 * Math.max(0, world.weather.clock.sun.y) * (1 - 0.75 * Math.min(1, c.cover))
  return { airTempC: air, windMs: Math.hypot(c.wx, c.wz), rain: c.rain, snow: c.snow, immersion, waterTempC: water, radiantWm2: radiant + 0.35 * sun }
}
// Frost creeping in at the edge of sight, only when the pilot is dangerously cold.
const frost =
  document.getElementById('frost') ??
  Object.assign(document.body.appendChild(document.createElement('div')), { id: 'frost' })
frost.style.cssText =
  'position:absolute;inset:0;pointer-events:none;z-index:2;opacity:0;' +
  'background:radial-gradient(ellipse 78% 74% at 50% 50%, transparent 58%, rgba(214,232,244,0.22) 80%, rgba(236,246,252,0.55) 100%);'
let frostShown = -1
let lens = 84 // cockpit field of view in degrees; the mouse wheel changes it
let spot = 1 // eased magnification, 1 to 1.3 while the binoculars are up: mostly a terrain lock, barely a zoom
let binoculars = false // right stick click or Z raises and lowers them
// A small center dot marks where you're looking: the only gameplay mark on screen.
const dot =
  document.getElementById('aim') ??
  Object.assign(document.body.appendChild(document.createElement('div')), { id: 'aim' })
dot.style.cssText =
  'position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px 0 0 -2.5px;border-radius:50%;' +
  'background:rgba(255,248,230,0.75);box-shadow:0 0 0 1px rgba(0,0,0,0.35);pointer-events:none;z-index:2;'
// Under it, on foot, a few words for what A does with the thing under the dot, or why it can't.
const hint =
  document.getElementById('aim-hint') ??
  Object.assign(document.body.appendChild(document.createElement('div')), { id: 'aim-hint' })
hint.style.cssText =
  'position:absolute;left:50%;top:calc(50% + 16px);transform:translateX(-50%);width:max-content;max-width:min(90vw,60em);text-align:center;overflow-wrap:anywhere;pointer-events:none;' +
  'z-index:2;font:500 calc(13px * var(--text, 1))/1.4 var(--mono, monospace);color:rgba(255,248,230,0.82);text-shadow:0 1px 2px #000,0 0 6px #000;'
// A subtle dark vignette while the binoculars are up, like squinting through them.
const glasses =
  document.getElementById('binoculars') ??
  Object.assign(document.body.appendChild(document.createElement('div')), { id: 'binoculars' })
glasses.style.cssText =
  'position:absolute;inset:0;pointer-events:none;z-index:2;opacity:0;' +
  'background:radial-gradient(ellipse 72% 78% at 50% 50%, transparent 66%, rgba(2,3,4,0.28) 86%, rgba(2,3,4,0.5) 100%);'
// Y with D-pad → brings the head back to straight ahead over a moment, rather than in one frame.
let recentre: { orbit: number; tilt: number; t: number } | undefined
let tilt = 0,
  orbit = 0,
  zoom = 1
const temp = new T.Vector3()
// `npm run live` adds the crew radio, which sends spoken notes with this snapshot of play.
const radio = import.meta.env.VITE_LIVE ? (await import('./live')).Live : undefined
if (carried.live && !(radio && carried.live instanceof radio))
  (carried.live as { dispose?: () => void }).dispose?.()
const live = radio && (carried.live instanceof radio ? carried.live : new radio(canvas, onFoot))
// Lightning crackles on every radio that is on and near enough.
world.weather.lightning.onStrike = (s) => {
  live?.radio.strike(s, sound.context, sound.bus('effects'))
}
// Records the flight path and view to .live/tracks for the evolution video (tools/evolution).
const recorder = import.meta.env.VITE_LIVE
  ? (await import('./record/recorder')).track(() => ({
      p,
      mode,
      modal,
      cockpit,
      orbit,
      tilt,
      lens,
      binoculars,
    }))
  : undefined
if (live)
  live.state = () => ({
    mode,
    view: cockpit ? 'cockpit' : 'chase',
    route: practice ? 'landing practice' : strips[from].name + ' → ' + p.target.name,
    dialog: modal && $('heading').textContent,
    airspeedKt: Math.round(p.speed * kt),
    heightFt: Math.round(Math.max(0, p.agl) * ft),
    verticalFtS: Math.round(p.vy * ft),
    powerPct: Math.round(p.throttle * 100),
    rpm: Math.round(systems.rpm),
    engine: systems.running ? 'running' : systems.read.cranking ? 'cranking' : 'stopped',
    fuelL: [systems.read.fuelLeft, systems.read.fuelRight].map(Math.round),
    batteryPct: Math.round(systems.read.battery * 100),
    switches: { ...cockpitControls.state },
    headingDeg: Math.round((360 + ((p.heading / rad) % 360)) % 360),
    pitchDeg: Math.round(p.pitch / rad),
    bankDeg: Math.round(p.bank / rad),
    ground: p.ground,
    wheels: p.footing,
    crash: p.crash,
    damage: Object.fromEntries(Object.entries(p.damage.parts).filter(([, v]) => v > 0.01).map(([k, v]) => [k, Math.round(v * 100) / 100])),
    distanceM: Math.round(p.distance),
    position: [p.x, p.y, p.z].map(Math.round),
    tip: $('tip').textContent,
    onFoot: mode === 'walk' ? onFoot.describe() : undefined,
    input: usingPad ? 'xbox' : 'keyboard',
    binoculars,
    locked: !!lock,
    lockTried,
    lockBlocker,
    fps: Math.round(fps),
    renderScale: Math.round(scale * 100) / 100,
    cpuMs: Math.round(cpuMs * 10) / 10,
    gpuMs: Math.round(gpuMs * 10) / 10,
    gpu,
  })
const axis = (positive: string, negative: string) => Number(keys.has(positive)) - Number(keys.has(negative))
let frozen = false
// The canvas always presents at the display's native resolution (the player plays at 4K and
// won't accept less). Only the world pass scales, and only on GPU-timer evidence.
let scale = 1
const qualityGovernor = createQualityGovernor((nextScale) => {
  scale = nextScale
  pipeline.resize(scale)
})
const detailedPerf = !!live || new URLSearchParams(location.search).has('perf')
const gpuTimer = createGpuTimer(renderer, detailedPerf)
const perfTelemetry = createPerfTelemetry()
let gpuMs = 0
let lastGpuSampleMs = 0
let pendingGovernorDtMs = 0
type StageLock = {
  scale?: number
  hour?: number
  preset?: Preset
  fixedDt?: number
  gaze?: readonly [number, number, number]
  holdPlane?: (plane: Plane) => void
  afterCamera?: (cam: T.PerspectiveCamera) => void
}
const stageGpu: number[] = []
const stageCpu: number[] = []
let stageRecording = false

function timedRender() {
  const sample = gpuTimer.poll()
  if (sample) {
    lastGpuSampleMs = sample.totalMs
    gpuMs += (sample.totalMs - gpuMs) * 0.2
    perfTelemetry.recordGpu(sample)
    if (stageRecording) stageGpu.push(sample.totalMs)
  }
  const active = gpuTimer.beginFrame()
  try {
    pipeline.render(camera, mode === 'flight' && cockpit, active ? gpuTimer.phase : undefined)
  } finally {
    if (active) gpuTimer.endFrame()
  }
}
function adaptResolution(dt: number) {
  if (stageLock?.scale !== undefined) return
  if (!gpuTimer.supported) return
  pendingGovernorDtMs += dt * 1000
  if (lastGpuSampleMs <= 0) return
  qualityGovernor.observe(lastGpuSampleMs, pendingGovernorDtMs)
  lastGpuSampleMs = 0
  pendingGovernorDtMs = 0
}
function resize() {
  frozen = false
  sizeDrawingBuffer(renderer, innerWidth, innerHeight, devicePixelRatio)
  pipeline.resize(scale)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
on('resize', resize)
function visible(id: string, show: boolean) {
  $(id).hidden = !show
}
// Knocks on their way to the player: the airplane struck, freight breaking loose.
const jolts = new Jolts()
const campfires = blaze(scene, (x, y, z, out) => world.weather.windAt(x, y, z, undefined, out))
let interpolate = false,
  lag = 0
function setMode(next: Mode) {
  jolts.clear()
  hardware.releaseThrottle()
  if (next === 'home') search = undefined
  world.resetReadiness?.()
  frozen = false
  interpolate = false
  lag = 0
  mode = next
  modal = ''
  keys.clear()
  drag = false
  zoom = 1
  tilt = orbit = 0
  recentre = undefined
  visible('overlay', false)
  visible('home', mode === 'home')
  // No 2D gameplay HUD: the cockpit's own instruments, placards and the world carry everything.
  visible('hud', false)
  visible('crosshair', mode === 'walk')
  visible('instruments', mode === 'flight')
  visible('bearing', mode === 'flight')
  $('tire').textContent = p.footing
  selectButton()
  if (next !== 'home') sound.start()
}
// The menu footer: the career's local time and the weather outside.
const skyNames: Record<string, string> = { clear: 'CLEAR', overcast: 'OVERCAST', drizzle: 'DRIZZLE', rain: 'RAIN', snow: 'SNOW', freezingFog: 'FREEZING FOG' }
let footerText = ''
function footer() {
  const m = Math.floor(career.time().minutes % 1440)
  const text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}\u00a0·\u00a0${skyNames[sky.preset] ?? sky.preset.toUpperCase()}`
  const el = document.getElementById('when')
  if (el && text !== footerText) el.textContent = footerText = text
}
function endLesson() {
  if (!beforePractice) return
  career.leave()
  restoreAir(world.weather, beforePractice.air)
  systems.restore(beforePractice.systems)
  Object.assign(systems.read, beforePractice.read)
  p.damage = career.damage
  start = beforePractice.start
  footRudder = 0
  loaded = undefined
  beforePractice = lesson = undefined
  practice = false
}
function beginLesson() {
  const shifted = () => Object.values(career.model().state.cargo).filter(c => c.at === 'aboard' && c.shifted).map(c => c.spec.id)
  lesson = new Practice(p, systems, world.weather, cockpitControls.state, shifted, browserStore())
}
function home() {
  // The workshop opens from the title, where pagehide skips the inactive career.
  if (lesson) endLesson()
  else {
    if (mode !== 'home') field.flush()
    career.leave()
  }
  career.catchUp()
  onFoot.body.reset()
  effects.reset()
  world.weather.resetAircraft()
  career.resetFlight()
  p.floats &&= career.model().state.upgrades.includes('floats') // another career's airplane may have none
  p.skis &&= career.model().state.upgrades.includes('skis')
  p.reset()
  aircraftModel.place(p)
  dog.reset()
  syncLoad()
  cockpit = false
  practice = false
  from = 0
  setMode('home')
  title()
  const news = career.news()
  if (strayed) news.push(`N72AK could not be set down where you left it. It is parked at ${strips[0].name}.`)
  strayed = false
  if (news.length)
    dialog('notice', 'Spruce Creek Air Service', 'Before you fly',
      news.map((line) => '<p>' + line.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>').join(''), [['Understood', resume]])
}
function title() {
  visible('resume', !!career.model().state.parked)
}
// Without its detailed land a place would not match what was left there.
const comeTo = (s?: Snapshot) => s && world.settle(s.plane).catch(console.error)
// Pick up the career where it was left: the airplane, the pilot, the hour and the weather.
async function carryOn() {
  career.catchUp(true)
  await comeTo(career.model().state.parked as Snapshot | undefined)
  if (!goOn()) return home()
  career.play()
  if (!p.ground) pause()
}
function resetSystems(how: Start, ensureFuel = false) {
  const savedCharge = systems.electrics.charge
  const savedFuel = { left: systems.fuel.left, right: systems.fuel.right, bowl: systems.fuel.bowl }
  systems.reset(how, p)
  if (Number.isFinite(savedCharge)) systems.electrics.charge = Math.min(systems.electrics.charge, savedCharge)
  if (Number.isFinite(savedFuel.left) && Number.isFinite(savedFuel.right)) {
    if (ensureFuel && savedFuel.left + savedFuel.right < 15) {
      systems.fuel.left = Math.max(savedFuel.left, 7.5)
      systems.fuel.right = Math.max(savedFuel.right, 7.5)
    } else {
      systems.fuel.left = savedFuel.left
      systems.fuel.right = savedFuel.right
      if (
        savedFuel.left <= UNUSABLE_FUEL &&
        savedFuel.right <= UNUSABLE_FUEL &&
        Number.isFinite(savedFuel.bowl)
      ) {
        systems.fuel.bowl = Math.min(systems.fuel.bowl, savedFuel.bowl)
      }
    }
  }
  systems.read.fuelLeft = systems.fuel.left
  systems.read.fuelRight = systems.fuel.right
  syncLoad()
}
function launch(origin = 0, approach = false, how = start) {
  if (lesson && approach) return restoreApproach()
  if (lesson) endLesson()
  search = undefined
  if (approach) {
    career.practice()
    beforePractice = { origin, start, air: airState(world.weather), systems: systems.snapshot(), read: structuredClone(systems.read) }
    p.damage = career.damage
    p.flaps = footRudder = 0
    const w = career.model().weatherAt(strips[p.floats || origin !== 0 ? 0 : 1])
    world.weather.followFront(w.conditions, !!stageLock, 0, w.altimeterInHg)
  } else career.play()
  resting = undefined
  onFoot.body.reset()
  from = strips[origin] ? origin : 0
  practice = approach
  // A landing approach always begins with the engine running.
  start = approach ? 'running' : how
  effects.reset()
  world.weather.resetAircraft()
  career.resetFlight()
  p.reset(from, practice)
  dog.reset()
  Object.assign(cockpitControls.state, cockpitState(), configurations[start])
  resetSystems(start, approach)
  if (approach) beginLesson()
  nav.setJob(from, p.destination)
  // The game is flown from the pilot's seat. C toggles chase view. Y stows the GPS.
  cockpit = true
  setMode('flight')
}
// On foot (src/player): climb out of the seat, or start the walk beside the aircraft.
function walk() {
  if (!p.parked) return
  if (lesson) return pause()
  const seated = mode === 'flight' && cockpit
  setMode('walk')
  onFoot.exit(seated ? camera : undefined)
}
function startWalk() {
  home()
  career.play()
  // Walking up to the airplane, it is parked cold and dark: switches off, engine cold.
  start = 'cold'
  Object.assign(cockpitControls.state, cockpitState(), configurations.cold)
  resetSystems('cold')
  setMode('walk')
  onFoot.spawn()
}
function resume() {
  modal = ''
  visible('overlay', false)
  keys.clear()
  selectButton()
}
function dialog(
  name: string,
  subtitle: string,
  title: string,
  detail: string,
  choices: [string, () => void][],
  at = 0, // the choice to select, or -1 for none
) {
  modal = name
  if ((name === 'orders' || name === 'flight-page' || name === 'pause') && document.pointerLockElement === canvas) document.exitPointerLock()
  $('overlay').classList.toggle('manual', name === 'help')
  $('overlay').classList.toggle('orders', name === 'orders' || name === 'settings' || name === 'flight-page' || (name === 'pause' && !!lesson))
  keys.clear()
  drag = false
  visible('overlay', true)
  $('eyebrow').textContent = subtitle
  $('heading').textContent = title
  if (name === 'orders' || name === 'settings' || name === 'report' || name === 'flight-page') $('detail').textContent = detail
  else $('detail').innerHTML = detail
  $('options').replaceChildren(
    ...choices.map(([caption, action], i) => {
      const el = document.createElement('button')
      el.className = i === 0 ? 'primary' : 'secondary'
      el.textContent = caption
      el.onclick = action
      return el
    }),
  )
  // A hidden article has no scroll box. Reset it after showing the new contents.
  $('overlay').querySelector('article')!.scrollTop = 0
  selectButton(0, at)
  // A page that comes back to one of its choices keeps the keyboard there too.
  if (name === 'settings' && !usingPad && at >= 0) $('options').querySelectorAll('button')[at]?.focus()
}
let backToPause = false
function dismiss() {
  if ((modal === 'orders' || modal === 'settings' || modal === 'flight-page') && pageBack) return pageBack()
  const paused = modal === 'help' && backToPause
  resume()
  if (paused) pause()
}
function help() {
  // Each action by the player's own keys and buttons, flying (f, fx) and on foot (w, wx).
  const named = (device: 'keys' | 'pad', at: Place) => (...slots: string[]) =>
    slots.map((s) => bindings.name(device, at, s).replace('<', '&lt;')).join(' / ')
  const f = named('keys', 'flight'), fx = named('pad', 'flight'), w = named('keys', 'foot'), wx = named('pad', 'foot')
  backToPause = modal === 'pause'
  dialog(
    'help',
    'Flight manual  /  N72AK',
    'Controls',
    [
      ['Action', 'Keyboard', 'Xbox'],
      ['Throttle up / down', f('KeyW', 'KeyS'), fx('rt', 'lt')],
      ['Nose up / down', f('ArrowDown', 'ArrowUp'), 'Left stick ↓ / ↑'],
      ['Bank or steer', f('KeyA', 'KeyD') + ' or ' + f('ArrowLeft', 'ArrowRight'), 'Left stick ← / →'],
      ['Rudder: tap to nudge, hold for full', f('KeyQ', 'KeyE'), fx('lb', 'rb')],
      ['Brakes (with rudder, more on that side)', f('Space'), fx('a')],
      ['Flaps down / up a notch', f('Period', 'Comma'), fx('right', 'left')],
      ['Trim nose down / up', f('BracketLeft', 'BracketRight'), fx('up', 'down')],
      ['Look around', 'Drag mouse', 'Right stick'],
      ['Recentre the view', '—', 'Hold ' + fx('y') + ' + ' + fx('right')],
      ['Binoculars', f('KeyZ'), fx('rightStick')],
      ['Cockpit / chase', f('KeyC'), '—'],
      ['Stow / mount GPS', '—', 'Tap ' + fx('y')],
      ['Chase zoom', 'Wheel', '—'],
      ['Climb out', f('KeyF'), fx('x') + ', or ' + fx('a') + ' on the door'],
      ['On foot: walk / sprint', ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((k) => w(k)).join(' ') + ' / ' + w('ShiftLeft'), 'Left stick / ' + wx('leftStick')],
      ['Use what the dot is on', w('KeyE'), wx('a')],
      ['Jump / crouch', w('Space', 'KeyC'), wx('lb', 'b')],
      ['Aim / fire', 'Right / left mouse', wx('lt', 'rt')],
      ['Dig, lay a board or push (empty hands)', 'Left mouse', wx('rt')],
      ['Reload or pour / drop', w('KeyR', 'KeyQ'), wx('x', 'down')],
      ['Switch what you hold', w('Digit1') + ', ' + w('Digit2') + ', ' + w('Digit3'), wx('y')],
      ['On foot: field workshop', w('KeyO'), 'Menu → Field workshop'],
      ['On foot: build / multimeter', w('KeyV', 'KeyM'), 'Tap / hold ' + wx('right')],
      ['Building: put down / turn', 'Click or ' + w('Enter') + ' / ' + w('KeyQ') + ' ' + w('KeyE'), wx('a') + ' or ' + wx('rt') + ' / ' + wx('lb') + ' ' + wx('rb')],
      ['Building: previous / next thing', w('BracketLeft', 'BracketRight'), wx('lt', 'y')],
      ['Building: stake strip / take down', w('KeyX', 'Backspace'), wx('x', 'down')],
      ['Building: save build to Workshop', w('KeyK'), '—'],
      ['Pause / restart', 'Esc / ' + f('KeyR'), 'Menu → Restart'],
      ['Raise / lower chart', f('KeyK'), fx('b')],
      ['Work the control under the dot', f('Enter') + ' / click', fx('a') + ' or ' + fx('leftStick')],
      ['Starter (key held on START)', 'Hold ' + f('Enter') + ' on the key', 'Hold ' + fx('a') + ' on the key'],
      ['Prime one stroke', f('Enter') + ' to pull, again to push', fx('a') + ' to pull, ' + fx('a') + ' to push'],
      ['Flap lever by hand: down / up', 'Tap / hold ' + f('Enter'), 'Tap / hold ' + fx('a')],
      ['Mixture / friction', 'Tap ' + f('Enter'), 'Hold ' + fx('leftStick') + ' + left stick ↑ / ↓'],
      ['GPS page', f('KeyG'), fx('a') + ' on PAGE'],
      ['Next waypoint', f('KeyN'), fx('a') + ' on WPT'],
      ['Plot / erase job', f('KeyP'), fx('a') + ' on ENT / raised chart'],
      ['Weather at GPS waypoint', f('KeyJ'), 'Menu → Flight service'],
      ['Parked: hold / divert freight for waypoint', 'Shift + ' + f('KeyJ'), 'Menu → Flight service'],
      ['At origin: return waypoint freight', 'Shift + ' + f('KeyU'), 'Menu → Flight service'],
      ['Controls', f('KeyH'), fx('view')],
    ]
      .map(([action, key, xbox]) => '<p><span>' + action + '</span><b>' + key + '</b><b>' + xbox + '</b></p>')
      .join(''),
    [['Back', dismiss]],
  )
}
// Where B or Escape goes from the work order or settings page on show: one page up, or out from the
// first page.
let pageBack: (() => void) | undefined
const settings = createSettings(
  (title, detail, choices, back, at) => {
    dialog('settings', 'Spruce Creek Air Service', title, detail, choices, at)
    pageBack = back
  },
  () => {
    resume()
    if (backToPause) pause()
  },
  bindings,
  comfortSettings,
  hardware,
)
function openSettings() {
  backToPause = modal === 'pause'
  settings.open()
}
function workOrders() {
  orders(
    field,
    outfit,
    (title, detail, choices, back) => {
      dialog('orders', 'Workshop  /  Work orders', title, detail, choices)
      pageBack = back
    },
    resume,
  )
}
// All practice controls live in the existing pause menu. No new in-flight overlay.
function page(title: string, text: string, choices: Choice[], back: () => void) {
  dialog('flight-page', 'N72AK  /  ' + p.footing, title, text, choices)
  pageBack = back
}
function backToFlightMenu() {
  if (lesson && p.crash) return practiceResult()
  resume()
  pause()
}
function flightService(action: 'report' | 'hold' | 'return', back = resume) {
  const report = career.flightService(nav.waypoint(), action)
  const title = action === 'report' ? 'Weather' : 'Freight'
  // The direct radio shortcut stays silent without power.
  if (back === resume) {
    if (report) dialog('report', 'N72AK', title, report, [['Back', resume]])
    return
  }
  page(title, report ?? 'Check radio power and the selected waypoint.', [['Back', back]], back)
}
let search: Search | undefined
function remainingFuel() {
  return Math.max(0, systems.fuel.left - UNUSABLE_FUEL) + Math.max(0, systems.fuel.right - UNUSABLE_FUEL)
}
function searchMenu(note = '') {
  const choices: Choice[] = []
  const station = strips[nav.waypoint()]
  const active = search
  let message = 'Choose a practice beacon at a historic wreck. No marker or prize. The exercise ends when you leave this flight. The logbook still requires a visit on foot.'
  if (!active) {
    for (const site of world.sites) {
      if (site.kind === 'survey') continue
      const label = site.kind === 'woods' ? 'Forest' : site.kind === 'lake' ? 'Lake shore' : 'River bank'
      choices.push([label, () => { search = new Search(site, altitude); searchMenu() }])
    }
  } else {
    message = active.status(p, systems.read.busPowered)
    if (active.acquired && !active.reported) choices.push(['Report to ' + station.name, () => {
      const sent = active.report(p, station, systems.read.busPowered)
      searchMenu(sent ? '' : 'No reply. Check power, distance and terrain.')
    }])
    if (!active.reported) choices.push(['Continue flying', resume])
    choices.push([active.reported ? 'Finish' : 'End exercise', () => { search = undefined; dispatchMenu() }])
  }
  const light = world.weather.clock.sun.y > 0 ? 'Daylight' : 'Dark'
  const stats = light + ' · ' + remainingFuel().toFixed(1) + ' L usable · ' + systems.read.fuelFlow.toFixed(1) + ' L/h'
  page('Beacon search', [note, message, stats].filter(Boolean).join('\n'), [...choices, ['Back', dispatchMenu]], dispatchMenu)
}
function listenForBeacon(dt: number) {
  if (!search || search.reported || lesson || mode !== 'flight' || modal) return
  const w = world.weather
  const sight = surfaceVisibility(w.conditions, p.x, p.y, p.z, w.driftX, w.driftZ)
  const pulse = search.advance(dt, p, systems.read.busPowered, w.clock.sun.y > 0, sight.visibility)
  if (!pulse || sound.muted) return
  const bus = sound.bus('effects')
  if (sound.context && bus) beaconPulse(sound.context, bus, pulse)
}
function dispatchMenu() {
  const index = nav.waypoint(), target = strips[index]
  const { distance, bearing } = course(p, target)
  const planned = `${target.name} · ${distance.toFixed(1)} NM · ${angle(bearing)}. ${target.length} m ${target.surface}. ${runwayHeadings(target)}.`
  const leg = legEstimate(p, target, world.weather.wind, remainingFuel(), systems.read.fuelFlow, altitude)
  let estimate = 'Highest terrain sample ' + Math.round(leg.high * ft) + ' ft MSL.'
  if ('blocked' in leg) estimate += ' Wind exceeds the speed available for this course.'
  if ('minutes' in leg && leg.minutes !== undefined) {
    estimate += ' At current airspeed and wind, ' + leg.minutes.toFixed(1) + ' min.'
    if (leg.remaining !== undefined) estimate += ' At current burn, ' + Math.abs(leg.remaining).toFixed(1) +
      (leg.remaining < 0 ? ' L short.' : ' L usable on arrival.')
  }
  const choices: Choice[] = [
    ['Weather report', () => flightService('report', dispatchMenu)],
    ['Nearest strips', nearestMenu],
    ['Next waypoint', () => { nav.nextWaypoint(); dispatchMenu() }],
  ]
  if (!lesson) choices.push(['Beacon search', () => searchMenu()])
  if (!lesson && p.parked) choices.push(
    ['Hold or divert freight', () => flightService('hold', dispatchMenu)],
    ['Return freight', () => flightService('return', dispatchMenu)],
  )
  page('Flight service', planned + '\n' + estimate, [...choices, ['Back', backToFlightMenu]], backToFlightMenu)
}
function nearestMenu() {
  const choices: Choice[] = nearestStrips(p, strips, 6).map(({ field, bearing, distance }) =>
    [`${field.name} · ${angle(bearing)} · ${distance.toFixed(1)} NM`, () => {
      nav.setWaypoint(strips.indexOf(field))
      dispatchMenu()
    }])
  page('Nearest strips', 'Choose a GPS waypoint. Check the wind and surface before diverting.',
    [...choices, ['Back', dispatchMenu]], dispatchMenu)
}

function restoreApproach(mark?: Parameters<Practice['rewind']>[0]) {
  if (!lesson || !beforePractice) return
  from = beforePractice.origin
  const state = lesson.rewind(mark)
  footRudder = state.rudder
  career.model().state.plane.damage = p.damage
  for (const c of Object.values(career.model().state.cargo))
    if (c.at === 'aboard' && c.secured === false) c.shifted = state.shifted.includes(c.spec.id)
  loaded = p.load
  against.stops(false)
  injured = wreckRest = wreckTime = darkening = 0
  blackout.style.opacity = '0'
  effects.reset()
  onFoot.body.reset()
  practice = true
  aircraftModel.place(p)
  nav.setJob(from, p.destination)
  setMode('flight')
}
function rewindMenu() {
  if (!lesson) return
  const choices: Choice[] = [...lesson.choices()].map(([age, mark]) =>
    [`Back ${age} seconds`, () => restoreApproach(mark)])
  page('Refly approach', 'Resume in the air with the original fuel, damage, controls and gusts. Later flight data will be replaced.',
    [...choices, ['From the start', () => restoreApproach()], ['Back', backToFlightMenu]], backToFlightMenu)
}
function historyMenu(index = 0) {
  const entries = lesson?.history() ?? []
  const choices: Choice[] = []
  if (index + 1 < entries.length) choices.push(['Older landing', () => historyMenu(index + 1)])
  if (index > 0) choices.push(['Newer landing', () => historyMenu(index - 1)])
  page('Practice log', entries[index] ?? 'Your last 20 practice landings will appear here on this device.',
    [...choices, ['Back', backToFlightMenu]], backToFlightMenu)
}
function reviewMenu(index?: number, focus = 0) {
  const sample = lesson?.review(index)
  if (!sample) return page('Flight review', 'Fly for a moment to start recording.', [['Back', backToFlightMenu]], backToFlightMenu)
  const { at, touch, last, text } = sample
  const buttons: Choice[] = [
    ['Earlier · 5 seconds', () => reviewMenu(at - 50, 0)],
    ['Earlier · 0.5 seconds', () => reviewMenu(at - 5, 1)],
    ['Later · 0.5 seconds', () => reviewMenu(at + 5, 2)],
    ['Later · 5 seconds', () => reviewMenu(at + 50, 3)],
    ['Latest', () => reviewMenu(last, 4)],
  ]
  if (touch >= 0) buttons.push(['Touchdown', () => reviewMenu(touch, 5)])
  dialog('flight-page', 'N72AK  /  Recorder', 'Flight review', text, [...buttons, ['Back', backToFlightMenu]], focus)
  pageBack = backToFlightMenu
}
function exportApproach() {
  if (!lesson) return
  const a = document.createElement('a')
  a.download = 'N72AK-approach.json'
  a.href = URL.createObjectURL(new Blob([lesson.export()], { type: 'application/json' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function practiceChoices(): Choice[] {
  return [
    ['Refly approach', rewindMenu],
    ['Set up a final', () => practiceSetup()],
    ['Flight review', () => reviewMenu()],
    ['Practice log', () => historyMenu()],
    ['Export flight data', exportApproach],
  ]
}
function practiceResult() {
  if (!lesson) return
  lesson.record()
  page(p.crash, lesson.detail(), [...practiceChoices(), ['Main menu', home]], home)
}
function practiceSetup(field = lesson?.destination ?? p.destination, reverse = false, preset?: Preset, deadStick = false) {
  if (!lesson || !beforePractice) return
  const { air } = beforePractice
  const s = strips[field]
  if (s.oneWay) reverse = false
  const choices: Choice[] = [['Begin approach', () => {
    restoreApproach()
    restoreAir(world.weather, air)
    if (preset) world.weather.set(preset, 0)
    else {
      world.weather.set('auto', 0)
      const w = career.model().weatherAt(p.floats ? strips[0] : s)
      world.weather.followFront(w.conditions, false, 0, w.altimeterInHg)
    }
    world.weather.resetAircraft()
    p.flaps = 0
    p.reset(from, true, { field, reverse })
    Object.assign(cockpitControls.state, cockpitState(), configurations.running)
    resetSystems('running', true)
    if (deadStick) cockpitControls.state.mags = 'OFF'
    nav.setJob(from, field)
    aircraftModel.place(p)
    beginLesson()
  }]]
  if (!p.floats) {
    choices.push(['Next strip', () => practiceSetup((field + 1) % strips.length, false, preset, deadStick)])
    if (!s.oneWay) choices.push(['Opposite end', () => practiceSetup(field, !reverse, preset, deadStick)])
  }
  const presetsList = Object.keys(presets) as Preset[]
  choices.push(['Change weather', () => practiceSetup(field, reverse, preset ? presetsList[presetsList.indexOf(preset) + 1] : presetsList[0], deadStick)],
    [deadStick ? 'Restore engine' : 'Cut ignition', () => practiceSetup(field, reverse, preset, !deadStick)], ['Back', backToFlightMenu])
  const approach = p.floats ? 'Home water' : `${s.name} · ${angle(degrees(s.heading + (reverse ? Math.PI : 0)))}${s.oneWay ? ' only' : ''}`
  page('Set up a final', `${approach}. ${preset ? skyNames[preset] : 'Local weather'}. ${deadStick ? 'Ignition off' : 'Engine running'}. Changes apply when you begin.`, choices, backToFlightMenu)
}
function pause() {
  if (modal || mode === 'home') return
  dialog(
    'pause',
    'N72AK  /  ' + p.footing,
    'Paused',
    lesson && !practice ? lesson.detail() :
    lesson ? 'Landing practice. Refly a section, try another strip or review the flight. Your sandbox save stays unchanged.' :
    'Land on the gravel and brake to a full stop. Walk up to the main gear to try a different set of tires.',
    [
      ['Resume', resume],
      ...(mode === 'flight' && cockpit ? [['Flight service', dispatchMenu] as Choice] : []),
      ...(lesson ? practiceChoices() : []),
      ...(mode === 'walk' ? [['Field workshop', workOrders] as [string, () => void]] : []),
      ['Controls', help],
      ['Settings', openSettings],
      ...(!lesson ? [['Restart', () => launch(from, practice)],
        ['Restart cold and dark', () => launch(from, false, 'cold')]] as Choice[] : []),
      ['Main menu', home],
    ],
  )
}
function finish() {
  if (p.crash) {
    dialog(
      'result',
      'Flight ended',
      p.crash,
      'The valley runs out here. Turn back before the edge of the chart.',
      [
        ['Try again', () => launch(from, practice)],
        ['Practice landing', () => launch(from, true)],
        ['Main menu', home],
      ],
    )
  } else {
    // Arrival is logged quietly and the flight carries on. Climb out and walk around, or fly on.
    if (!lesson) {
      try {
        const record = 'gg-time-' + from + '-' + practice
        localStorage.setItem(record, String(Math.min(p.time, Number(localStorage.getItem(record)) || Infinity)))
      } catch { /* Persistence may be disabled. */ }
    }
    from = p.destination
    practice = false
    // Fly home next, or back out to Otter Bar from home; career work re-routes this each frame.
    p.destination = from === 0 ? 1 : 0
    p.airborne = p.time = 0
    nav.setJob(from, p.destination)
  }
}
// Progress that is not being kept is said at once, not found out later.
let told: ReturnType<typeof career.trouble>
function saveTrouble() {
  const trouble = career.trouble()
  if (trouble === told) return
  told = trouble
  if (trouble === 'superseded')
    dialog('result', 'Career', 'You are playing in another tab',
      'This career has moved on there, so nothing more is saved here. That tab has the latest progress.',
      [['Open the latest career here', home]])
  else if (trouble)
    dialog('notice', 'Career', 'Your progress is not being saved',
      'The browser has no room left to save the career. Your last save is safe. Free some space for this site, and saving starts again by itself.',
      [['Keep playing', resume]])
}
function mauled() {
  const [title, advice] = wildlife.attacker === 'moose'
    ? ['Trampled by a moose', 'Give a moose room. If its ears go back or it walks at you, leave, and get behind a tree.']
    : ['Mauled by a bear', 'Back away slowly from a bear that stands or huffs. Carry the shotgun loaded, and stand your ground if it charges.']
  dialog(
    'result',
    'On foot',
    title,
    advice,
    [
      ['Walk again', startWalk],
      ['Main menu', home],
    ],
  )
}
$('resume').onclick = carryOn
$('start').onclick = () => launch(0, false, 'running')
$('cold').onclick = () => launch(0, false, 'cold')
$('practice').onclick = () => launch(0, true)
$('walk').onclick = startWalk
$('settings').onclick = openSettings
$('workshop').onclick = () => location.assign('./workshop.html')
$('pause').onclick = pause
document.querySelectorAll<HTMLButtonElement>('.help').forEach((btn) => (btn.onclick = help))
$('fullscreen').onclick = () => {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen()
}
function mute() {
  sound.muted = !sound.muted
  $('sound')
    .querySelector('use')!
    .setAttribute('href', sound.muted ? '#muted' : '#volume')
  $('sound').setAttribute('aria-pressed', String(sound.muted))
}
$('sound').onclick = mute
function changeView() {
  cockpit = !cockpit
  orbit = tilt = 0
  recentre = undefined
  zoom = 1
}
// Boarding happens on foot at the door (src/player); from the seat, X or F climbs out.
function boardOrExit() {
  if (mode === 'flight') walk()
}

let selected: HTMLButtonElement | undefined
function selectButton(delta = 0, at = 0) {
  const options = document.querySelectorAll<HTMLButtonElement>(modal ? '#options button' : '.actions button:not([hidden])')
  const last = selected ? Array.from(options).indexOf(selected) : -1
  selected?.classList.remove('pad-selected')
  selected = undefined
  if (!usingPad || (!modal && mode !== 'home')) return
  if (at < 0) return
  const index = delta === 0 ? at : ((last < 0 ? 0 : last) + delta + options.length) % options.length
  selected = options[index]
  if (!selected) return
  selected.classList.add('pad-selected')
  if (modal && modal !== 'help') selected.scrollIntoView({ block: 'nearest' })
}
function inputDevice(controller: boolean) {
  if (usingPad === controller) return
  usingPad = controller
  document.body.classList.toggle('xbox', controller)
  $('pause').textContent = controller ? 'Menu · Pause' : 'Esc · Pause'
  $('hudHelp').querySelector('button')!.textContent = prompt('flight', controller, 'view', 'KeyH') + ' · Controls'
  selectButton()
}
let chartUp = false
function toggleChart() {
  chartUp = nav.toggleBoard()
  if (chartUp) binoculars = false
}
let chord = false // Y has been used with the D-pad since it went down, so its release isn't a GPS tap
// Whose buttons count now. Menus keep the printed ones.
const place = (): Place => (mode === 'walk' ? 'foot' : 'flight')
function pollController(dt: number) {
  pad.layout = bindings.layout(modal || mode === 'home' ? 'menu' : place())
  const devices = controllers()
  pad.read(devices)
  if (hardware.read(devices) && mode === 'flight') {
    pause()
    return
  }
  if (pad.disconnected && usingPad) {
    inputDevice(false)
    pause()
    return
  }
  if (!document.hasFocus()) return
  // On foot, D-pad → and the build tool (src/build) see every frame, so a held button's release counts.
  if (mode === 'walk' && !modal) field.pad(pad, dt)
  if (!pad.active) return
  inputDevice(true)
  if (settings.pad(pad)) return
  // Flying, the D-pad's sides work the flap lever a notch at a time (→ lowers, ← raises), the hand
  // going to it without the eyes. With Y held they are the crew radio and look straight ahead.
  const seated = !modal && mode === 'flight'
  const side = Number(pad.pressed(button.right)) - Number(pad.pressed(button.left))
  if (seated && side && !pad.down(button.y)) cockpitControls.stepFlaps(side as 1 | -1)
  else if (side < 0) live?.toggleMic()
  else if (side > 0 && mode !== 'walk') recentre = { orbit, tilt, t: 0 }
  if (seated && side && pad.down(button.y)) chord = true
  if (pad.pressed(button.view)) {
    if (modal === 'help') dismiss()
    else if (!modal || modal === 'pause') help()
    return
  }
  if (modal || mode === 'home') {
    if (modal && (pad.pressed(button.b) || pad.pressed(button.menu))) {
      if (modal === 'result') home()
      else dismiss()
      return
    }
    if (modal === 'help') {
      const article = $('overlay').querySelector('article')!
      article.scrollTop +=
        (pad.moveY + Number(pad.down(button.down)) - Number(pad.down(button.up))) * dt * 450
    } else if (pad.navigate) selectButton(pad.navigate)
    if (pad.pressed(button.a)) {
      pad.consumeSelect()
      selected?.click()
    }
    return
  }
  if (pad.pressed(button.menu)) return pause()
  if (mode === 'walk' && pad.pressed(button.up)) live?.radio.toggle()
  if (mode === 'walk') return // On foot, src/player reads the rest of the controller.
  if (mode === 'flight' && cockpit && pad.pressed(button.b)) toggleChart()
  // A climbs out too when the dot is on the door and no cockpit control is under it (src/player).
  if (cockpit && pad.pressed(button.a) && !cockpitControls.target && onFoot.doorUnderDot()) {
    pad.consumeSelect()
    return boardOrExit()
  }
  if (pad.pressed(button.x)) return boardOrExit()
  // Y tapped alone stows or unclips the GPS, on its release. First person only on the controller; C
  // on the keyboard keeps the chase view.
  if (pad.released(button.y)) {
    if (!chord && mode === 'flight' && cockpit) nav.toggleGps()
    else if (!chord && mode === 'flight') changeView()
    chord = false
  }
}
on('pointerdown', () => inputDevice(false))
if (live) {
  // Browsers start audio suspended after a live reload until the next click or key press.
  const wakeSound = () => mode !== 'home' && sound.start()
  on('pointerdown', wakeSound)
  on('keydown', wakeSound)
}
on('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
  if (e.repeat) return
  if (settings.key(e.code)) return e.preventDefault()
  const k = modal || mode === 'home' ? e.code : bindings.key(place(), e.code)
  inputDevice(false)
  // On foot, V builds and M takes out the multimeter (src/build); in the air they mute and talk.
  if (mode === 'walk' && !modal && field.key(k)) return e.preventDefault()
  if (k === 'KeyM') return mute()
  if (k === 'KeyV' && live) return live.toggleMic()
  if (modal) {
    if (k === 'Escape') return modal === 'result' ? home() : dismiss()
    if (k === 'KeyR' && lesson && (modal === 'pause' || modal === 'flight-page')) return restoreApproach()
    if (k === 'KeyR' && mode !== 'home' && (modal === 'pause' || modal === 'result'))
      return mode === 'walk' && modal === 'result' ? startWalk() : launch(from, practice)
    if (k === 'KeyH' && modal === 'help') dismiss()
    return
  }
  if (mode === 'walk' && k === 'KeyO') return workOrders()
  if (k === 'KeyH') return help()
  if (mode === 'home') {
    if (k === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) $('resume').hidden ? launch() : carryOn()
    return
  }
  if (k === 'Escape') return pause()
  if (mode === 'walk') {
    // On foot, src/player handles its own keys; the binoculars stay here.
    if (k === 'KeyB' && !stageLock) dog.whistle(camera)
    if (k === 'KeyJ') live?.radio.toggle()
    if (k === 'KeyZ') binoculars = !binoculars
    return
  }
  if (k === 'KeyR') return lesson ? restoreApproach() : launch(from, practice)
  if (k === 'KeyC' && mode === 'flight') changeView()
  if (mode === 'flight' && cockpit) {
    if (k === 'KeyJ' || (k === 'KeyU' && e.shiftKey)) {
      const action = k === 'KeyU' ? 'return' : e.shiftKey ? 'hold' : 'report'
      if (!lesson || action === 'report') flightService(action)
      return
    }
    if (k === 'KeyK') toggleChart()
    if (k === 'KeyG') nav.page()
    if (k === 'KeyN') nav.nextWaypoint()
    if (k === 'KeyP') nav.plotCourse()
  }
  if (k === 'KeyZ') binoculars = !binoculars
  if (k === 'KeyF') boardOrExit()
  if (mode === 'flight' && (k === 'Period' || k === 'Comma')) cockpitControls.stepFlaps(k === 'Period' ? 1 : -1)
  // Enter works the control under the dot; E stays right rudder.
  if (k === 'Enter' && canInteract() && cockpitControls.press('key')) return
  keys.add(k)
})
on('keyup', (e) => {
  const k = bindings.key(place(), e.code)
  if (k === 'Enter') cockpitControls.release('key', !canInteract())
  keys.delete(k)
})
on('blur', () => {
  keys.clear()
  pause()
})
let mouseTravel = 0
canvas.onpointerdown = (e) => {
  if (mode === 'walk') return // src/player captures the mouse on foot
  mouseTravel = 0
  if (e.button === 0 && canInteract()) cockpitControls.press('mouse')
  canvas.setPointerCapture(e.pointerId)
  drag = true
}
canvas.onpointerup = canvas.onpointercancel = (e) => {
  cockpitControls.release('mouse', e.type === 'pointercancel' || !canInteract())
  drag = false
}
canvas.onpointermove = (e) => {
  if (!drag || modal) return
  mouseTravel += Math.hypot(e.movementX, e.movementY)
  if (mouseTravel > 5) cockpitControls.release('mouse', true)
  orbit += e.movementX * 0.006
  tilt = clamp(tilt - e.movementY * 0.004, -1.34, 1.15)
}
canvas.onwheel = (e) => {
  if (cockpit && mode === 'flight') lens = clamp(lens + e.deltaY * 0.02, 40, 90)
  else zoom = clamp(zoom + e.deltaY * 0.001, 0.72, 2.3)
}
let loaded: Partial<Load> | undefined // the load last given to the flight model
let footRudder = 0 // the bumpers' or Q/E's rudder, eased in like a foot (src/gamepad.ts)
function syncLoad() {
  const sheet = career.payload()
  const load = aboard(
    sheet,
    [Math.max(0, systems.read.fuelLeft - UNUSABLE_FUEL), Math.max(0, systems.read.fuelRight - UNUSABLE_FUEL)],
    onFoot.stowed(),
    dog.payload,
  )
  // Freight can occupy the rear cushion. Keep the dog in the mass
  // calculation without drawing through whatever is riding in the rear seat.
  dog.mesh.visible = !dog.payload || !sheet.stowed.some(item => item.station === 'rear')
  p.vgs = career.model().kit.vgs
  if (changed(loaded, load)) p.setLoad((loaded = load))
}
// The waves the water is drawn with, at the moment each physics step stands for.
let seaTime = 0
const localWind = new T.Vector3()
const windSample = (x: number, y: number, z: number) => world.weather.windAt(x, y, z, undefined, localWind)
const swell = (x: number, z: number, out: Swell) => void waveAt(x, z, seaTime, out)
let tape: import('./record/tape').TapeRecorder | undefined // an exact replay being taped (__gg.tape)
function tick() {
  // The airplane flies with the career's record of its damage; the engine and tanks feel it, and
  // a crash no one survived leaves the engine dead.
  p.damage = career.damage
  const faults = p.faults
  Object.assign(systems.faults, {
    load: faults.load,
    seized: faults.seized || !!p.crash,
    power: faults.engine,
    water: faults.drowned,
    leak: faults.leak,
  })
  world.weather.advance(step, p)
  // The engine keeps running, burning fuel and charging while the pilot is out of the plane.
  systems.update(step, p, cockpitControls.state)
  // Cabin heat blows warm air up the windshield and clears the fog on its inside.
  world.weather.condensation *= 1 - systems.read.defrost * step * 0.4
  // The flight model flies in the weather's air: its wind (gusts and turbulence included), the
  // temperature where the airplane is, and the ice on the airframe.
  if (parkedInside) p.weather.wind = undefined
  else p.sampleWind(world.weather.wind, windSample)
  p.weather.temperature = world.weather.conditions.temp - 0.0065 * Math.max(0, p.y)
  p.weather.pressure = world.weather.pressureAt(p.y)
  p.weather.ice = world.weather.icing
  p.surfaceWetness = Math.max(world.weather.wetness, tracks.soak())
  p.weather.waves = swell
  p.weather.minutes = career.time().minutes
  const afoot = mode === 'walk'
  if (afoot) {
    onFoot.step(step)
    // Parked, the airplane still stands in the wind and on its wheels; in a calm it sleeps.
    const shove = onFoot.shove(step)
    if (!systems.rpm && p.asleep && !shove) return
    fly({ ...neutral, engine: systems.power, rpm: systems.rpm, empty: true, ...(shove && { shove }) })
    return
  }
  // Trim: D-pad ↓ or ] noses up, D-pad ↑ or [ noses down, like the stick.
  const trimPad = Number(pad.down(button.down)) - Number(pad.down(button.up))
  p.trim = clamp(
    p.trim +
      step *
        0.15 *
        (trimPad + axis('BracketRight', 'BracketLeft')),
    -1,
    1,
  )
  const bumper = clamp(axis('KeyE', 'KeyQ') + Number(pad.down(button.rb)) - Number(pad.down(button.lb)), -1, 1)
  const stick = hardware.input
  const input: Controls = {
    // Throttle friction: tight makes the lever slower to move; loose lets engine vibration creep
    // it back toward idle (unchanged at the default half turn).
    power:
      clamp(axis('KeyW', 'KeyS') + pad.throttle, -1, 1) * (1.15 - 0.3 * cockpitControls.state.throttleFriction) -
      (systems.running && p.throttle > 0 ? clamp((0.5 - cockpitControls.state.throttleFriction) * 2, 0, 1) * 0.06 : 0),
    pitch: clamp(axis('ArrowDown', 'ArrowUp') + (stick.pitch ?? 0) + (adjustingLever ? 0 : pad.moveY), -1, 1),
    roll: clamp(axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft') + (stick.roll ?? 0) + (adjustingLever ? 0 : pad.moveX), -1, 1),
    rudder: (footRudder = easeRudder(footRudder, bumper, step)),
    brake: keys.has('Space') || pad.brake,
    engine: systems.power,
    rpm: systems.rpm,
  }
  // Heel brakes: A alone brakes both wheels; with a bumper held, only that side's, and switching
  // bumpers while A is held switches wheels. Nothing latches: the brakes are on only while A is.
  const heels = heelBrakes(Number(input.brake), bumper)
  input.brakeLeft = Math.max(heels.brakeLeft, stick.brakeLeft ?? 0)
  input.brakeRight = Math.max(heels.brakeRight, stick.brakeRight ?? 0)
  if (stick.rudder) input.rudder = clamp(input.rudder + stick.rudder, -1, 1)
  const throttle = hardware.throttle(p.throttle)
  if (throttle !== undefined) input.throttle = throttle
  fly(input)
  if (lesson) {
    if (practice) lesson.advance(footRudder)
    if (p.crash) return practiceResult()
    if (practice && (p.completed || lesson.stopped)) {
      lesson.record()
      practice = false
    }
    if (p.completed) finish()
  } else if (p.completed || p.crash === edgeOfMap) finish()
}
// One step of the airplane, flown or left to stand.
function fly(input: Controls) {
  ;(p as Plane & { flaps?: number }).flaps = cockpitControls.state.flaps
  const was = { x: p.x, y: p.y, z: p.z, heading: p.heading, pitch: p.pitch, bank: p.bank }
  const speed = p.groundSpeed, vertical = p.vy
  tape?.before(p, input)
  p.tick(input)
  tape?.after(p)
  cockpitControls.hanging.step(p)
  if (cargoJolt(speed, p.pitch, (speed - p.groundSpeed) / step, (p.vy - vertical) / step) && career.shiftFreight()) {
    jolts.emit(p, 0.35, 8, (gain) => onFoot.cargoThud(gain))
    syncLoad()
  }
  // A blade dug into the ground stopped the crank.
  if (p.impacts.stalled) systems.engine.rpm = 0
  // The airplane model animates its stick, pedals and control surfaces from the pilot's inputs.
  ;(p as Plane & { input?: Controls }).input = input
  aircraftModel.place(p)
  // Into a tree or a building: the part that hit takes the blow once and the airplane is swung
  // round the wing that caught; while it stays pressed against it, it stays where it was.
  // (A world carried over a live code swap may have been built before `struck` existed.)
  const root = aircraftModel.root
  const strike = () =>
    typeof collision.struck === 'function'
      ? collision.struck(root.position, root.quaternion)
      : collision.hits(root.position, root.quaternion)
        ? 'cabin'
        : undefined
  const struck = strike(), pressing = against.pressing
  if (against.stops(!!struck) && struck) {
    const stop = pressing ? 0.7 : Damage.obstacle(p.damage, p.impacts, struck, p.groundSpeed, p.mass)
    // A stem it can snap gives way and the airplane goes on through; anything stouter stops it there.
    const kept = pressing || lesson ? undefined : timber.hit(collision.trunk?.(root.position, root.quaternion, struck), struck, p)
    const lost = kept === undefined ? stop : 1 - kept
    if (!pressing && struck !== 'cabin') p.yawRate += (struck === 'right' ? 1 : -1) * lost * 1.2
    if (kept === undefined) Object.assign(p, was)
    p.vx *= 1 - lost
    p.vy *= 1 - lost
    p.vz *= 1 - lost
    p.rollRate *= 1 - lost
    p.pitchRate *= 1 - lost
    aircraftModel.place(p)
    against.settle(kept === undefined, () => !!strike())
  }
  // Into a moose or a caribou: it is thrown, and the airplane pays for it.
  const met = !lesson && wildlife.ram(root, p, p.mass)
  if (met) {
    if (met.wheel === undefined) Damage.obstacle(p.damage, p.impacts, met.what, met.speed, met.mass)
    else Damage.waterLoad(p.damage, met.wheel, met.impulse / 0.1, 0.1)
    if (met.what !== 'cabin') p.yawRate += ((met.what === 'right' ? 1 : -1) * met.impulse * 2.5) / (p.mass * 6)
  }
  if (!lesson) tracks.wheels(p, root)
  soil(world.weather, p, p.speed, step)
}
// A crash no one walks away from plays out: the wreck tumbles and slides to rest, then the view
// goes dark and the game returns to the menu. The career has already logged the accident.
const edgeOfMap = 'Beyond the map'
let parkedInside = false // out of the wind, on foot, with the airplane in the hangar or a shelter
const against = new Against() // a tree or building it touches
const blackout =
  document.getElementById('blackout') ??
  Object.assign(document.body.appendChild(document.createElement('div')), { id: 'blackout' })
blackout.style.cssText = 'position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;z-index:3;'
let wreckTime = 0,
  wreckRest = 0,
  darkening = 0
function wreckStep(dt: number) {
  if (!p.crash || p.crash === edgeOfMap || mode !== 'flight') {
    wreckTime = wreckRest = darkening = 0
    blackout.style.opacity = '0'
    return
  }
  wreckTime += dt
  wreckRest = p.groundSpeed < 0.5 ? wreckRest + dt : 0
  if (wreckRest > 1.5 || wreckTime > 10) darkening += dt
  blackout.style.opacity = String(clamp(darkening / 2.5))
  if (darkening > 3.5) home()
}
// What hit the airplane this frame: its sounds, a jolt through the seat, the pilot's injuries.
let injured = 0
function impacts(freeze: boolean) {
  const t = p.impacts
  for (const e of t.events) {
    const quiet = e.kind === 'scrape' || e.kind === 'tear'
    jolts.emit(p, quiet ? 1e-3 : e.strength, 12, (gain) => damageSound.play({ ...e, strength: e.strength * gain }, p.rpm))
  }
  t.events.length = 0
  const near = mode === 'walk' ? 1 / (1 + camera.position.distanceTo(aircraftModel.root.position) / 15) : 1
  damageSound.update(freeze ? 0 : t.scraping * near, freeze ? 0 : t.wet * clamp(p.speed / 8) * near)
  if (t.injury < injured) injured = 0
  if (t.injury > injured + 0.5) {
    if (onFoot.hurt(t.injury - injured) <= 0 && !p.crash) p.crash = 'Fatal crash'
    injured = t.injury
  }
}
// Field repairs: on foot with the toolbox in hand, at the airplane, the use button does the next
// job the toolbox can do (tape, spare tube, drying the engine, sealing a tank).
function toolboxWork() {
  if (mode !== 'walk' || !onFoot.hasToolbox() || camera.position.distanceTo(aircraftModel.root.position) > 6) return
  return Damage.fieldWork(career.damage).at(0) ?? (Damage.damaged(career.damage) ? 'shop' : undefined)
}
const canFieldRepair = () => !!toolboxWork()
// What the toolbox did, said under the dot; undefined when it has nothing to do here.
const fieldDone: Record<Damage.FieldWork, string> = {
  tape: 'Duct tape over the tears',
  tyre: 'Spare tube fitted',
  dry: 'Plugs out, cylinders blown dry',
  seal: 'Tank seam sealed',
}
function fieldRepair() {
  const work = toolboxWork()
  if (!work) return undefined
  if (work === 'shop') return 'Needs shop service at Spruce Creek · sign the squawk sheet'
  return career.fieldRepair(work) ? fieldDone[work] : 'The toolbox has nothing for that'
}
// The right stick turns the view at a rate and leaves it where it was looking. Y with D-pad → recenters.
// Shooter-style right stick: a radial dead zone, the same rate on both axes, a response curve that
// keeps small pushes precise, and a turn boost after the stick has been held at its edge.
const lookRate = 3.7 // rad/s at full deflection, about 210°/s
let edgeHeld = 0
function lookDelta(dt: number) {
  const x = pad.rawLookX,
    y = pad.rawLookY,
    m = Math.hypot(x, y)
  if (m < 0.1) {
    edgeHeld = 0
    return [0, 0]
  }
  const t = Math.min(1, (m - 0.1) / 0.88)
  edgeHeld = t > 0.97 ? edgeHeld + dt : 0
  const boost = 1 + 0.75 * smooth(0.18, 0.55, edgeHeld)
  const rate = (lookRate * t ** 1.7) / m / spot
  return [x * rate * boost * dt, y * rate * dt]
}
// Binoculars work in the cockpit and on foot: right stick click or Z raises and lowers them.
function binocularStep(dt: number) {
  if (pad.pressed(button.rightStick)) binoculars = !binoculars
  if (mode === 'flight' && !cockpit) binoculars = false
  spot += ((binoculars ? 1.3 : 1) - spot) * Math.min(1, dt * 10)
  // The edge vignette fades in and out with the zoom; sliding it made a dark band sweep the screen.
  glasses.style.opacity = String(clamp((spot - 1) / 0.3))
}
// With the binoculars up in the cockpit, letting go of the stick locks the view onto the ground point
// you were looking at and keeps tracking it as the plane moves. Moving the stick or lowering them frees it.
let lock: T.Vector3 | undefined,
  lockTried = false,
  lockBlocker = ''
const ray = new T.Vector3(),
  turn = new T.Quaternion()
// Raising the binoculars locks onto what's under the dot: something inside the airplane (the
// kneeboard, the panel) keeps the view with the airplane; distant ground locks to the terrain.
const picker = new T.Raycaster()
function groundHit() {
  camera.getWorldDirection(ray)
  picker.set(camera.position, ray)
  picker.camera = camera // sprites (light lenses) need it to raycast
  picker.far = 1.3 // within arm's reach: the panel, kneeboard and frame; not the prop or cowling ahead
  // Only visible, opaque parts count: you look through the glass, and hidden hit volumes for
  // cockpit controls or a stowed GPS don't block the view.
  const shown = (o: T.Object3D | null): boolean => !o || (o.visible && !o.userData.pilot && shown(o.parent))
  const hit = picker
    .intersectObjects([aircraftModel.root, nav.root], true)
    .find(
      (h) =>
        shown(h.object) &&
        [(h.object as T.Mesh).material]
          .flat()
          .some(
            (m) =>
              m &&
              m.visible &&
              !m.transparent &&
              m.opacity >= 0.99 &&
              m.colorWrite !== false &&
              m.depthWrite !== false &&
              !((m as T.MeshPhysicalMaterial).transmission > 0) &&
              !/glass|glaz|window|screen/i.test(m.name + (h.object.name || '')),
          ),
    )
  if (hit) {
    const chain: string[] = []
    for (let o: T.Object3D | null = hit.object; o && chain.length < 5; o = o.parent) chain.push(o.name || o.type)
    const m = [(hit.object as T.Mesh).material].flat()[0] as T.Material | undefined
    lockBlocker = `${hit.distance.toFixed(2)}m ${m?.type}${m?.transparent ? ' transparent' : ''} ${chain.join('<')}`
    return undefined
  }
  lockBlocker = ''
  return spotAlong(camera.position, ray)
}
// The ground where a world direction from the eye lands, or a far point if it meets only sky.
function spotAlong(from: T.Vector3, dir: T.Vector3) {
  const at = from.clone()
  for (let d = 0; d < 6000; d += 4) {
    at.addScaledVector(dir, 4)
    if (at.y <= Math.max(0, altitude(at.x, at.z))) return at
  }
  return from.clone().addScaledVector(dir, 6000)
}
// The view follows the locked direction smoothly, stopping at the limit of head travel.
function trackLock(dt: number) {
  if (!lock) return
  ray.copy(lock).sub(camera.position).normalize()
  ray.applyQuaternion(turn.copy(aircraftModel.root.quaternion).invert())
  // The lock holds even when the spot passes behind the wing; the head just stops at its limit.
  const o = clamp(Math.atan2(ray.x, -ray.z), -2.75, 2.75)
  const most = 2.2 * dt // gentle enough that a spot passing under the airplane never whips the view
  orbit += clamp(o - orbit, -most, most)
  tilt += clamp(clamp(Math.asin(clamp(ray.y, -1, 1)) + 0.18, -1.34, 1.15) - tilt, -most, most)
}
// The lock sits on a spot on the ground, so it stays put as the airplane flies. The stick moves it
// in world-space angles (bearing and elevation against the horizon), never with the airplane's roll.
const up = new T.Vector3(0, 1, 0),
  aim = new T.Vector3()
function steerLock(dx: number, dy: number) {
  if (!lock || (!dx && !dy)) return
  // Steering a lock is fine aiming, so it runs at 40% of the normal look speed.
  dx *= 0.4
  dy *= 0.4
  aim.copy(lock).sub(camera.position).normalize().applyAxisAngle(up, -dx)
  const elevation = clamp(Math.asin(clamp(aim.y, -1, 1)) - dy, -1.45, 1.45)
  const flat = Math.hypot(aim.x, aim.z) || 1
  aim.set((aim.x / flat) * Math.cos(elevation), Math.sin(elevation), (aim.z / flat) * Math.cos(elevation))
  lock = spotAlong(camera.position, aim)
}
// Outside, the binocular lock snaps magnetically to things worth looking at: strip ends and centers
// (wildlife and vehicles will join this list when they expose positions).
// For a runway, the lock takes its far end: looking down the centerline toward where you'll stop.
function landmarks() {
  const spots: T.Vector3[] = []
  for (const s of stripsBy(camera.position.x, camera.position.z)) {
    const half = s.length / 2
    const dx = Math.sin((s as { heading?: number }).heading ?? 0),
      dz = -Math.cos((s as { heading?: number }).heading ?? 0)
    const ends = [-1, 1].map((k) => new T.Vector3(s.x + dx * half * k, s.y, s.z + dz * half * k))
    ends.sort((a, b) => b.distanceToSquared(camera.position) - a.distanceToSquared(camera.position))
    spots.push(ends[0], new T.Vector3(s.x, s.y, s.z))
  }
  return spots
}
// Snaps only to landmarks in plain sight (not behind terrain, within 6 km) and eases onto them.
let snapTo: T.Vector3 | undefined
function inSight(spot: T.Vector3) {
  const from = camera.position,
    steps = 40
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const x = from.x + (spot.x - from.x) * t,
      z = from.z + (spot.z - from.z) * t,
      y = from.y + (spot.y + 2 - from.y) * t
    if (altitude(x, z) > y) return false
  }
  return true
}
function snapLock() {
  if (!lock) return
  aim.copy(lock).sub(camera.position).normalize()
  let best: T.Vector3 | undefined,
    closest = Math.cos(0.09) // about 5°
  for (const spot of landmarks()) {
    const along = ray.copy(spot).sub(camera.position)
    if (along.length() > 6000) continue
    const c = along.normalize().dot(aim)
    if (c > closest && inSight(spot)) {
      closest = c
      best = spot
    }
  }
  snapTo = best?.clone()
}
function easeSnap(dt: number) {
  if (!lock || !snapTo) return
  lock.lerp(snapTo, 1 - Math.exp(-8 * dt))
  if (lock.distanceToSquared(snapTo) < 0.25) snapTo = undefined
}
let steering = false
// How far the head levels against the bank. It eases between its settings, so raising or
// lowering the binoculars never rolls the view in a single frame.
let level = 0.2
function lookAround(dt: number) {
  level += ((mode === 'flight' && cockpit ? (lock ? 0.4 : binoculars ? 0 : 0.2) : 0.2) - level) * (1 - Math.exp(-dt * 6))
  if (mode === 'walk') return // src/player turns the view on foot
  let [dx, dy] = lookDelta(dt)
  if (recentre && (dx || dy)) recentre = undefined
  if (recentre) {
    recentre.t = Math.min(1, recentre.t + dt / 0.35)
    const left = 1 - smooth(0, 1, recentre.t)
    orbit = recentre.orbit * left
    tilt = recentre.tilt * left
    if (recentre.t >= 1) recentre = undefined
    // With the binoculars up, lock onto whatever is ahead once the head is straight.
    lock = undefined
    lockTried = false
    steering = false
    return
  }
  if (canInteract() && !drag) {
    const assist = cockpitControls.lookAssist(orbit, tilt - 0.18, dx, -dy, dt)
    dx = dx * assist.rateScale + assist.nudgeYaw
    dy = dy * assist.rateScale - assist.nudgePitch
  }
  // Binoculars up and looking out: lock onto the ground and steer the spot relative to the terrain.
  // Looking at the panel (no lock), the view stays with the airplane instead.
  if (mode === 'flight' && cockpit && binoculars) {
    // Raising them locks exactly where the view already points: no snap toward a landmark.
    if (!lockTried) lock = groundHit()
    lockTried = true
    if (lock) {
      const moving = !!(dx || dy)
      if (steering && !moving) snapLock()
      if (moving) snapTo = undefined
      steering = moving
      steerLock(dx, dy)
      easeSnap(dt)
      trackLock(dt)
      return
    }
  } else {
    lock = undefined
    lockTried = false
    steering = false
  }
  orbit += dx
  if (cockpit) orbit = clamp(orbit, -2.75, 2.75) // a twist in the seat reaches the rear hook
  tilt = clamp(tilt - dy, -1.34, 1.15)
}
// The pilot's head rides on the seat: it lags the airplane's accelerations (g-forces, bumps,
// turbulence) on a damped spring, and the gear rattles it on rough ground.
const head = new T.Vector3(),
  headSpeed = new T.Vector3(),
  lastVel = new T.Vector3(),
  vel = new T.Vector3(),
  push = new T.Vector3(),
  unturn = new T.Quaternion()
let headPrimed = false
const accel = new T.Vector3()
function moveHead(dt: number) {
  if (dt <= 0) return
  const root = aircraftModel.root
  // Velocity from the flight model's own state, not frame-to-frame position, which is noisy when
  // the number of physics steps per frame varies.
  vel.set(p.vx, p.vy, p.vz)
  // Clicked in on something inside the airplane, the head braces and the view stays rigidly with it.
  if (!headPrimed || mode !== 'flight' || (binoculars && !lock) || comfort.reducedMotion) {
    headPrimed = true
    lastVel.copy(vel)
    accel.set(0, 0, 0)
    head.set(0, 0, 0)
    headSpeed.set(0, 0, 0)
    return
  }
  // Smoothed acceleration in the airplane's frame; the head is pushed the opposite way.
  push.copy(vel).sub(lastVel).divideScalar(dt)
  lastVel.copy(vel)
  accel.lerp(push, 1 - Math.exp(-dt / 0.12))
  push.copy(accel).applyQuaternion(unturn.copy(root.quaternion).invert()).multiplyScalar(-0.0035)
  push.clampLength(0, 0.05)
  // Ground rattle comes from the gear's own roughness signal, smooth rather than per-frame noise.
  const rumble = (p as Plane & { rumble?: number }).rumble ?? 0
  if (p.ground && rumble > 0) {
    const t = performance.now() * 0.001
    push.y += Math.sin(t * 37) * Math.sin(t * 23) * 0.006 * rumble
    push.x += Math.sin(t * 29 + 1) * 0.003 * rumble
  }
  // A blow knocks the head down and aside; a bent propeller shakes the whole cabin with the rpm.
  const { hit } = jolts.felt
  if (hit > 0) {
    headSpeed.y -= hit * 0.9
    headSpeed.x += (Math.random() - 0.5) * hit * 0.6
  }
  const shake = p.faults.vibration * clamp(systems.rpm / 2400)
  if (shake > 0) {
    const t = performance.now() * 0.001
    push.y += Math.sin(t * 53) * Math.sin(t * 31) * 0.005 * shake
    push.x += Math.sin(t * 47 + 2) * 0.003 * shake
  }
  headSpeed.addScaledVector(push.sub(head), 90 * dt).multiplyScalar(Math.max(0, 1 - 11 * dt))
  head.addScaledVector(headSpeed, dt).clampLength(0, 0.06)
}
const levelFwd = new T.Vector3(),
  levelUp = new T.Vector3(),
  levelWorld = new T.Vector3(),
  levelCross = new T.Vector3()
function levelHead(amount: number) {
  camera.getWorldDirection(levelFwd)
  levelUp.set(0, 1, 0).applyQuaternion(camera.quaternion)
  levelWorld.set(0, 1, 0).addScaledVector(levelFwd, -levelFwd.y)
  if (levelWorld.lengthSq() < 1e-4) return
  levelWorld.normalize()
  const angle = Math.atan2(levelCross.crossVectors(levelUp, levelWorld).dot(levelFwd), levelUp.dot(levelWorld))
  camera.rotateZ(-angle * amount)
}
// Camera telemetry for live sessions: logs any frame where the view turns or jumps much faster than
// the stick and the airplane can explain, with enough context to find the cause.
const lastView = new T.Quaternion(),
  lastEye = new T.Vector3(),
  viewTurn = new T.Quaternion()
let viewPrimed = false,
  snapReports = 0,
  perfClock = 0,
  lastPerf: Record<string, unknown> | null = null
const bufSizeVec = new T.Vector2()
function flushPerf(dt: number) {
  perfClock += dt
  if (perfClock <= 2) return
  perfClock = 0
  const win = perfTelemetry.flush()
  const worldTarget = pipeline.worldInfo()
  renderer.getDrawingBufferSize(bufSizeVec)
  const sample = {
    at: Date.now(),
    fps: Math.round(fps),
    cpuMs: Math.round(cpuMs * 10) / 10,
    gpuMs: Math.round(gpuMs * 10) / 10,
    scale: Math.round(scale * 100) / 100,
    renderScale: Math.round(scale * 100) / 100,
    callbackDelayMs: Math.round(callbackDelayMs * 10) / 10,
    mode,
    cockpit,
    alt: Math.round(p.agl),
    x: Math.round(p.x),
    z: Math.round(p.z),
    kt: Math.round(p.speed * kt),
    calls: renderer.info.render.calls,
    tris: renderer.info.render.triangles,
    worldSize: `${worldTarget.width}x${worldTarget.height}`,
    worldSamples: worldTarget.samples,
    bufSize: `${bufSizeVec.x}x${bufSizeVec.y}`,
    dpr: Math.round((globalThis.devicePixelRatio || 1) * 100) / 100,
    heapMb: Math.round(
      ((performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6,
    ),
    ...win,
  }
  lastPerf = sample
  if (live) void fetch('/__live/track/perf', { method: 'POST', body: JSON.stringify(sample) }).catch(() => {})
}
function watchCamera(dt: number) {
  if (!viewPrimed || dt <= 0) {
    viewPrimed = true
    lastView.copy(camera.quaternion)
    lastEye.copy(camera.position)
    return
  }
  viewTurn.copy(lastView).invert().multiply(camera.quaternion)
  const turnRate = (2 * Math.acos(Math.min(1, Math.abs(viewTurn.w)))) / dt
  const moveRate = camera.position.distanceTo(lastEye) / dt
  lastView.copy(camera.quaternion)
  lastEye.copy(camera.position)
  const stick = Math.hypot(pad.rawLookX, pad.rawLookY)
  const expected = lookRate * 1.8 * stick + 2.5 // stick plus generous airplane rotation
  // Resets and boarding teleport the view; those are not snaps.
  if (moveRate > 400) return
  if ((turnRate > expected && turnRate > 4) || moveRate > p.groundSpeed + 15) {
    if (snapReports++ > 200) return
    const report = {
      at: new Date().toISOString(),
      turnDegPerS: Math.round((turnRate * 180) / Math.PI),
      moveMPerS: Math.round(moveRate),
      dtMs: Math.round(dt * 1000),
      mode,
      cockpit,
      binoculars,
      locked: !!lock,
      snapping: !!snapTo,
      stick: Math.round(stick * 100) / 100,
      orbitDeg: Math.round((orbit * 180) / Math.PI),
      tiltDeg: Math.round((tilt * 180) / Math.PI),
      target: cockpitControls.target ?? null,
      bankDeg: Math.round(p.bank / rad),
      ground: p.ground,
    }
    void fetch('/__live/track/camera-snaps', { method: 'POST', body: JSON.stringify(report) }).catch(() => {})
  }
}
function updateCamera() {
  const root = aircraftModel.root
  const look = orbit
  const elevation = tilt
  camera.clearViewOffset()
  if (mode === 'home') {
    // Keep the menu camera on the apron. Backing up to fit a narrow frame
    // would put the eye behind the hangar wall.
    const portrait = camera.aspect <= 1
    const distance = 13.75
    const width = portrait ? 16 : 23.5
    camera.fov = Math.max(36, (2 * Math.atan((Math.tan(18 * rad) * width) / (camera.aspect * distance))) / rad)
    camera.position.copy(root.position).addScaledVector(temp.set(-0.862, 0.128, -0.52).normalize(), distance)
    camera.lookAt(p.x, p.y + 0.66, p.z + 0.14)
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      -innerWidth * (portrait ? -0.045 : 0.127),
      innerHeight * (portrait ? 0.105 : -0.047),
      innerWidth,
      innerHeight,
    )
  } else if (mode === 'walk') {
    onFoot.view(camera, spot, jolts.felt)
  } else if (cockpit) {
    camera.fov = lens / spot
    camera.position
      .set(head.x, 0.795 + head.y, -0.088 + head.z)
      .applyQuaternion(root.quaternion)
      .add(root.position)
    camera.quaternion.copy(root.quaternion)
    camera.rotateY(-look)
    camera.rotateX(elevation - 0.18)
    // The pilot partly levels their head against the bank, and steadies it to the horizon
    // when looking through the binoculars.
    // Looking out, the binocular view steadies toward the horizon; looking at the panel it stays
    // with the airplane, since a half-leveled panel is disorienting.
    levelHead(level)
  } else {
    chaseView(camera, root, look, elevation, zoom, altitude)
  }
  camera.updateProjectionMatrix()
}
function html(id: string, content: string) {
  const el = $(id)
  if (el.dataset.last !== content) {
    el.innerHTML = content
    el.dataset.last = content
  }
}
function hud() {
  if (mode === 'home') return
  $('hud').classList.toggle('pilot', cockpit)
  html(
    'route',
    '<small>' +
      (mode === 'walk'
        ? 'On foot'
        : practice
          ? 'Landing practice'
          : strips[from].name + ' → ' + p.target.name) +
      '</small>N72AK &nbsp; / &nbsp; ' +
      p.footing,
  )
  const label = (key: string, xbox: string) => '<b>' + (usingPad ? xbox : key) + '</b>'
  const own = (key: string, xbox: keyof typeof button) => '<b>' + prompt('flight', usingPad, xbox, key) + '</b>'
  if (mode === 'walk') {
    html('tip', onFoot.tip(usingPad))
    return
  }
  const a = Math.atan2(p.target.x - p.x, p.z - p.target.z) - p.heading
  html(
    'bearing',
    '<b style="transform:rotate(' +
      Math.round(a / rad) +
      'deg)">↑</b> &nbsp;' +
      p.target.name +
      ' · ' +
      Math.round(p.distance) +
      ' m',
  )
  const gauge = (label: string, n: number, unit: string) =>
    '<div><small>' + label + '</small>' + Math.round(n) + ' <span>' + unit + '</span></div>'
  html(
    'instruments',
    gauge('Airspeed', p.speed * kt, 'kt') +
      gauge('Height', Math.max(0, p.agl) * ft, 'ft') +
      gauge('Vertical', p.vy * ft, 'ft/s') +
      gauge('Power', p.throttle * 100, '%') +
      gauge('Heading', (360 + ((p.heading / rad) % 360)) % 360, '°') +
      gauge('Trim', Math.abs(p.trim) * 100, p.trim > 0.005 ? '% up' : p.trim < -0.005 ? '% down' : '%'),
  )
  const power = own('KeyW', 'rt')
  const steer = label(prompt('flight', false, 'a', 'KeyA') + ' / ' + prompt('flight', false, 'a', 'KeyD'), 'LS ← / →')
  const pull = label(prompt('flight', false, 'a', 'ArrowDown'), 'LS ↓')
  let tip = ''
  if (p.ground) {
    if (runway(p.x, p.z) === p.target) tip = own('Space', 'a') + ' Hold brakes to stop on the strip'
    else if (p.distance < 320) tip = power + ' Taxi onto the gravel · ' + steer + ' Steer'
    else if (p.parked) tip = power + ' Hold to throttle up · ' + own('KeyF', 'x') + ' Exit plane'
    else tip = p.speed < 19 ? power + ' Full power · ' + steer + ' Steer' : pull + ' Pull up to take off'
  } else if (p.speed < 18) tip = '<b>Low airspeed</b> · Add power and lower the nose'
  else if (p.distance < 850)
    tip =
      own('KeyS', 'lt') +
      ' Reduce power · Aim for 45–50 kt · ' +
      (usingPad ? 'Ease the left stick back' : 'Ease back with <b>↓</b>') +
      ' to flare'
  else if (p.time < 20)
    tip =
      label('↓ / ↑', 'LS ↓ / ↑') + ' Nose up / down · ' + steer + ' Bank · ' + own('KeyC', 'y') + ' Cockpit'
  html('tip', tip)
}
const gpu = (() => {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
})()
let fps = 60,
  callbackDelayMs = 0,
  cpuMs = 0 // time spent in frame() on the main thread, to tell CPU-bound from GPU-bound
const prevRoot = { position: new T.Vector3(), quaternion: new T.Quaternion() },
  physRoot = { position: new T.Vector3(), quaternion: new T.Quaternion() }
const frameClock = createFrameClock()
off.push(frameClock.dispose)
let hudTimer = 0
// The sound follows the systems' engine: its rpm, firing, starter and warmth.
const engineOut: EngineOutput = {
  phase: 'off',
  rpm: 0,
  combustion: 0,
  rough: 0,
  starter: 0,
  warm: 0,
  cooling: 0,
}
const audioState: AudioState = {
  power: 0,
  speed: 0,
  run: false,
  drive: engineOut,
  crash: false,
  ground: true,
  vy: 0,
  pitch: 0,
  heading: 0,
  inside: false,
  listener: camera,
  aircraft: aircraftModel.root,
}
const wildlifeWind = { x: 0, z: 0 }
const wildlifeDog = { x: 0, z: 0, alert: false }
const wildlifeEnv: WildlifeEnv = { wind: wildlifeWind }
const wildEar = { position: camera.position, quaternion: new T.Quaternion(), cabin: false }
const wildScene: WildScene = { season: 'autumn', hour: 0, wind: 0, rain: 0, temp: 0, ear: wildEar, bear: 0, engine: 0 }
const heard: Ambience = { rain: 0, snow: 0, wind: 0, river: 0, altitudeAgl: 0 }
function engineSound(): EngineOutput {
  const r = systems.read
  const turning = r.rpm > 0
  engineOut.phase = r.running ? 'running' : r.cranking ? 'cranking' : turning ? 'stopping' : 'off'
  engineOut.rpm = r.rpm
  engineOut.combustion = r.running ? clamp(0.22 + 0.78 * p.throttle) * (1 - 0.6 * clamp(r.carbIce * 5)) : 0
  engineOut.rough = Math.max(r.roughness, 0.8 * p.faults.vibration)
  engineOut.starter = r.cranking ? 1 : 0
  engineOut.warm = clamp((r.oilTemp - 15) / 50)
  engineOut.cooling = r.running ? 0 : 6 * clamp((r.cht - 40) / 160)
  return engineOut
}
function frame(now: number) {
  const frameStart = performance.now()
  const rawCallbackDelay = frameStart - now
  callbackDelayMs += (rawCallbackDelay - callbackDelayMs) * 0.05
  const rawRafMs = frameClock.tick(now)
  const dt = stageLock?.fixedDt ?? Math.min(0.1, rawRafMs / 1000)
  if (dt > 0) fps += (1 / dt - fps) * 0.05
  if (!document.hidden && !modal && mode !== 'home') adaptResolution(dt)
  if (mode !== 'home') saveTrouble()
  pollController(dt)
  adjustingLever = cockpitControls.update(canInteract(), pad, dt)
  const freeze = !!modal || mode === 'home'
  if (freeze && frozen && !live?.wantsShot) {
    if (!modal) {
      perfTelemetry.recordFrame({
        rafMs: rawRafMs,
        callbackDelayMs: rawCallbackDelay,
        cpuMs: performance.now() - frameStart,
        simMs: 0,
        worldMs: 0,
        renderMs: 0,
        liveMs: 0,
        frozen: true,
      })
      flushPerf(dt)
    }
    raf = requestAnimationFrame(frame)
    return
  }
  frozen = freeze
  const simStart = performance.now()
  if (!modal && mode !== 'home') {
    if (stageLock?.holdPlane) {
      stageLock.holdPlane(p)
      aircraftModel.place(p)
      lag = 0
      interpolate = false
    } else {
      // Sync aircraft weight & balance once per rendered frame rather than at 120 Hz.
      syncLoad()
      rest()
      parkedInside = mode === 'walk' && !!cover(aircraftModel.root.position)
      lag += dt
      const drawn = simStart / 1000
      while (lag >= step && !modal) {
        seaTime = lesson ? world.weather.time : drawn - (lag - step)
        // Keep the last two physics poses; the drawn pose from the previous frame is interpolated.
        const before: Mode = mode
        prevRoot.position.copy(physRoot.position)
        prevRoot.quaternion.copy(physRoot.quaternion)
        aircraftModel.place(p)
        tick()
        recorder?.step()
        if (before === mode) {
          physRoot.position.copy(aircraftModel.root.position)
          physRoot.quaternion.copy(aircraftModel.root.quaternion)
          if (!interpolate) {
            prevRoot.position.copy(physRoot.position)
            prevRoot.quaternion.copy(physRoot.quaternion)
          }
          interpolate = true
        }
        lag -= step
      }
    }
  } else lag = 0
  if (stageLock?.holdPlane) {
    stageLock.holdPlane(p)
    aircraftModel.place(p)
  }
  aircraftModel.pose(p, systems.read, modal ? 0 : dt, mode === 'flight', cockpit, mode !== 'home')
  systems.pose()
  // Physics runs in fixed 120 Hz steps, and a frame can hold 2 or 4 of them. Draw the airplane
  // between its last two physics states so its motion on screen is even every frame.
  if (interpolate && !modal) {
    const root = aircraftModel.root
    const a = clamp(lag / step)
    root.position.lerpVectors(prevRoot.position, physRoot.position, a)
    root.quaternion.slerpQuaternions(prevRoot.quaternion, physRoot.quaternion, a)
  }
  const seated = mode === 'flight' && cockpit
  // ── Career routing: the GPS, the chart and arrival follow the work in hand (career.leg). ──
  const leg = lesson ? undefined : career.leg(p.x, p.z)
  const legStrip = leg ? strips.findIndex((s) => s.name === leg.name) : -1
  if (legStrip >= 0) p.destination = legStrip
  // ── end career routing ──
  nav.update(modal ? 0 : dt, p, from, seated)
  listenForBeacon(dt)
  if (!modal && mode !== 'home') {
    const { hit } = jolts.update(dt, camera.position)
    if (comfort.reducedMotion) jolts.felt.pitch = jolts.felt.yaw = jolts.felt.roll = 0
    if (hit && !(mode === 'walk' && onFoot.aiming)) pad.knock(hit, now)
  }
  if (!modal) moveHead(dt)
  dot.style.display = mode !== 'home' && !modal ? 'block' : 'none'
  const words = mode === 'walk' && !modal ? (field.building ? field.hint(usingPad) : onFoot.hint(usingPad) || tapePlayers.hint(usingPad) || field.hint(usingPad)) : ''
  if (hint.textContent !== words) hint.textContent = words
  weatherDirector()
  if (mode !== 'home' && !modal) binocularStep(dt)
  if (mode !== 'home' && !modal) lookAround(dt)
  if (mode !== 'home' && !modal) onFoot.frame(dt, mode === 'walk', spot, lag)
  if (stageLock?.gaze) {
    orbit = stageLock.gaze[0]
    tilt = stageLock.gaze[1]
    lens = stageLock.gaze[2]
    head.set(0, 0, 0)
  }
  updateCamera()
  stageLock?.afterCamera?.(camera)
  // The title scene still animates. Leave production and fuel use frozen.
  field.frame(modal ? 0 : dt, freeze || lesson ? 0 : dt)
  const frostNow = mode === 'home' || modal ? 0 : Math.round(onFoot.body.cues.frost * 100) / 100
  if (frostNow !== frostShown) frost.style.opacity = String((frostShown = frostNow))
  onFoot.posePilot(mode === 'flight' && cockpit, mode === 'walk', modal ? 0 : dt)
  if (live && !modal) {
    live.radio.frame(
      dt,
      mode === 'walk' && !binoculars,
      seated,
      onFoot,
      aircraftModel.root,
      sound.muted ? undefined : sound.context,
      sound.bus('effects') ?? sound.mixer?.input,
    )
    watchCamera(dt)
  }
  if (!modal) career.update(dt, { mode, plane: p, camera, eye: camera.position })
  if (canInteract()) cockpitControls.look(camera)
  if (freeze || now > hudTimer) {
    hud()
    hudTimer = now + 75
  }
  world.weather.clock.setTime(stageLock?.hour ?? career.time().minutes / 60)
  if (mode === 'home') footer()
  const worldStart = performance.now()
  const simMs = worldStart - simStart
  // The local shadow map covers only 36 m either side of its focus.
  // Take it with the pilot when the parked Cub is left behind.
  world.plantWind.blast(aircraftModel.root, mode !== 'home' && systems.running ? systems.rpm : 0)
  world.update(camera, mode === 'walk' ? camera.position : aircraftModel.root.position)
  rooms.follow(scene, world.weather.sun, world.weather.incident)
  campfires.update(modal ? 0 : dt, onFoot.fires)
  fires.update(scene, modal ? 0 : dt, camera.position, world.weather.incident.g, world.weather.conditions)
  timber.update(freeze ? 0 : dt, camera.position)
  // The Super Cub's sound: engine, prop, wind, gear and stall warning, panned with the pilot's head.
  audioState.power = p.throttle
  audioState.speed = p.speed
  audioState.groundSpeed = p.groundSpeed
  audioState.run = !modal && mode !== 'home'
  audioState.drive = engineSound()
  audioState.crash = !!p.crash || p.faults.seized
  audioState.ground = p.ground
  audioState.wheels = p.wheelContacts
  if (!freeze && mode === 'flight' && !document.hidden) pad.feedback(p.wheelContacts, now, p.ground ? 0 : Math.max(p.buffetLeft, p.buffetRight))
  audioState.vy = p.vy
  audioState.pitch = p.pitch
  audioState.stallMargin = p.stallMargin
  audioState.buffetLeft = p.buffetLeft
  audioState.buffetRight = p.buffetRight
  audioState.heading = p.heading
  audioState.inside = mode === 'flight' && cockpit
  // Rain, snow, wind in the spruce and the river where the listener is, muffled under a roof: on
  // foot at their feet, in the cockpit when parked in the hangar, and in exterior view at the camera.
  const roof =
    mode === 'walk'
      ? cover(onFoot.feet())
      : cockpit
        ? p.ground
          ? cover(aircraftModel.root.position)
          : undefined
        : shelters.at(camera.position)
  const overheadCover = !roof ? 'open' : roof.kind === 'hangar' ? 'hangar' : 'shelter'
  Object.assign(audioState, ambience(world.weather, world.season(), camera.position, overheadCover, heard))
  softSound(world.weather, p, heard.altitudeAgl, overheadCover, mode === 'flight' && cockpit, softLevels)
  softBeds.update(freeze || sound.muted ? undefined : sound.bus('environment'), softLevels)
  peal(freeze || sound.muted ? undefined : sound.bus('environment'), overheadCover)
  sound.headset = cockpitControls.state.headset
  sound.update(audioState)
  hearPlace()
  tapeFrame.run = !freeze
  tapeFrame.seated = seated
  tapeFrame.door = cockpitControls.state.doorLatched ? 0 : 1
  tapeFrame.volts = systems.read.busPowered ? systems.read.busVolts : 0
  tapePlayers.update(freeze ? 0 : dt, tapeFrame, mode === 'walk' && !modal && !field.building)
  systems.tape = tapePlayers.drawing
  wildlifeWind.x = world.weather.conditions.wx
  wildlifeWind.z = world.weather.conditions.wz
  if (dog.brain.mode !== 'aboard') {
    wildlifeDog.x = dog.brain.x
    wildlifeDog.z = dog.brain.z
    wildlifeDog.alert = dog.brain.mode === 'alert'
    wildlifeEnv.dog = wildlifeDog
  } else {
    wildlifeEnv.dog = undefined
  }
  wildlifeEnv.sun = world.weather.clock.sun.y
  wildlifeEnv.day = career.time().minutes / 1440
  if (mode === 'walk') ways.update(freeze ? 0 : dt, onFoot.feet())
  wildlife.update(
    freeze ? 0 : dt,
    camera,
    p,
    mode === 'walk',
    ((world.weather.clock.time % 24) + 24) % 24,
    wildlifeEnv,
  )
  wildScene.season = world.season().name
  wildScene.hour = world.weather.clock.time
  wildScene.wind = Math.hypot(wildlifeWind.x, wildlifeWind.z)
  wildScene.rain = world.weather.conditions.rain
  wildScene.temp = world.weather.conditions.temp - 0.0065 * Math.max(0, camera.position.y)
  wildScene.bear = wildlife.bearNear(camera.position, 90) ? 1 : 0
  wildScene.engine = systems.read.running ? smooth(500, 60, camera.position.distanceTo(aircraftModel.root.position)) : 0
  camera.getWorldQuaternion(wildEar.quaternion)
  wildEar.cabin = mode === 'flight' && cockpit
  wild.update(freeze || mode === 'home' ? 0 : dt, wildScene)
  const priorDogMass = dog.payload
  const known = career.model().state.discoveries
  const discovery = !stageLock && !freeze && mode === 'walk' && !cockpit
    ? discoveryNear(world.sites, known ?? [], camera.position, world.season()) : undefined
  if (discovery?.found) career.discover(discovery.found.id)
  nav.notes(world.sites, stageLock ? undefined : career.model().state.discoveries)
  dog.update(freeze ? 0 : dt, camera, p, mode === 'walk' && !cockpit, !cockpitControls.state.doorLatched,
    world.weather.conditions, world.weather.wetness, !!stageLock, discovery?.target ?? discovery?.lead)
  if (dog.payload !== priorDogMass || !loaded) syncLoad()
  // ── A bear or a moose that reaches the pilot on foot hits them (wildlife.threat); enough blows end the walk. ──
  if (mode === 'walk' && !modal && wildlife.threat > 0 && onFoot.hurt(wildlife.threat) <= 0) mauled()
  world.weather.update(
    camera,
    mode === 'flight' && cockpit ? aircraftModel.root : undefined,
    freeze || sound.muted ? undefined : sound.bus('effects'),
  )
  impacts(freeze)
  if (!modal && !lesson) wreckStep(dt)
  effects.update(freeze && !p.crash ? 0 : dt, p, mode === 'home' ? { rpm: 0, running: false } : systems, seated, mode === 'walk',
    { eye: camera.position, sun: world.weather.clock.sun.y })
  if (!lesson) tracks.update(career.time().minutes, trackAir, Math.max(world.weather.wetness, tracks.soak()), camera.position)
  const { fresh, blowX, blowZ, crust, damp, glaze } = tracks.exposure
  world.weather.lying.set(fresh, tracks.soak(), blowX, blowZ)
  world.weather.lain.set(crust, damp, glaze, tracks.exposure.frozen ? tracks.held() : 0)
  aircraftModel.illuminate(camera, world.weather, seated, systems.read.busPowered)
  const renderStart = performance.now()
  const worldMs = renderStart - worldStart
  timedRender()
  world.rendered?.()
  const liveStart = performance.now()
  const renderMs = liveStart - renderStart
  live?.afterRender()
  const frameEnd = performance.now()
  const liveMs = frameEnd - liveStart
  const rawCpuMs = frameEnd - frameStart
  if (stageRecording) stageCpu.push(rawCpuMs)
  cpuMs += (rawCpuMs - cpuMs) * 0.05
  perfTelemetry.recordFrame({
    rafMs: rawRafMs,
    callbackDelayMs: rawCallbackDelay,
    cpuMs: rawCpuMs,
    simMs,
    worldMs,
    renderMs,
    liveMs,
    frozen: false,
  })
  if (!modal) flushPerf(dt)
  raf = requestAnimationFrame(frame)
}
// What the career keeps of a flight or a walk, and a code swap or reload carries on from.
type Snapshot = ReturnType<typeof snapshot>
function snapshot() {
  return {
    mode,
    cockpit,
    practice,
    from,
    paused: modal === 'pause' || modal === 'help' || modal === 'orders' || modal === 'settings' || modal === 'flight-page',
    plane: p.snapshot(),
    ground: altitude(p.x, p.z),
    air: world.weather.carry(),
    switches: { ...cockpitControls.state },
    start,
    systems: systems.snapshot(),
    onFoot: onFoot.snapshot(),
    dog: dog.snapshot(),
    tilt,
    orbit,
    zoom,
    lens,
    binoculars,
    usingPad,
  }
}
// Go on from where the career left the airplane and the pilot. False if there is nowhere to go on
// from: the title, a crash, or land that is no longer as it was (see career/resurvey).
function goOn() {
  const s = career.model().state.parked as Snapshot | undefined
  if (!s) return false
  try {
    if (setDown(s)) return true
  } catch (error) {
    console.error(error)
  }
  strayed = true
  return false
}
let strayed = false // the career had a place to go on from, and it could not be used
function setDown(s: Snapshot) {
  const { x, z } = s.plane
  if (!(x > worldBounds.minX && x < worldBounds.maxX && z > worldBounds.minZ && z < worldBounds.maxZ)) return false
  if (!(Math.abs(altitude(x, z) - s.ground) < 2)) return false
  onFoot.restore(s.onFoot)
  dog.restore(s.dog)
  from = strips[s.from] ? s.from : 0
  practice = false // older saves could park a practice flight in the real career
  p.restore(s.plane)
  if (!strips[p.destination]) p.destination = from === 0 ? 1 : 0
  // Transient wheel-contact impact counters belong to the live session, not restored history.
  p.wheelContacts = p.wheelContacts.map((w) => ({ ...w, impacts: 0, touchdown: 0 }))
  world.weather.resume(s.air)
  Object.assign(cockpitControls.state, s.switches)
  start = s.start
  systems.restore(s.systems)
  aircraftModel.place(p)
  resting = p.ground && p.groundSpeed < 0.3 ? { ground: s.ground, until: performance.now() + 20000 } : undefined
  setMode(s.mode)
  // onFoot snapshots drop any in-flight climb transition, so a restored walk is always outside.
  cockpit = s.mode === 'walk' ? false : s.cockpit
  usingPad = s.usingPad
  orbit = s.orbit
  zoom = s.zoom
  lens = s.lens
  binoculars = s.binoculars
  tilt = s.tilt
  nav.setJob(from, p.destination)
  if (s.paused) pause()
  return true
}
// The finest ground is worked out again after a reload. Until it is all there, an airplane parked on
// it is kept standing on whatever has arrived, rather than dropped or thrown by the change.
let resting: { ground: number; until: number } | undefined
function rest() {
  if (!resting || mode !== 'flight') return
  if (p.groundSpeed > 0.5 || performance.now() > resting.until) return void (resting = undefined)
  const ground = altitude(p.x, p.z)
  if (Math.abs(ground - resting.ground) > 0.005) {
    p.place(p.x, p.z, p.heading)
    resting.ground = ground
  } else if (!world.ready || world.ready().settled) resting = undefined
}
function saveField() {
  if (mode === 'home' || lesson) return
  field.flush()
  career.model().state.tracks = tracks.serialize()
  career.model().state.brokenTrees = brokenStems.save()
  career.save()
}
// The flight and the career are one save, so a reload of any length picks both up together. A live
// session goes straight back to it; otherwise the title offers it.
const reloadKey = 'gg-reload'
// Give the next page the GPU memory now, unless the browser is keeping this page alive.
on('pagehide', (event) => {
  if (!event.persisted) {
    renderer.dispose()
    renderer.forceContextLoss()
  }
  if (mode === 'home' || lesson) return
  saveField()
  try {
    if (live) sessionStorage.setItem(reloadKey, career.model().state.stamp ?? '')
  } catch {
    /* The title still offers to carry on. */
  }
})
function reloaded() {
  try {
    const stamp = sessionStorage.getItem(reloadKey)
    sessionStorage.removeItem(reloadKey)
    return !!stamp && stamp === career.model().state.stamp
  } catch {
    return false
  }
}
// Leaving the tab saves too, so another one opens on the latest progress.
const hide = () => document.hidden && saveField()
document.addEventListener('visibilitychange', hide)
off.push(() => document.removeEventListener('visibilitychange', hide))
on('storage', (e) => {
  if (e.key !== null && !e.key.startsWith(saveKey)) return
  career.check()
  if (mode !== 'home') return
  career.catchUp()
  title()
})
let raf = 0
// ── Development inspection handle for playtests (like src/player's __onFoot). ──
if (import.meta.env.DEV)
  (globalThis as { __gg?: object }).__gg = {
    plane: p, tracks, scene, effects, camera, renderer, aircraftModel, career, systems, nav, world, wildlife, dog, cockpitControls, onFoot,
    build: { ...field.api, body: () => ({ ...onFoot.body.state, cues: { ...onFoot.body.cues } }) },
    state: () => ({ mode, cockpit, modal, from, practice, scale }),
    launch,
    home,
    collision,
    controls: () => listControls(document, [...cockpitControls.list(), ...tapePlayers.list()]),
    tapes: tapePlayers,
    perf: () => lastPerf,
    frameTimes: () => perfTelemetry.last(),
    land: { altitude, strips, bounds: worldBounds },
    tape: {
      async start() {
        const { TapeRecorder } = await import('./record/tape')
        tape = new TapeRecorder(p)
      },
      stop() {
        const taped = tape?.tape
        tape = undefined
        return taped
      },
      replay: async (taped: import('./record/tape').Tape) => (await import('./record/tape')).replay(taped) ?? 'identical',
    },
    ready: world.ready,
    settle: world.settle,
    water: world.waterControls,
    season: world.season,
    aov: (mode: string | number) => world.setAov?.(mode) ?? 0,
    inspect(nx = 0.5, ny = 0.5) {
      camera.updateMatrixWorld()
      const ndcX = nx * 2 - 1
      const ndcY = 1 - ny * 2
      const origin = camera.position.clone()
      const dir = new T.Vector3(ndcX, ndcY, 0.5).unproject(camera).sub(origin).normalize()
      let prevT = 0, hitT = -1
      for (let t = 2; t <= 24000; ) {
        const px = origin.x + dir.x * t
        const py = origin.y + dir.y * t
        const pz = origin.z + dir.z * t
        if (py <= altitude(px, pz)) {
          let lo = prevT, hi = t
          for (let k = 0; k < 14; k++) {
            const mid = 0.5 * (lo + hi)
            const mx = origin.x + dir.x * mid, my = origin.y + dir.y * mid, mz = origin.z + dir.z * mid
            if (my <= altitude(mx, mz)) hi = mid
            else lo = mid
          }
          hitT = 0.5 * (lo + hi)
          break
        }
        prevT = t
        t += Math.max(4, t * 0.015)
      }
      if (hitT < 0) return { hit: false }
      const x = origin.x + dir.x * hitT
      const y = altitude(x, origin.z + dir.z * hitT)
      const z = origin.z + dir.z * hitT
      const hStep = 10
      const nxG = altitude(x - hStep, z) - altitude(x + hStep, z)
      const nzG = altitude(x, z - hStep) - altitude(x, z + hStep)
      const nVec = new T.Vector3(nxG, 2 * hStep, nzG).normalize()
      const sunDir = world.weather.clock.sun
      const vFov = (camera.fov * Math.PI) / 180
      const pixelFootprintM = (2 * hitT * Math.tan(vFov * 0.5)) / Math.max(1, renderer.domElement.height)
      const eco = ecology(x, z)
      return {
        hit: true,
        world: [+x.toFixed(1), +y.toFixed(1), +z.toFixed(1)],
        distanceM: +hitT.toFixed(1),
        pixelFootprintM: +pixelFootprintM.toFixed(2),
        slopeY: +nVec.y.toFixed(4),
        sunFacing: +nVec.dot(sunDir).toFixed(4),
        bankDistM: +bank(x, z).toFixed(1),
        survey: Boolean(worldReady),
        ecology: eco ?? null,
      }
    },
    stage: {
      lock(spec: StageLock & { mode?: Mode; cockpit?: boolean; day?: number } | null) {
        world.resetReadiness?.()
        const hadScaleLock = stageLock?.scale !== undefined
        const wasLocked = !!stageLock
        if (spec && !wasLocked) {
          preLockWeather = { mode: world.weather.snapshotMode(), preset: sky.preset }
        }
        stageLock = spec
        if (!spec) {
          sky.next = 0
          if (preLockWeather) {
            world.weather.restoreMode(preLockWeather.mode)
            sky.preset = preLockWeather.preset
            if (!preLockWeather.mode.manual) weatherDirector()
            preLockWeather = null
          } else {
            world.weather.set(forecast, 0)
            if (forecast !== 'auto') sky.preset = forecast
          }
        }
        if (!spec || spec.scale === undefined) {
          if (hadScaleLock) {
            scale = qualityGovernor.status().scale
            pipeline.resize(scale)
            lastGpuSampleMs = 0
            pendingGovernorDtMs = 0
          }
          if (!spec) return
        }
        if (spec.mode && spec.mode !== mode) setMode(spec.mode)
        if (spec.cockpit !== undefined) cockpit = spec.cockpit
        if (spec.preset) {
          sky.preset = spec.preset
          world.weather.set(spec.preset, 0)
        }
        if (spec.scale !== undefined) {
          scale = clamp(spec.scale, 0.25, 1)
          pipeline.resize(scale)
        }
        if (spec.holdPlane) {
          spec.holdPlane(p)
          aircraftModel.place(p)
        }
        if (spec.hour !== undefined) world.weather.clock.setTime(spec.hour)
      },
      record(active: boolean) {
        stageRecording = active
        if (active) {
          stageGpu.length = 0
          stageCpu.length = 0
        }
        return {
          gpuMs: [...stageGpu],
          cpuMs: [...stageCpu],
          calls: renderer.info.render.calls,
          tris: renderer.info.render.triangles,
          scale,
          gpuSupported: gpuTimer.supported,
        }
      },
      waitFrames(count: number) {
        return new Promise<void>((resolve) => {
          let left = Math.max(1, count)
          const stepFrame = () => (--left <= 0 ? resolve() : requestAnimationFrame(stepFrame))
          requestAnimationFrame(stepFrame)
        })
      },
    },
  }
// ── end inspection handle ──
const parked = live && (carried.career || reloaded()) ? (career.model().state.parked as Snapshot | undefined) : undefined
await comeTo(parked)
if (parked && goOn()) career.play(!!carried.career)
else home()
nav.setJob(from, p.destination)
if (!carried.scene) {
  aircraftModel.pose(p, systems.read, 0, false, false)
  const initialFocus = new T.Vector3(p.x, p.y, p.z)
  camera.position.set(p.x + 2, p.y + 1.5, p.z + 4)
  world.update(camera, initialFocus)
  world.weather.update(camera, aircraftModel.root)
  aircraftModel.illuminate(camera, world.weather, true, true)
  await pipeline.precompile(camera)
}
// Release consumed HMR carry-over references so replaced worlds, scenes,
// physics worlds, and snapshots are not pinned in import.meta.hot.data.
for (const key of Object.keys(carried)) delete (carried as Record<string, unknown>)[key]
visible('loading', false)
canvas.addEventListener('webglcontextlost', () => {
  $('loading').textContent = 'Graphics interrupted. If the view stays blank, close other 3D apps and reload.'
  visible('loading', true)
})
canvas.addEventListener('webglcontextrestored', () => visible('loading', false))
raf = requestAnimationFrame(frame)
if (live && import.meta.hot) {
  const hot = import.meta.hot
  // Vite finds the boundary by this literal call, so it cannot go through `hot`.
  import.meta.hot.accept()
  hot.dispose((data: Partial<Carry>) => {
    cancelAnimationFrame(raf)
    live.radio.detach()
    pipeline.dispose()
    campfires.dispose()
    fires.dispose()
    gpuTimer.dispose()
    perfTelemetry.dispose()
    nav.root.removeFromParent()
    effects.dispose()
    softBeds.dispose()
    damageSound.dispose()
    surroundings?.dispose()
    dog.dispose()
    wildlife.dispose()
    wild.dispose()
    if (lesson) {
      endLesson()
      mode = 'home'
    }
    systems.dispose()
    tapePlayers.dispose()
    release(nav.root)
    for (const remove of off) remove()
    field.flush()
    field.dispose()
    career.model().state.tracks = tracks.serialize()
    career.model().state.brokenTrees = brokenStems.save()
    tracks.dispose()
    const careerState = career.snapshot()
    career.dispose()
    Object.assign(data, {
      renderer,
      pad,
      sound,
      live,
      scene,
      landscape,
      world,
      collision,
      aircraft,
      aircraftModel,
      career: careerState,
      forecast,
      sky,
    })
    onFoot.dispose()
  })
}
