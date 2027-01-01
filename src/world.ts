import { wilderness } from './wilderness/wrecks'
import { baseline, seasonModifiers, type Season, type SeasonName } from './wilderness/seasons'
import * as T from 'three'
import { contact as waterContact } from './wilderness/water'
import { altitude, surveyAltitude, type Strip } from './land'
import { worldFullyLoaded, worldReady } from './worldsim'
import { roam, roaming, settle } from './roam'
import { pourer } from './render/pour'
import { sceneReadiness } from './env/readiness'
import { shoulders } from './env/shoulders'
import { sward } from './env/flora/sward'
import { forest } from './env/forest'
import { PlantWind } from './env/flora/wind'
import { glacialRiver } from './env/river'
import { terrain } from './env/terrain'
import { closeGround } from './env/close'
import { bridges } from './places/bridges'
import { towns } from './places/towns'
import { destinations } from './places/destinations'
import { surfaceNoise, weather } from './env/weather'
import { setBillows } from './weather/clouds'
import { upgradeWearNoise } from './render/wear'
import { upgradeOptics } from './sky/optics'

export type Obstacle = { x: number; z: number; y: number; w: number; d: number; h: number; lean?: { x: number; z: number } }
export type Obstacles = Obstacle[] & {
  nearby?: (pos: T.Vector3, test: (tree: Obstacle) => boolean, includeLean?: boolean) => boolean
  /** The same for what only stands there while the land about it is near: ice and moored boats. No axe or wing goes through it. */
  firm?: (pos: T.Vector3, test: (block: Obstacle) => boolean) => boolean
}
type LandscapeQuality = { reflection: number; highDetailCrowns: boolean }
export function landscape(scene: T.Scene, renderer: T.WebGLRenderer, { reflection, highDetailCrowns }: LandscapeQuality) {
  const obstacles: Obstacles = []
  const asyncProc = typeof Worker !== 'undefined'
  const detail = surfaceNoise(512, asyncProc)
  const light = weather(scene, detail)
  light.system.bare = (x, z, ground) => {
    const { top, bed, ice } = waterContact(x, z, current, ground)
    return !ice && top > bed
  }
  const plantWind = new PlantWind(light.system)
  const trees = forest(scene, obstacles, surveyAltitude, plantWind, highDetailCrowns, renderer)
  const river = glacialRiver(scene, detail, altitude, false, reflection)
  let current: Season = baseline
  const close = closeGround(renderer)
  const maps = pourer(renderer)
  const ground = terrain(scene, detail, trees.shadows, trees.branches, river.createPool(), () => current, highDetailCrowns, close, maps.pour)
  let procPending = false
  if (asyncProc) {
    procPending = true
    const procWorker = new Worker(new URL('./env/procTex.worker.ts', import.meta.url), { type: 'module' })
    let disposed = false
    ground.material.addEventListener('dispose', () => {
      disposed = true
      procPending = false
      procWorker.terminate()
    })
    procWorker.onmessage = ({ data }: MessageEvent<{ kind?: string; bytes?: Uint8Array; done?: boolean }>) => {
      if (disposed) return
      if (data.done) {
        procPending = false
        procWorker.terminate()
        return
      }
      if (!data.bytes) return
      if (data.kind === 'cloudBillows') {
        const dest = light.cloudVolume.image.data as Uint8Array
        if (dest.length === data.bytes.length) {
          dest.set(data.bytes)
          light.cloudVolume.needsUpdate = true
          setBillows(data.bytes.slice())
        }
      } else if (data.kind === 'surfaceNoise') {
        const dest = detail.image.data as Uint8Array
        if (dest.length === data.bytes.length) {
          dest.set(data.bytes)
          detail.needsUpdate = true
        }
      } else if (data.kind === 'crownAtlas') {
        ground.upgradePattern(0, data.bytes)
      } else if (data.kind === 'jointMap') {
        ground.upgradePattern(1, data.bytes)
      } else if (data.kind === 'waveSlopes') {
        river.upgradeWaves(data.bytes, 512)
      } else if (data.kind === 'wearNoise') {
        upgradeWearNoise(data.bytes)
      } else if (data.kind === 'optics') {
        upgradeOptics(data.bytes)
      }
    }
    procWorker.onerror = () => {
      procPending = false
      procWorker.terminate()
    }
    // Build cloud billows & surface noise first so sky & runway polish snaps in within ~60 ms.
    procWorker.postMessage({ kinds: ['cloudBillows', 'surfaceNoise', 'wearNoise', 'optics', 'crownAtlas', 'jointMap', 'waveSlopes'] })
  }
  const places = destinations(scene, obstacles, (s: Strip) => light.system.stripWind?.(s) ?? light.system.wind)
  const wild = wilderness(scene, obstacles, places)
  const crossings = bridges(scene, obstacles, places)
  const settled = towns(scene, obstacles, places, light.system.wind)
  obstacles.firm = (p, test) => ground.firm(p, test) || settled.firm(p, test)
  const grass = shoulders(scene)
  const meadow = sward(scene, trees.shadows, plantWind)
  const readiness = import.meta.env.DEV ? sceneReadiness(!!worldReady) : undefined
  const inspection = readiness
    ? {
        ready: readiness.ready,
        resetReadiness: readiness.reset,
        rendered() {
          readiness.rendered(
            worldFullyLoaded(),
            ground.pendingTiles() + close.pending() + +(roaming() || maps.busy),
            ground.pendingGroves() + trees.pendingGroves(),
            ground.textureStatus ? ground.textureStatus() : !!ground.texturesReady?.(),
          )
        },
        setAov(mode: string | number) {
          const aovModes: Record<string, number> = { off: 0, albedo: 1, normal: 2, masks: 3, biomes: 4, lighting: 5 }
          const next = typeof mode === 'number' ? mode : (aovModes[mode] ?? 0)
          return ground.setAov?.(next) ?? 0
        },
      }
    : {}
  return {
    obstacles,
    sites: wild.sites,
    season(name?: SeasonName, lowWater = false) {
      if (name === undefined) return current
      current = seasonModifiers(name, lowWater)
      river.season(current)
      trees.tint(current.foliageTint)
      grass.season(current)
      light.system.setTemperatureBias(current.seasonalTempBiasC)
      return current
    },
    weather: light.system,
    clouds: light.clouds,
    plantWind,
    prototypes: trees.prototypes,
    soil: ground.material,
    waterControls: river.waterControls,
    prepareReflection: river.prepare,
    ...inspection,
    /** True while initial terrain tiles, procedural textures, oblique crowns, or Stage 1 maps are still pouring in. */
    streaming: () => procPending || maps.busy || ground.pendingTiles() > 0 || trees.pendingGroves() > 0 || !worldFullyLoaded(),
    /** Bring the detailed land to a place before anyone stands there. */
    settle,
    update(camera: T.Camera, focus: T.Vector3) {
      const seconds = performance.now() * 0.001
      roam(camera.position)
      maps.update()
      plantWind.update()
      grass(camera.position)
      meadow(camera.position, current)
      close.update(camera.position)
      ground(camera.position)
      places(camera.position)
      wild.update(camera.position)
      crossings(camera.position)
      settled(camera.position)
      light(focus)
      trees.update(camera.position)
      river(seconds, camera.position, light.system)
    },
  }
}
