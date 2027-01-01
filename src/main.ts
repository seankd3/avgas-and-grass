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
import { createNavigation } from './nav'
import { chart } from './nav/chart'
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
import { createSettings, type Choice, type Step } from './ui/settings'
import { clockTime, skyName, whereabouts } from './ui/whereabouts'
import { listControls } from './ui/tree'
import { Sound, type AudioState } from './audio'
import type { EngineOutput } from './audio/engine'
import { configurations, createSystems, UNUSABLE_FUEL, type Start } from './systems'
import { onFoot as walkAround } from './player/onfoot'
import { slide } from './player/slide'
import { roaming, strayed as offLand } from './roam'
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
import { presets, type Preset, type Regional } from './weather/atmosphere'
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
  // Asking whether a shader compiled waits for it.
  renderer.debug.checkShaderErrors = import.meta.env.DEV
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
/** Say what is being made ready, and let the page show it before getting on with it. */
const stage = (doing: string) => {
  if (carried.scene) return
  $('loading').textContent = doing
  // A hidden page draws nothing, so there is nothing to wait for.
  return document.hidden ? undefined : new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)))
}
await stage('Raising the mountains…')
const world = keepWorld ? carried.world! : landscape(scene, renderer, activeQuality)
await stage('Rolling out the airplane…')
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
await stage('Opening the office…')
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
  muted: () => sound.muted,
  radioOut: () => sound.mixer?.voices,
  radioPowered: () => systems.read.busPowered,
  engineRunning: () => systems.running,
  // Hold radio lines while the crew radio is listening or speaking.
  quiet: () => !live?.talking,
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
world.weather.stripWind = (strip) => {
  const w = career.model().weatherAt(strip)
  return { x: w.windX, z: w.windZ }
}
// Sample twice a second and interpolate over the next half second. Gusts
// and the aircraft's interaction with the air still run at the physics rate.
function weatherDirector() {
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
await stage('Waking the valley…')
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
const sunward = new T.Vector3()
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
  sun: () => sunward.subVectors(world.weather.sun.position, world.weather.sun.target.position).normalize(),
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
pipeline.setViewModel(onFoot.viewRig, onFoot.figure)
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
  career.strike(s)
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
  // The crew radio's voice: over VHF into the headset in the cockpit, from the set on the glove outside.
  live.output = () => {
    const ctx = sound.context,
      node = sound.bus(cockpit && mode === 'flight' ? 'radio' : 'people')
    return ctx && node ? { ctx, node } : undefined
  }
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
  world.resetReadiness?.()
  frozen = false
  interpolate = false
  lag = 0
  mode = next
  modal = ''
  veil(0)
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
  selectButton()
  if (next !== 'home') sound.start()
}
// The title's foot: the career's local time and the weather outside.
let footerText = ''
function footer() {
  const text = clockTime(career.time().minutes) + '\u00a0·\u00a0' + skyName(sky.preset)
  if (text !== footerText) $('when').textContent = footerText = text
  lamp()
}
// Paper takes the hour's light: full by day, and at night no more than a lamp in the cabin gives it.
let lit = -1
function lamp() {
  const light = Math.round(smooth(-0.14, 0.04, world.weather.clock.sun.y) * 20) / 20
  if (light !== lit) document.body.style.setProperty('--day', String((lit = light)))
}
function home() {
  // The workshop opens from the title, where pagehide skips the inactive career.
  if (mode !== 'home') field.flush()
  career.leave()
  career.catchUp()
  onFoot.body.reset()
  effects.reset()
  world.weather.resetAircraft()
  career.resetFlight()
  p.floats &&= career.model().state.upgrades.includes('floats') // another career's airplane may have none
  p.skis &&= career.model().state.upgrades.includes('skis')
  standHome()
  aircraftModel.place(p)
  dog.reset()
  syncLoad()
  cockpit = false
  practice = false
  from = 0
  setMode('home')
  landing = { since: performance.now(), lit: landComing() ? Infinity : 0, quiet: 0, drawn: 0, ground: altitude(p.x, p.z) }
  veil(landing.lit ? 1 : 0)
  title()
  const news = career.news()
  if (strayed) news.push(`N72AK could not be set down where you left it. It is parked at ${strips[0].name}.`)
  strayed = false
  if (news.length)
    dialog('notice', 'Spruce Creek Air Service', 'Before you fly',
      news.map((line) => '<p>' + line.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>').join(''), [['Understood', resume]])
}
/** Whether the detailed land about the title's airplane has still to be brought back. */
const landComing = () => roaming() || offLand(p.x, p.z)
// The title goes on being drawn until the last of the land about it is in. It stays dark only while the detailed
// land is another place's, and never for more than ten seconds.
let landing = { since: 0, lit: 0, quiet: 0, drawn: 0, ground: 0 }
function arrived(dt: number) {
  const { render, memory } = renderer.info, drawn = render.triangles + memory.geometries, at = landing, ground = altitude(p.x, p.z)
  const now = performance.now(), age = now - at.since
  at.quiet = drawn === at.drawn && !landComing() ? at.quiet + dt : 0
  at.drawn = drawn
  // The airplane stands on whatever ground has come.
  if (Math.abs(ground - at.ground) > 0.002) {
    at.ground = ground
    standHome()
    aircraftModel.place(p)
  }
  if (at.lit === Infinity && (!landComing() || age > 10000)) at.lit = now
  const dark = at.lit === Infinity ? 1 : clamp(1 - (now - at.lit) / 700)
  veil(dark)
  return (at.quiet > 3 && !dark) || age > 60000
}
/** Stands the airplane at home. A damaged one is let down onto what is left of its legs, and is hurt no further. */
function standHome() {
  p.reset()
  const damage = p.damage = career.damage
  if (!Damage.damaged(damage)) return
  p.damage = structuredClone(damage)
  const moving = () => Math.max(Math.abs(p.vy), Math.abs(p.rollRate), Math.abs(p.pitchRate)) > 0.02
  for (let i = 0; i < 360 && (i < 30 || moving()); i++) p.tick({ ...neutral, rpm: 0, empty: true })
  p.damage = damage
  p.impacts.events.length = 0
}
let veiled = 0
function veil(amount: number) {
  if (amount !== veiled) canvas.style.opacity = amount ? String(1 - amount) : ''
  veiled = amount
}
function title() {
  visible('resume', !!career.model().state.parked)
  selectButton()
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
}
function launch(origin = 0, approach = false, how = start) {
  career.play()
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
  if (!approach) resting = { ground: altitude(p.x, p.z), until: performance.now() + 20000 }
  dog.reset()
  syncLoad()
  Object.assign(cockpitControls.state, cockpitState(), configurations[start])
  resetSystems(start, approach)
  nav.setJob(from, p.destination)
  // The game is flown from the pilot's seat. C toggles chase view. Y stows the GPS.
  cockpit = true
  setMode('flight')
}
// On foot (src/player): climb out of the seat, or start the walk beside the aircraft.
function walk() {
  if (!p.parked) return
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
  selectButton(0, titleRow)
}
function dialog(
  name: string,
  subtitle: string,
  title: string,
  detail: string,
  choices: Choice[],
  at = 0, // the choice to select, or -1 for none
) {
  if (!modal && mode === 'home') titleRow = rowIndex()
  modal = name
  if (name === 'orders' && document.pointerLockElement === canvas) document.exitPointerLock()
  const long = name === 'orders' || name === 'settings'
  $('overlay').classList.toggle('manual', name === 'help')
  $('overlay').classList.toggle('orders', long)
  keys.clear()
  drag = false
  lamp()
  visible('overlay', true)
  $('eyebrow').textContent = subtitle
  $('heading').textContent = title
  if (long) $('detail').textContent = detail
  else $('detail').innerHTML = detail
  $('options').replaceChildren(...choices.map(menuRow))
  // A hidden article has no scroll box. Reset it after showing the new contents.
  $('overlay').querySelector('article')!.scrollTop = 0
  selectButton(0, at)
}
function menuRow([caption, act, shows]: Choice) {
  const el = document.createElement('button')
  const part = (tag: string, text: string) => el.appendChild(document.createElement(tag)).append(text)
  part('span', caption)
  if (shows?.value !== undefined) {
    if (shows.steps) part('i', '◀')
    part('b', shows.value)
    if (shows.steps) part('i', '▶')
    el.setAttribute('aria-label', caption + ' · ' + shows.value)
  }
  el.classList.toggle('steps', !!shows?.steps)
  el.classList.toggle('opens', !!shows?.opens)
  el.onclick = (e) => {
    // The marks either side of a value step that way. The rest of the row goes round.
    const mark = (e.target as Element).closest('i')
    act(mark ? (mark === el.querySelector('i') ? -1 : 1) : undefined)
  }
  if (shows?.steps) stepper.set(el, act)
  return el
}
const stepper = new WeakMap<HTMLButtonElement, (by: Step) => void>()
let titleRow = 0 // the title's row to come back to when a page over it closes
let backToPause = -1 // the pause page's row to come back to, or -1 when the page was not opened from it
function dismiss() {
  if ((modal === 'orders' || modal === 'settings') && pageBack) return pageBack()
  const row = modal === 'help' ? backToPause : -1
  resume()
  if (row >= 0) pause(row)
}
function help() {
  // Each action by the player's own keys and buttons, flying (f, fx) and on foot (w, wx).
  const named = (device: 'keys' | 'pad', at: Place) => (...slots: string[]) =>
    slots.map((s) => bindings.name(device, at, s).replace('<', '&lt;')).join(' / ')
  const f = named('keys', 'flight'), fx = named('pad', 'flight'), w = named('keys', 'foot'), wx = named('pad', 'foot')
  backToPause = modal === 'pause' ? rowIndex() : -1
  dialog(
    'help',
    'Flight manual  /  N72AK',
    'Controls',
    [
      ['Action', 'Keyboard', 'Xbox'],
      ['In the air'],
      ['Throttle up / down', f('KeyW', 'KeyS'), fx('rt', 'lt')],
      ['Nose up / down', f('ArrowDown', 'ArrowUp'), 'Left stick ↓ / ↑'],
      ['Bank or steer', f('KeyA', 'KeyD') + ' or ' + f('ArrowLeft', 'ArrowRight'), 'Left stick ← / →'],
      ['Rudder: tap to nudge, hold for full', f('KeyQ', 'KeyE'), fx('lb', 'rb')],
      ['Brakes (with rudder, more on that side)', f('Space'), fx('a')],
      ['Flaps down / up a notch', f('Period', 'Comma'), fx('right', 'left')],
      ['Trim nose down / up', f('BracketLeft', 'BracketRight'), fx('up', 'down')],
      ['Seeing and reading'],
      ['Look around', 'Drag mouse', 'Right stick'],
      ['Recentre the view', '—', 'Hold ' + fx('y') + ' + ' + fx('right')],
      ['Binoculars', f('KeyZ'), fx('rightStick')],
      ['Cockpit / chase', f('KeyC'), '—'],
      ['Chase zoom', 'Wheel', '—'],
      ['Raise / lower chart', f('KeyK'), fx('b')],
      ['Stow / mount GPS', '—', 'Tap ' + fx('y')],
      ['GPS page', f('KeyG'), fx('a') + ' on PAGE'],
      ['Next waypoint', f('KeyN'), fx('a') + ' on WPT'],
      ['Plot / erase job', f('KeyP'), fx('a') + ' on ENT / raised chart'],
      ['Hands on the airplane'],
      ['Work the control under the dot', f('Enter') + ' / click', fx('a') + ' or ' + fx('leftStick')],
      ['Starter (key held on START)', 'Hold ' + f('Enter') + ' on the key', 'Hold ' + fx('a') + ' on the key'],
      ['Prime one stroke', f('Enter') + ' to pull, again to push', fx('a') + ' to pull, ' + fx('a') + ' to push'],
      ['Flap lever by hand: down / up', 'Tap / hold ' + f('Enter'), 'Tap / hold ' + fx('a')],
      ['Mixture / friction', 'Tap ' + f('Enter'), 'Hold ' + fx('leftStick') + ' + left stick ↑ / ↓'],
      ['Climb out', f('KeyF'), fx('x') + ', or ' + fx('a') + ' on the door'],
      ['On foot'],
      ['Walk / sprint', ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((k) => w(k)).join(' ') + ' / ' + w('ShiftLeft'), 'Left stick / ' + wx('leftStick')],
      ['Use what the dot is on', w('KeyE'), wx('a')],
      ['Jump / crouch', w('Space', 'KeyC'), wx('lb', 'b')],
      ['Aim / fire', 'Right / left mouse', wx('lt', 'rt')],
      ['Dig, lay a board or push (empty hands)', 'Left mouse', wx('rt')],
      ['Reload or pour / drop', w('KeyR', 'KeyQ'), wx('x', 'down')],
      ['Switch what you hold', w('Digit1') + ', ' + w('Digit2') + ', ' + w('Digit3'), wx('y')],
      ['Building'],
      ['Build / multimeter', w('KeyV', 'KeyM'), 'Tap / hold ' + wx('right')],
      ['Put down / turn', 'Click or ' + w('Enter') + ' / ' + w('KeyQ') + ' ' + w('KeyE'), wx('a') + ' or ' + wx('rt') + ' / ' + wx('lb') + ' ' + wx('rb')],
      ['Previous / next thing', w('BracketLeft', 'BracketRight'), wx('lt', 'y')],
      ['Stake strip / take down', w('KeyX', 'Backspace'), wx('x', 'down')],
      ['Save the build to Workshop', w('KeyK'), '—'],
      ['Field workshop', w('KeyO'), 'Menu → Field workshop'],
      ['Radio and freight'],
      ['Flight Service at GPS waypoint', f('KeyJ'), '—'],
      ['Parked: hold / divert freight for waypoint', 'Shift + ' + f('KeyJ'), '—'],
      ['At origin: return waypoint freight', 'Shift + ' + f('KeyU'), '—'],
      ...(live
        ? [
            ['Crew radio microphone, flying', f('KeyV'), 'Hold ' + fx('y') + ' + ' + fx('left')],
            ['Crew radio / microphone, on foot', w('KeyJ') + ' / —', wx('up', 'left')],
          ]
        : []),
      ['Any time'],
      ['Pause / restart', 'Esc / ' + f('KeyR'), 'Menu → Restart'],
      ['Sound on / off', f('KeyM') + ' in the air', 'Menu → Settings'],
      ['Controls', f('KeyH'), fx('view')],
    ]
      .map(([action, key, xbox]) =>
        key === undefined ? '<h3>' + action + '</h3>' : '<p><span>' + action + '</span><b>' + key + '</b><b>' + xbox + '</b></p>')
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
    if (backToPause >= 0) pause(backToPause)
  },
  bindings,
  comfortSettings,
  {
    get muted() {
      return sound.muted
    },
    set muted(off) {
      sound.muted = off
    },
    get full() {
      return !!document.fullscreenElement
    },
    fill: (full) =>
      (full ? document.documentElement.requestFullscreen() : document.exitFullscreen()).then(() => true, () => false),
  },
)
function openSettings() {
  backToPause = modal === 'pause' ? rowIndex() : -1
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
function pause(at = 0) {
  if (modal || mode === 'home') return
  dialog(
    'pause',
    'N72AK  /  ' + p.footing,
    'Paused',
    whereabouts(
      {
        x: camera.position.x,
        z: camera.position.z,
        feet: Math.max(0, p.agl) * ft,
        doing: mode === 'walk' ? 'walking' : p.parked ? 'parked' : p.ground ? 'rolling' : 'flying',
      },
      strips,
    ) + '<br>' + clockTime(career.time().minutes) + ', ' + skyName(sky.preset) + '.',
    [
      ['Resume', resume],
      ...(mode === 'walk' ? [['Field workshop', workOrders, { opens: true }] as Choice] : []),
      ['Controls', help, { opens: true }],
      ['Settings', openSettings, { opens: true }],
      ['Restart', () => launch(from, practice)],
      ['Restart cold and dark', () => launch(from, false, 'cold')],
      ['Main menu', home],
    ],
    at,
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
    try {
      const record = 'gg-time-' + from + '-' + practice
      localStorage.setItem(record, String(Math.min(p.time, Number(localStorage.getItem(record)) || Infinity)))
    } catch {
      /* Persistence may be disabled. */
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
// The title is the cover of the airplane's own chart, with the next fold of the print showing past it.
void chart().then(({ sheet }) => {
  const leaf = $('leaf') as HTMLCanvasElement, c = leaf.getContext('2d')!
  c.drawImage(sheet, 560, 146, leaf.width, leaf.height, 0, 0, leaf.width, leaf.height)
  // It leans away from the light, darkest in the crease.
  const shade = c.createLinearGradient(0, 0, leaf.width, 0)
  for (const [at, color] of [[0, '#1c120ce0'], [0.12, '#2a1c1296'], [0.6, '#2a1c1255'], [1, '#2a1c1230']] as const) shade.addColorStop(at, color)
  c.fillStyle = shade
  c.fillRect(0, 0, leaf.width, leaf.height)
  leaf.className = 'printed'
}, () => {}) // Without a print the cover stands alone.
$('resume').onclick = carryOn
$('start').onclick = () => launch(0, false, 'running')
$('cold').onclick = () => launch(0, false, 'cold')
$('practice').onclick = () => launch(0, true)
$('walk').onclick = startWalk
$('settings').onclick = openSettings
$('workshop').onclick = () => location.assign('./workshop.html')
$('pause').onclick = () => pause()
document.querySelectorAll<HTMLButtonElement>('.help').forEach((btn) => (btn.onclick = help))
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

// One row is chosen at a time, whichever of the controller, the arrow keys and the pointer chose it last.
let selected: HTMLButtonElement | undefined
const menuRows = () => [...document.querySelectorAll<HTMLButtonElement>(modal ? '#options button' : '.actions button:not([hidden])')]
const rowIndex = () => Math.max(0, menuRows().indexOf(selected!))
function select(row?: HTMLButtonElement) {
  if (row === selected) return
  selected?.classList.remove('pad-selected')
  selected = row
  row?.classList.add('pad-selected')
  row?.focus({ preventScroll: true })
}
function selectButton(delta = 0, at = 0) {
  if (!modal && mode !== 'home') return select()
  const rows = menuRows()
  const row = rows[delta ? (rowIndex() + delta + rows.length) % rows.length : at]
  select(row)
  if (modal && modal !== 'help') row?.scrollIntoView({ block: 'nearest' })
}
/** Left or right on the chosen row. False when that row has nothing to step. */
function stepRow(by: Step) {
  const step = selected && stepper.get(selected)
  step?.(by)
  return !!step
}
function inputDevice(controller: boolean) {
  if (usingPad === controller) return
  usingPad = controller
  document.body.classList.toggle('xbox', controller)
  $('pause').textContent = controller ? 'Menu · Pause' : 'Esc · Pause'
  $('hudHelp').querySelector('button')!.textContent = prompt('flight', controller, 'view', 'KeyH') + ' · Controls'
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
  pad.read(controllers())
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
  else if (side && (modal || mode === 'home') && stepRow(side as Step)) return
  else if (side < 0) live?.toggleMic()
  else if (side > 0 && seated) recentre = { orbit, tilt, t: 0 }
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
on('pointermove', (e) => {
  if ((!modal && mode !== 'home') || !(e.movementX || e.movementY)) return
  inputDevice(false)
  const row = (e.target as Element).closest?.<HTMLButtonElement>('#options button, .actions button')
  if (row) select(row)
})
on('focusin', (e) => {
  if (e.target instanceof HTMLButtonElement && menuRows().includes(e.target)) select(e.target)
})
if (live) {
  // Browsers start audio suspended after a live reload until the next click or key press.
  const wakeSound = () => mode !== 'home' && sound.start()
  on('pointerdown', wakeSound)
  on('keydown', wakeSound)
}
on('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
  if (e.repeat) {
    // A key held from before a page opened must not choose from it.
    if (modal && e.code === 'Enter') e.preventDefault()
    return
  }
  if (settings.key(e.code)) return e.preventDefault()
  const k = modal || mode === 'home' ? e.code : bindings.key(place(), e.code)
  inputDevice(false)
  // On foot, V builds and M takes out the multimeter (src/build); in the air they mute and talk.
  if (mode === 'walk' && !modal && field.key(k)) return e.preventDefault()
  if (k === 'KeyM') {
    sound.muted = !sound.muted
    if (modal === 'settings') settings.soundChanged()
    return
  }
  if (k === 'KeyV' && live) return live.toggleMic()
  if (modal || mode === 'home') {
    const by = Number(k === 'ArrowDown') - Number(k === 'ArrowUp')
    if (by && modal === 'help') return $('overlay').querySelector('article')!.scrollBy({ top: by * 120, behavior: 'smooth' })
    if (by) return selectButton(by)
    if (k === 'ArrowLeft' || k === 'ArrowRight') return void stepRow(k === 'ArrowLeft' ? -1 : 1)
  }
  if (modal) {
    if (k === 'Escape') return modal === 'result' ? home() : dismiss()
    if (k === 'KeyR' && mode !== 'home' && (modal === 'pause' || modal === 'result'))
      return mode === 'walk' && modal === 'result' ? startWalk() : launch(from, practice)
    if (k === 'KeyH' && modal === 'help') dismiss()
    return
  }
  if (mode === 'walk' && k === 'KeyO') return workOrders()
  if (k === 'KeyH') return help()
  if (mode === 'home') {
    if (k === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) selected?.click()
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
  if (k === 'KeyR') return launch(from, practice)
  if (k === 'KeyC' && mode === 'flight') changeView()
  if (mode === 'flight' && cockpit) {
    if (k === 'KeyJ') return career.flightService(nav.waypoint(), e.shiftKey ? 'hold' : 'report')
    if (k === 'KeyU' && e.shiftKey) return career.flightService(nav.waypoint(), 'return')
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
  p.weather.wind = parkedInside ? undefined : world.weather.wind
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
  const input: Controls = {
    // Throttle friction: tight makes the lever slower to move; loose lets engine vibration creep
    // it back toward idle (unchanged at the default half turn).
    power:
      clamp(axis('KeyW', 'KeyS') + pad.throttle, -1, 1) * (1.15 - 0.3 * cockpitControls.state.throttleFriction) -
      (systems.running && p.throttle > 0 ? clamp((0.5 - cockpitControls.state.throttleFriction) * 2, 0, 1) * 0.06 : 0),
    pitch: clamp(axis('ArrowDown', 'ArrowUp') + (adjustingLever ? 0 : pad.moveY), -1, 1),
    roll: clamp(axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft') + (adjustingLever ? 0 : pad.moveX), -1, 1),
    rudder: (footRudder = easeRudder(footRudder, bumper, step)),
    brake: keys.has('Space') || pad.brake,
    engine: systems.power,
    rpm: systems.rpm,
  }
  // Heel brakes: A alone brakes both wheels; with a bumper held, only that side's, and switching
  // bumpers while A is held switches wheels. Nothing latches: the brakes are on only while A is.
  Object.assign(input, heelBrakes(Number(input.brake), bumper))
  fly(input)
  if (p.completed || p.crash === edgeOfMap) finish()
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
  const struck = strike(), pressing = against.pressing || rubbing > 0
  rubbing = Math.max(0, rubbing - step)
  if (against.stops(!!struck) && struck) {
    const stop = pressing ? 0.02 : Damage.obstacle(p, struck, p.groundSpeed, p.mass)
    // A stem it can snap gives way and the airplane goes on through; anything stouter stops it there.
    const kept = pressing ? undefined : timber.hit(collision.trunk?.(root.position, root.quaternion, struck), struck, p)
    const lost = kept === undefined ? stop : 1 - kept
    if (!pressing && struck !== 'cabin') p.yawRate += (struck === 'right' ? 1 : -1) * lost * 1.2
    if (kept === undefined) {
      giveWay(was, strike)
      rubbing = 0.3
    }
    p.vx *= 1 - lost
    p.vy *= 1 - lost
    p.vz *= 1 - lost
    p.rollRate *= 1 - lost
    p.pitchRate *= 1 - lost
    aircraftModel.place(p)
    against.settle(kept === undefined, () => !!strike())
  }
  // Into a moose or a caribou: it is thrown, and the airplane pays for it.
  const met = wildlife.ram(root, p, p.mass)
  if (met) {
    if (met.wheel === undefined) Damage.obstacle(p, met.what, met.speed, met.mass)
    else Damage.waterLoad(p.damage, met.wheel, met.impulse / 0.1, 0.1)
    if (met.what !== 'cabin') p.yawRate += ((met.what === 'right' ? 1 : -1) * met.impulse * 2.5) / (p.mass * 6)
  }
  tracks.wheels(p, root)
  soil(world.weather, p, p.speed, step)
}
let rubbing = 0 // s for which another touch is the same blow going on
// Up against a trunk or a wall, it loses only its way into it. It goes on falling, swings if the wing is free to, and
// slides off along the side.
function giveWay(was: Pick<Plane, 'x' | 'y' | 'z' | 'heading' | 'pitch' | 'bank'>, touching: () => Damage.Struck | undefined) {
  const { x, y, z, heading, pitch, bank } = p, dx = x - was.x, dz = z - was.z
  const free = (pose: Partial<typeof was>) => {
    aircraftModel.place(Object.assign(p, pose))
    return !touching()
  }
  const swung = { heading, pitch, bank, y }, square = { heading: was.heading, pitch: was.pitch, bank: was.bank, y }
  // On its wheels it can be the give of the legs that lifts or lowers it into the tree. Then it keeps its height,
  // and the legs gather no speed.
  const held = p.ground ? [{ ...swung, y: was.y }, { ...square, y: was.y }] : []
  for (const turn of [swung, square, ...held]) {
    if (!free({ ...turn, x: was.x, z: was.z })) continue
    const way = slide(dx, dz, (x, z) => free({ x: was.x + x, z: was.z + z }))
    if (!way) free({ x: was.x, z: was.z })
    const [sx, sz] = way ?? [0, 0], far = Math.hypot(sx, sz) || 1, along = Math.max(0, (p.vx * sx + p.vz * sz) / far)
    p.vx = (along * sx) / far
    p.vz = (along * sz) / far
    if (held.includes(turn)) p.vy = 0
    if (turn.heading !== heading) p.yawRate = p.pitchRate = p.rollRate = 0
    return
  }
  p.vx = p.vz = p.yawRate = p.pitchRate = p.rollRate = 0
  Object.assign(p, was)
  if (collision.trunk?.(aircraftModel.root.position, aircraftModel.root.quaternion, touching() || 'cabin')) {
    // No treetop holds an airplane up. It breaks its way down through the boughs, and is let go of at the foot.
    // Nor does it gather speed upward against what holds it, off legs that are squashed under it.
    p.vy = clamp(p.vy, -3, 0)
    p.y = Math.min(was.y, y)
    if (p.ground) against.settle(false, () => false)
  } else p.vy = 0 // resting on a roof
  aircraftModel.place(p)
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
    // In a tall window the whole airplane stands in the gap the paper leaves above it.
    const gap = $('hero').offsetTop
    const width = portrait ? Math.max(16, (5.3 * innerWidth) / Math.max(gap, 1)) : 23.5
    camera.fov = Math.max(36, (2 * Math.atan((Math.tan(18 * rad) * width) / (camera.aspect * distance))) / rad)
    camera.position.copy(root.position).addScaledVector(temp.set(-0.862, 0.128, -0.52).normalize(), distance)
    camera.lookAt(p.x, p.y + (portrait ? 0.1 : 0.66), p.z + 0.14)
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      -innerWidth * (portrait ? -0.045 : 0.127),
      portrait ? (innerHeight - gap) / 2 : innerHeight * -0.047,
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
  frozen = freeze && (mode !== 'home' || arrived(dt))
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
        seaTime = drawn - (lag - step)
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
  const leg = practice ? undefined : career.leg(p.x, p.z)
  const legStrip = leg ? strips.findIndex((s) => s.name === leg.name) : -1
  if (legStrip >= 0) p.destination = legStrip
  // ── end career routing ──
  nav.update(modal ? 0 : dt, p, from, seated)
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
  field.frame(modal ? 0 : dt, freeze ? 0 : dt)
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
  if (!freeze && mode === 'flight' && !document.hidden) pad.feedback(p.wheelContacts, now, p.ground ? 0 : smooth(-0.04, 0.08, p.stallMargin))
  audioState.vy = p.vy
  audioState.pitch = p.pitch
  audioState.stallMargin = p.stallMargin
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
  wildlifeEnv.snow = world.weather.conditions.snow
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
  if (!modal) wreckStep(dt)
  effects.update(freeze && !p.crash ? 0 : dt, p, mode === 'home' ? { rpm: 0, running: false } : systems, seated, mode === 'walk',
    { eye: camera.position, sun: world.weather.clock.sun.y })
  tracks.update(career.time().minutes, trackAir, Math.max(world.weather.wetness, tracks.soak()), camera.position)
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
    paused: modal === 'pause' || modal === 'help' || modal === 'orders' || modal === 'settings',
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
  practice = s.practice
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
// Where it stood a frame ago. Finer ground can come in under it at any time, and carries it up or down.
let footing: { x: number; z: number; ground: number } | undefined
function rest() {
  const rise = footing && p.ground && !p.floats ? altitude(footing.x, footing.z) - footing.ground : 0
  const ground = altitude(p.x, p.z)
  footing = { x: p.x, z: p.z, ground }
  if (mode !== 'flight' || p.groundSpeed > 0.5 || (resting && performance.now() > resting.until)) resting = undefined
  if (resting) {
    if (Math.abs(ground - resting.ground) > 0.005) {
      p.place(p.x, p.z, p.heading)
      resting.ground = ground
    }
  } else if (Math.abs(rise) > 0.005) p.y += rise
}
function saveField() {
  if (mode === 'home') return
  field.flush()
  career.model().state.tracks = tracks.serialize()
  career.model().state.brokenTrees = brokenStems.save()
  career.save()
}
// The flight and the career are one save, so a reload of any length picks both up together. A live
// session goes straight back to it; otherwise the title offers it.
const reloadKey = 'gg-reload'
let comeBack = !!live // whether the next page goes straight back to the flight
/** Save, and name the save for the next page. Every save has a new name, so whichever is last must be the one named. */
function leave() {
  if (mode === 'home') return
  saveField()
  try {
    if (comeBack) sessionStorage.setItem(reloadKey, career.model().state.stamp ?? '')
  } catch {
    /* The title still offers to carry on. */
  }
}
on('pagehide', leave)
// The graphics card can drop all it holds: short of memory, after its driver restarts, when a laptop
// wakes. Much of that was drawn once, while loading. So load again, and wait on the pause page.
const lostKey = 'gg-lost'
function cardLost() {
  let last = 0
  try {
    last = Number(sessionStorage.getItem(lostKey)) || 0
    sessionStorage.setItem(lostKey, String(Date.now()))
  } catch {
    /* Without a note of the last time, better not to go round in circles. */
    last = Date.now()
  }
  if (mode !== 'home' && !modal) pause()
  comeBack = true
  if (Date.now() - last > 120_000) return location.reload()
  saveField()
  $('loading').hidden = false
  $('loading').textContent = 'The graphics card stopped twice. Your flight is saved. Close other programs, then reload.'
}
canvas.addEventListener('webglcontextlost', cardLost)
off.push(() => canvas.removeEventListener('webglcontextlost', cardLost))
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
const hide = () => document.hidden && leave()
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
const parked = carried.career || reloaded() ? (career.model().state.parked as Snapshot | undefined) : undefined
await comeTo(parked)
if (parked && goOn()) career.play(!!carried.career)
else home()
nav.setJob(from, p.destination)
if (!carried.scene) {
  aircraftModel.pose(p, systems.read, 0, false, false)
  const initialFocus = new T.Vector3(p.x, p.y, p.z)
  camera.position.set(p.x + 2, p.y + 1.5, p.z + 4)
  await stage('Laying out the land…')
  world.weather.update(camera, aircraftModel.root)
  tapePlayers.update(0, tapeFrame, false) // puts the tapes in
  aircraftModel.illuminate(camera, world.weather, true, true) // and what has come aboard takes the cabin's light
  // The first of the land is the longest of it, so the shaders are built meanwhile.
  await pipeline.prepare(camera, (done) => {
    world.update(camera, initialFocus)
    $('loading').textContent = done < 1 ? `Waiting for the light… ${Math.floor(100 * done)}%` : 'Checking the wind…'
  })
}
// Release consumed HMR carry-over references so replaced worlds, scenes,
// physics worlds, and snapshots are not pinned in import.meta.hot.data.
for (const key of Object.keys(carried)) delete (carried as Record<string, unknown>)[key]
visible('loading', false)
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
