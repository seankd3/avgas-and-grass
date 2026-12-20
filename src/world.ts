import { wilderness } from './wilderness/wrecks'
import { baseline, seasonModifiers, type Season, type SeasonName } from './wilderness/seasons'
import * as T from 'three'
import { altitude, type Strip } from './land'
import { region, worldReady } from './worldsim'
import { sceneReadiness } from './env/readiness'
import { shoulders } from './env/shoulders'
import { forest } from './env/forest'
import { glacialRiver } from './env/river'
import { terrain, type TerrainPixels } from './env/terrain'
import { destinations } from './places/destinations'
import { surfaceNoise, weather } from './env/weather'

export type Obstacle = { x: number; z: number; y: number; w: number; d: number; h: number; lean?: { x: number; z: number } }
export type Obstacles = Obstacle[] & {
  nearby?: (pos: T.Vector3, test: (tree: Obstacle) => boolean, includeLean?: boolean) => boolean
}
export function landscape(
  scene: T.Scene,
  reflectionWidth?: number,
  inspect = import.meta.env.DEV,
  internalFormat: T.PixelFormatGPU | null = null,
  pixels?: TerrainPixels,
) {
  const obstacles: Obstacles = []
  const detail = surfaceNoise()
  const light = weather(scene, detail)
  const trees = forest(scene, obstacles, altitude, light.system.conditions)
  const river = glacialRiver(scene, detail, altitude, false, reflectionWidth, internalFormat)
  let current: Season = baseline
  const ground = terrain(scene, detail, trees.shadows, trees.branches, river.createPool(), () => current, pixels)
  const places = destinations(scene, obstacles, (s: Strip) => light.system.stripWind?.(s) ?? light.system.wind)
  const wild = wilderness(scene, obstacles, places)
  const submerged = wild.sites.find(s => s.kind === 'lake')!
  river.submergedSite(submerged.x, submerged.z)
  const grass = shoulders(scene)
  const readiness = inspect ? sceneReadiness(!!worldReady) : undefined
  const pendingGroves = () => ground.pendingGroves() + trees.pendingGroves()
  const inspection = readiness
    ? {
        ready: readiness.ready,
        pendingScenery: () => ground.pendingTiles() + pendingGroves(),
        resetReadiness: readiness.reset,
        rendered() {
          readiness.rendered(
            !!region?.surface,
            ground.pendingTiles(),
            pendingGroves(),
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
    waterControls: river.waterControls,
    prepareReflection: river.prepare,
    ...inspection,
    // The title image is already on screen. Drain one ordinary stream
    // budget while waiting for input, without advancing the scene or
    // counting a completed render. The streams stop independently.
    prepareTitle(camera: T.Camera, upload?: (geometry: T.BufferGeometry) => boolean) {
      if (ground.pendingTiles() || ground.pendingGroves()) ground(camera.position)
      if (trees.pendingGroves()) trees.update(light.system.time, camera.position)
      grass.prepare()
      if (upload) ground.prepare?.(upload)
    },
    update(camera: T.Camera, focus: T.Vector3) {
      // Let wind and water share the fixed-step weather clock. Pausing,
      // switching tabs or compiling a shader must not jump a gust forward.
      const seconds = light.system.time
      grass(camera.position)
      ground(camera.position)
      places(camera.position)
      wild.update(camera.position)
      light(focus)
      trees.update(seconds, camera.position)
      river(seconds, camera.position, light.system)
    },
  }
}
