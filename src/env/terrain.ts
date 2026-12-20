import * as T from 'three'
import { getSceneWeather } from '../tsl/atmosphere'
import { createTerrainMaterial, type TerrainFields } from '../tsl/terrain'
import { baseline } from '../wilderness/seasons'
import { ridgeMap } from './alpine/horizon'
import { jointBytes, jointMap } from './alpine/joints'
import { crownAtlas } from './canopy'
import { createPbrTerrain } from './pbrTerrain'
import type { WaterPool } from './river'
import { stream } from './tiles'
import { groundBytes, groundRelief } from './tundra'
import { understory } from './understory'
import { sunlight } from './weather'
export { canopy } from './canopy'

// Standalone terrain builds have no regional data module. Vite resolves
// this optional provider at build time, without a network request.
const providers = import.meta.glob<{ createTerrainFields(): TerrainFields | undefined }>('./fields.ts', {
  eager: true,
})

export type TerrainPixels = { bed: Uint8Array<ArrayBuffer>; joints: Uint8Array<ArrayBuffer> }

// Run alongside the regional survey. A blocked or failed worker leaves the
// ordinary synchronous bake in terrain() in charge, never a blank texture.
export function prepareTerrainTextures(signal: AbortSignal) {
  return new Promise<TerrainPixels | undefined>((resolve) => {
    if (signal.aborted || typeof Worker === 'undefined') return resolve(undefined)
    let worker: Worker
    try {
      worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      return resolve(undefined)
    }
    const fallback = () => finish()
    const timer = setTimeout(fallback, 5000)
    function finish(pixels?: TerrainPixels) {
      clearTimeout(timer)
      signal.removeEventListener('abort', fallback)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
      resolve(pixels)
    }
    signal.addEventListener('abort', fallback)
    worker.onmessage = ({ data }: MessageEvent<TerrainPixels>) => {
      if (data?.bed instanceof Uint8Array && data.bed.byteLength === groundBytes &&
          data.joints instanceof Uint8Array && data.joints.byteLength === jointBytes) finish(data)
      else fallback()
    }
    worker.onerror = event => {
      event.preventDefault()
      fallback()
    }
    worker.onmessageerror = fallback
  })
}

export function terrain(
  scene: T.Scene,
  field: T.Texture,
  shadows: T.Texture,
  branches: T.Texture,
  waterPool: WaterPool,
  season = () => baseline,
  pixels?: TerrainPixels,
) {
  const crowns = crownAtlas()
  const bed = groundRelief(pixels?.bed)
  const joints = jointMap(pixels?.joints)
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
    prepare: baseUpdate?.prepare,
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
