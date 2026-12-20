import { worldOrder } from './drawOrder'
import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { createPlanarReflection } from '../render/reflection'
import { getSceneWeather } from '../tsl/atmosphere'
import { createWaterMaterial } from '../tsl/water'
import type { Atmosphere } from '../weather/atmosphere'
import type { Season } from '../wilderness/seasons'
import { mergedGeometryPool, type MergedChunk } from './geometryPool'
import { cascades } from './water/cascades'
import { channelGeometry } from './water/channel'
import { sierraControls, type WaterSettings } from './water/sierraControls'
import { waterLight } from './water/sierraOptics'
import { createSpectrum } from './water/sierraSpectrum'
import { crestSpray } from './water/spray'
import { waterTextures } from './water/textures'
import { waterWind } from './water/wind'
import { sunlight } from './weather'

export type WaterPatchData = {
  position: Float32Array
  flow: Float32Array
  lane: Float32Array
  response: Float32Array
  index: ArrayLike<number>
  sphere: T.Sphere
}

export type WaterHandle = {
  chunk: MergedChunk
  sphere: T.Sphere
}

export type WaterPool = {
  add(data: WaterPatchData, visible?: boolean): WaterHandle
  addFromTerrain(tile: T.BufferGeometry, visible?: boolean): WaterHandle | null
  setVisible(handle: WaterHandle, visible: boolean): void
  update?(handle: WaterHandle): void
  remove(handle: WaterHandle): void
  flush(): void
  dispose(): void
}

function splitShoreCount(flow: Float32Array, index: ArrayLike<number>) {
  let lo = 0
  let hi = index.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (flow[index[mid] * 4 + 3] < 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function glacialRiver(
  scene: T.Scene,
  field: T.Texture,
  surface: (x: number, z: number) => number,
  observeTiles = true,
  reflectionWidth = 768,
  internalFormat: T.PixelFormatGPU | null = null,
) {
  const reflectionHeight = Math.round((reflectionWidth * 9) / 16)
  const mirror = createPlanarReflection(reflectionWidth, reflectionHeight, !observeTiles, internalFormat)
  const textures = waterTextures()
  const wx = getSceneWeather(scene)

  const { material, uniforms, occluder } = createWaterMaterial({
    reflectionTex: mirror.texture,
    mirrorDepthTex: mirror.depthTexture,
    fieldTex: field,
    wavesTex: textures.uniforms.waves.value,
    stonesTex: textures.uniforms.stones.value,
    stoneNormalTex: textures.uniforms.stoneNormal.value,
    frothTex: textures.uniforms.frothMap.value,
    textureMatrix: mirror.textureMatrix,
    inverseRow: mirror.inverseRow,
    eyeOffset: mirror.eyeOffset,
    sun: sunlight,
    wx,
  })

  // The two stone maps finish as a pair, independently of the foam.
  let froth = textures.uniforms.frothMap.value
  const syncWaterTextures = () => {
    const { stones, stoneNormal, pebblesReady, frothMap } = textures.uniforms
    if (pebblesReady.value && !uniforms.pebblesReady.value) {
      uniforms.setStones(stones.value, stoneNormal.value, true)
    }
    if (froth !== frothMap.value) {
      froth = frothMap.value
      uniforms.setFrothMap(froth)
    }
  }
  syncWaterTextures()

  let spectrum: ReturnType<typeof createSpectrum> | undefined
  let settings: Readonly<WaterSettings>
  let storm = 0
  const waterControls = sierraControls((next) => {
    settings = next
    uniforms.windScale.value = next.wind / 50
    uniforms.discharge.value = next.flow / 60
    waterLight(next, sunlight, storm, uniforms.climate.value, uniforms.sunWater.value, uniforms.bedSun.value)
  })

  const sun = scene.children.find((o) => o instanceof T.DirectionalLight)
  const clear = sun?.intensity || 1

  function season(next: Season) {
    uniforms.stageM.value = next.riverStageM
    uniforms.freeze.value = next.frozenLakes ? 1 : 0
  }
  function submergedSite(x: number, z: number) {
    uniforms.submergedSite.value.set(x, z)
  }

  const sea = waterWind()
  const spray = crestSpray(scene, {
    field,
    waves: textures.uniforms.waves.value,
    windDrift: sea.uniforms.windDrift.value,
    windMean: uniforms.windMean.value,
    time: uniforms.time,
    direct: uniforms.direct,
    stageM: uniforms.stageM,
    discharge: uniforms.discharge,
    freeze: uniforms.freeze,
  })
  const timeRef = { get value() { return uniforms.time.value }, set value(v: number) { uniforms.time.value = v } }
  cascades(scene, field, timeRef)

  let poolDisposer: (() => void) | undefined
  let pooledMesh: T.Mesh | undefined
  function dispose() {
    material.removeEventListener('dispose', dispose)
    occluder.dispose()
    scene.removeEventListener('childadded', added)
    poolDisposer?.()
    poolDisposer = undefined
    spray.dispose()
    textures.dispose()
    spectrum?.dispose()
    mirror.dispose()
  }
  material.addEventListener('dispose', dispose)

  const patches = new Set<T.Mesh>()
  const pooledPatches = new Set<WaterHandle>()
  const frustum = new T.Frustum()
  const projScreen = new T.Matrix4()

  function hasVisiblePatch(camera: T.Camera) {
    if (!patches.size && !pooledPatches.size) return false
    frustum.setFromProjectionMatrix(
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem, camera.reversedDepth,
    )
    for (const patch of patches) {
      if (!patch.visible || !patch.parent?.visible) continue
      const sphere = patch.geometry.boundingSphere
      if (!sphere || frustum.intersectsSphere(sphere)) return true
    }
    for (const handle of pooledPatches) {
      if (!handle.chunk.visible) continue
      if (frustum.intersectsSphere(handle.sphere)) return true
    }
    return false
  }

  function prepare(renderer: WebGPURenderer, targetScene: T.Scene, camera: T.Camera) {
    if (!hasVisiblePatch(camera)) return
    if (uniforms.windScale.value > 0 && typeof (renderer as WebGPURenderer).compute === 'function') {
      spectrum ??= createSpectrum(renderer)
      spectrum.update(uniforms.time.value, uniforms.headSea.value)
      uniforms.setWindMap(spectrum.texture)
    }
    mirror.prepare(
      renderer,
      targetScene,
      camera,
      () => {
        if (pooledMesh) pooledMesh.visible = false
        for (const p of patches) p.visible = false
      },
      () => {
        if (pooledMesh) pooledMesh.visible = pooledPatches.size > 0
        for (const p of patches) p.visible = true
      },
    )
  }

  function createPool(): WaterPool {
    const pool = mergedGeometryPool(
      [
        ['position', 3],
        ['flow', 4],
        ['lane', 2],
        ['response', 1],
      ],
      true,
      32768,
      98304,
    )
    const mesh = new T.Mesh(pool.geometry, material)
    mesh.renderOrder = worldOrder.water
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.visible = false
    const depth = new T.Mesh(mesh.geometry, occluder)
    depth.frustumCulled = depth.matrixAutoUpdate = depth.matrixWorldAutoUpdate = false
    depth.renderOrder = worldOrder.waterDepth
    mesh.add(depth)
    scene.add(mesh)
    pooledMesh = mesh

    function add(data: WaterPatchData, visible = true): WaterHandle {
      const splitAt = splitShoreCount(data.flow, data.index)
      const chunk = pool.add(
        { position: data.position, flow: data.flow, lane: data.lane, response: data.response },
        data.index,
        visible,
        splitAt,
      )
      const handle: WaterHandle = { chunk, sphere: data.sphere }
      pooledPatches.add(handle)
      if (visible) spray.track(handle, true)
      return handle
    }
    function addFromTerrain(tile: T.BufferGeometry, visible = true): WaterHandle | null {
      const geometry = channelGeometry(tile, surface)
      if (!geometry) return null
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
      const handle = add(
        {
          position: geometry.getAttribute('position').array as Float32Array,
          flow: geometry.getAttribute('flow').array as Float32Array,
          lane: geometry.getAttribute('lane').array as Float32Array,
          response: geometry.getAttribute('response').array as Float32Array,
          index: geometry.getIndex()!.array,
          sphere: geometry.boundingSphere!,
        },
        visible,
      )
      geometry.dispose()
      return handle
    }
    function setVisible(handle: WaterHandle, visible: boolean) {
      if (handle.chunk.visible !== visible) spray.track(handle, visible)
      pool.setVisible(handle.chunk, visible)
    }
    function update(handle: WaterHandle) {
      pool.update(handle.chunk)
    }
    function remove(handle: WaterHandle) {
      spray.track(handle, false)
      pooledPatches.delete(handle)
      pool.remove(handle.chunk)
    }
    function flush() {
      pool.flush(mesh)
      depth.geometry = mesh.geometry
    }
    function disposePool() {
      spray.clear()
      pooledPatches.clear()
      pooledMesh = undefined
      pool.dispose(mesh)
    }
    poolDisposer = disposePool
    return { add, addFromTerrain, setVisible, update, remove, flush, dispose: disposePool }
  }

  function attach(tile: T.Object3D, prepared?: T.BufferGeometry | null) {
    if (!(tile instanceof T.Mesh) || !tile.geometry.hasAttribute('biome') || !tile.geometry.index) return
    if (tile.children.some((child) => child instanceof T.Mesh && child.material === material)) return
    const geometry = prepared === undefined ? channelGeometry(tile.geometry, surface) : prepared
    if (!geometry) return
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const patch = new T.Mesh(geometry, material)
    patch.renderOrder = worldOrder.water
    patch.matrixAutoUpdate = false
    patch.matrixWorldAutoUpdate = false
    patches.add(patch)
    tile.add(patch)
    tile.geometry.addEventListener('dispose', () => {
      patches.delete(patch)
      geometry.dispose()
    })
  }
  function added({ child }: { child: T.Object3D }) {
    attach(child)
  }
  scene.children.forEach((child) => attach(child))
  if (observeTiles) scene.addEventListener('childadded', added)

  function update(time: number, eye?: T.Vector3, weather?: Atmosphere) {
    syncWaterTextures()
    if (eye && weather) {
      sea.update(time, eye, weather, uniforms.windScale.value, surface)
      const local = sea.wind[4]
      uniforms.windMean.value.copy(local)
      uniforms.windDrift.value.copy(sea.uniforms.windDrift.value)
      uniforms.axes.value.copy(sea.uniforms.axes.value)
      uniforms.sector.value = sea.uniforms.sector.value
      uniforms.headSea.value =
        0.5 - 0.5 * T.MathUtils.clamp((0.46 * local.x + 0.89 * local.y) / Math.max(1, local.length()), -1, 1)
      storm = Math.max(weather.conditions.rain, weather.conditions.snow)
      spray(eye, sea.wind.some((w) => w.lengthSq() > 100))
    }
    waterLight(settings, sunlight, storm, uniforms.climate.value, uniforms.sunWater.value, uniforms.bedSun.value)
    mirror.advance()
    uniforms.time.value = time
    if (sun) uniforms.direct.value = sun.intensity / clear
  }

  return Object.assign(update, { attach, createPool, prepare, season, submergedSite, waterControls })
}
