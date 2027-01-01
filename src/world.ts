import { wilderness } from './wilderness/wrecks'
import { baseline, seasonModifiers, type Season, type SeasonName } from './wilderness/seasons'
import * as T from 'three'
import { contact as waterContact } from './wilderness/water'
import { altitude, surveyAltitude } from './land'
import { region, worldReady } from './worldsim'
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

export type Obstacle = { x: number; z: number; y: number; w: number; d: number; h: number; lean?: { x: number; z: number } }
export type Obstacles = Obstacle[] & {
  nearby?: (pos: T.Vector3, test: (tree: Obstacle) => boolean, includeLean?: boolean) => boolean
  /** The same for what only stands there while the land about it is near: ice and moored boats. No axe or wing goes through it. */
  firm?: (pos: T.Vector3, test: (block: Obstacle) => boolean) => boolean
}
type LandscapeQuality = { reflection: number; highDetailCrowns: boolean }
export function landscape(scene: T.Scene, renderer: T.WebGLRenderer, { reflection, highDetailCrowns }: LandscapeQuality) {
  const obstacles: Obstacles = []
  const detail = surfaceNoise()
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
  const ground = terrain(scene, detail, trees.shadows, trees.branches, river.createPool(), () => current, highDetailCrowns, close, maps.pour, trees.standCover)
  const windAt = (point: T.Vector3) => light.system.stripWind?.(point) ?? light.system.wind
  const places = destinations(scene, obstacles, windAt)
  const wild = wilderness(scene, obstacles, places)
  const crossings = bridges(scene, obstacles, places)
  const settled = towns(scene, obstacles, places, windAt)
  obstacles.firm = (p, test) => ground.firm(p, test) || settled.firm(p, test)
  const grass = shoulders(scene)
  const meadow = sward(scene, trees.shadows, plantWind)
  const view = new T.Vector3()
  const readiness = import.meta.env.DEV ? sceneReadiness(!!worldReady) : undefined
  const inspection = readiness
    ? {
        ready: readiness.ready,
        resetReadiness: readiness.reset,
        rendered() {
          readiness.rendered(
            !!region?.surface,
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
    wheelWater: ground.wheelWater,
    waterControls: river.waterControls,
    hullWake: river.wake,
    prepareReflection(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera) {
      river.prepare(renderer, scene, camera)
      const air = light.system
      ground.preparePuddles(renderer, scene, camera, air.sun, air.lain.w > 0 ? 0 : Math.max(air.wetness, air.lying.y), altitude)
    },
    ...inspection,
    /** Bring the detailed land to a place before anyone stands there. */
    settle,
    update(camera: T.Camera, focus: T.Vector3) {
      const seconds = performance.now() * 0.001
      roam(camera.position)
      maps.update()
      plantWind.update(camera.position)
      grass(camera.position)
      meadow(camera.position, current)
      close.update(camera.position)
      camera.getWorldDirection(view)
      ground(camera.position, view)
      places(camera.position, light.system.time)
      wild.update(camera.position)
      crossings(camera.position)
      settled(camera.position, light.system.time)
      light(focus)
      trees.update(camera.position, view)
      river(seconds, camera.position, light.system)
    },
  }
}
