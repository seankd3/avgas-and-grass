import * as T from 'three'
import { getSceneWeather } from '../tsl/atmosphere'
import { createTerrainMaterial, type TerrainFields } from '../tsl/terrain'
import { baseline } from '../wilderness/seasons'
import { ridgeMap } from './alpine/horizon'
import { jointMap } from './alpine/joints'
import { crownAtlas } from './canopy'
import { createPbrTerrain } from './pbrTerrain'
import type { WaterPool } from './river'
import { stream } from './tiles'
import { groundRelief } from './tundra'
import { understory } from './understory'
import { sunlight } from './weather'
export { canopy } from './canopy'

// Standalone terrain builds have no regional data module. Vite resolves
// this optional provider at build time, without a network request.
const providers = import.meta.glob<{ createTerrainFields(): TerrainFields | undefined }>('./fields.ts', {
  eager: true,
})

export function terrain(
  scene: T.Scene,
  field: T.Texture,
  shadows: T.Texture,
  branches: T.Texture,
  waterPool: WaterPool,
  season = () => baseline,
) {
  const crowns = crownAtlas()
  const bed = groundRelief()
  const joints = jointMap()
  const ridges = ridgeMap()
  const pbr = createPbrTerrain()
  const fields = providers['./fields.ts']?.createTerrainFields()
  const wx = getSceneWeather(scene)

  const { material, depth, uniforms, setPbrTextures } = createTerrainMaterial({
    field,
    shadows,
    crowns,
    bed,
    joints,
    ridges: ridges.map,
    pbrAlbedo: pbr.albedo.value,
    pbrNormal: pbr.normal.value,
    sunDir: sunlight,
    fields,
    wx,
  })

  let textureStatus: 'pending' | 'ready' | 'failed' = 'pending'
  pbr.ready.then((ok) => {
    textureStatus = ok ? 'ready' : 'failed'
    if (ok) setPbrTextures(pbr.albedo.value, pbr.normal.value)
  })

  function release() {
    material.removeEventListener('dispose', release)
    crowns.dispose()
    bed.dispose()
    joints.dispose()
    ridges.map.dispose()
    pbr.dispose()
    fields?.dispose()
  }
  material.addEventListener('dispose', release)

  const baseUpdate = stream(scene, material, waterPool, understory(branches, shadows, scene, pbr), ridges.record, depth)
  const update = (pos: T.Vector3) => {
    const s = season()
    uniforms.snowlineShift.value = s.snowlineShiftM
    uniforms.riverStage.value = s.riverStageM
    baseUpdate?.(pos)
  }

  return Object.assign(update, {
    pendingTiles: baseUpdate?.pendingTiles ?? (() => 0),
    pendingGroves: baseUpdate?.pendingGroves ?? (() => 0),
    setAov: import.meta.env.DEV
      ? (mode: number) => {
          uniforms.aov.value = mode
          return uniforms.aov.value
        }
      : undefined,
    texturesReady: () => textureStatus === 'ready',
    textureStatus: () => textureStatus,
  })
}
