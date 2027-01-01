import type { Season } from '../wilderness/seasons'
import { cascades } from './water/cascades'
import { reflection, reflectLayer } from '../render/reflection'
import { casterLayer } from '../render/shadows'
import { eyeClip, solidScene } from '../render/solids'
import { sunkenReach } from './water/sunken'
import { closeUniforms } from './close/seat'
import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { mergedGeometryPool, type MergedChunk } from './geometryPool'
import { channelGeometry } from './water/channel'
import { vertexShader, fragmentShader, paintedMiddle } from './water/shader'
import { waterTextures } from './water/textures'
import { sierraControls, type WaterSettings } from './water/sierraControls'
import { createSpectrum } from './water/sierraSpectrum'
import { waterLight } from './water/sierraOptics'
import { seaWaves } from './water/seaWaves'
import { lakeSnow } from './water/lakeSnow'
import { crestSpray } from './water/spray'
import { waterWind } from './water/wind'
import type { Atmosphere } from '../weather/atmosphere'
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
  chunk: Pick<MergedChunk, 'arrays' | 'vertCount' | 'visible'>
  sphere: T.Sphere
}
type PooledWater = WaterHandle & { chunk: MergedChunk, level: number, extent: T.Box3 }

/** Height of the water in a patch, where it is deepest. */
export function waterLevel({ position, flow }: Pick<WaterPatchData, 'position' | 'flow'>) {
  let deepest = 0, level = 0
  for (let i = 0; i < flow.length / 4; i++) {
    if (flow[4 * i + 3] < 0 || flow[4 * i + 2] <= deepest) continue
    deepest = flow[4 * i + 2]
    level = position[3 * i + 1]
  }
  return level
}

const corner = new T.Vector3()
/** Where the water at that height lies. A patch may be mostly land, so its bounding sphere says little. */
export function waterExtent({ position, flow }: Pick<WaterPatchData, 'position' | 'flow'>, level: number) {
  const box = new T.Box3()
  for (let i = 0; i < flow.length / 4; i++)
    if (flow[4 * i + 3] >= 0 && flow[4 * i + 2] > 0.1 && Math.abs(position[3 * i + 1] - level) < 0.3) box.expandByPoint(corner.fromArray(position, 3 * i))
  return box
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
  // channelGeometry appends all gravel (flow.w < 0) indices before water indices.
  let lo = 0,
    hi = index.length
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
) {
  const water = new Reflector(new T.BufferGeometry(), {
    textureWidth: reflectionWidth,
    textureHeight: Math.round(reflectionWidth * 9 / 16),
    multisample: 4,
    shader: {
      name: 'Glacial river',
      uniforms: {
        tDiffuse: { value: null },
        color: { value: null },
        textureMatrix: { value: null },
      },
      vertexShader,
      fragmentShader,
    },
  })
  const target = water.getRenderTarget()
  target.texture.generateMipmaps = true
  target.texture.minFilter = T.LinearMipmapLinearFilter
  water.rotation.x = -Math.PI / 2
  water.updateMatrixWorld()
  const material = water.material as T.ShaderMaterial
  // Blend only the last centimetres into the bed, before cockpit glass and
  // other transparent objects. The gravel decal shares the terrain's depth.
  material.blending = T.CustomBlending
  material.polygonOffset = true
  material.polygonOffsetUnits = -1
  const textures = waterTextures()
  const climate = new T.Vector4(), sunWater = new T.Vector4(), bedSun = new T.Vector4()
  const windScale = { value: 1 }, discharge = { value: 1 }, headSea = { value: 0 }
  const windMap: T.IUniform<T.Texture> = { value: textures.uniforms.waves.value }
  let spectrum: ReturnType<typeof createSpectrum> | undefined
  let settings: Readonly<WaterSettings>, storm = 0
  const waterControls = sierraControls(next => {
    settings = next
    windScale.value = next.wind / 50
    discharge.value = next.flow / 60
    waterLight(next, sunlight, storm, climate, sunWater, bedSun)
  })
  Object.assign(material.uniforms, closeUniforms, textures.uniforms, {
    windMap, windScale, discharge, headSea, paintedMiddle,
    climate: { value: climate }, sunWater: { value: sunWater }, bedSun: { value: bedSun },
  })
  // The water shares the weather's name for this map. See shader.ts.
  material.uniforms.field = material.uniforms.wxField = { value: field }
  const sun = scene.children.find((o) => o instanceof T.DirectionalLight)
  const clear = sun?.intensity || 1
  material.uniforms.sun = { value: sunlight }
  material.uniforms.direct = { value: 1 }
  material.uniforms.time = { value: 0 }
  material.uniforms.stageM = { value: 0 }
  material.uniforms.freeze = { value: false }
  material.uniforms.rain = { value: 0 }
  const snow = lakeSnow(material)
  let showSnow: (() => void) | undefined
  const solids = solidScene(), solidReach = { value: 0 }
  const solidMap: T.IUniform<T.Texture | null> = { value: null }, solidClip = { value: new T.Matrix4() }
  Object.assign(material.uniforms, { solids: solidMap, solidClip, solidReach })
  function season(next: Season) {
    material.uniforms.stageM.value = next.riverStageM
    material.uniforms.freeze.value = next.frozenLakes
    swell.season(next)
    snow.uniforms.snowline.value = next.snowlineShiftM
    showSnow?.()
  }
  const sea = waterWind()
  Object.assign(material.uniforms, sea.uniforms)
  const swell = seaWaves()
  Object.assign(material.uniforms, swell.uniforms)
  const spray = crestSpray(scene, material)
  cascades(scene, field, material.uniforms.time, material.uniforms.stageM)
  let poolDisposer: (() => void) | undefined
  function dispose() {
    material.removeEventListener('dispose', dispose)
    scene.removeEventListener('childadded', added)
    poolDisposer?.()
    poolDisposer = undefined
    spray.dispose()
    textures.dispose()
    spectrum?.dispose()
    swell.dispose()
    solids.dispose()
    snow.dispose()
    target.dispose()
  }
  material.addEventListener('dispose', dispose)
  // There is one mirror for all the water in sight, and lakes lie at every
  // height. It takes the level of the nearest water whenever it is drawn anew.
  const mirrorLevel = { value: 0 }
  material.uniforms.mirrorLevel = mirrorLevel
  let nearest = 0
  const drawMirror = water.onBeforeRender
  water.onBeforeRender = (...view) => {
    water.position.y = mirrorLevel.value = nearest
    water.updateMatrixWorld()
    drawMirror.apply(water, view)
  }
  const { reflect, prepare: renderReflection, advance } = reflection(water, !observeTiles)
  const patches = new Set<T.Mesh>()
  const pooledPatches = new Set<PooledWater>()
  const frustum = new T.Frustum()
  const projScreen = new T.Matrix4()
  const eye = new T.Vector3()
  const inView = (sphere: T.Sphere, within: number) =>
    sphere.distanceToPoint(eye) < within && frustum.intersectsSphere(sphere)
  function hasVisiblePatch(camera: T.Camera, within = Infinity) {
    if (!patches.size && !pooledPatches.size) return false
    frustum.setFromProjectionMatrix(
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    eye.setFromMatrixPosition(camera.matrixWorld)
    for (const patch of patches) {
      if (!patch.visible || !patch.parent?.visible) continue
      const sphere = patch.geometry.boundingSphere
      if (!sphere || inView(sphere, within)) return true
    }
    for (const handle of pooledPatches) {
      if (!handle.chunk.visible) continue
      if (inView(handle.sphere, within)) return true
    }
    return false
  }
  /** Level of the closest water in view that the eye stands over. */
  function findLevel() {
    let closest = Infinity, next = nearest
    for (const { chunk, sphere, level, extent } of pooledPatches) {
      if (!chunk.visible || level > eye.y - 0.3 || !frustum.intersectsSphere(sphere)) continue
      // Hold on to the level in use, so two lakes do not take turns.
      const away = extent.distanceToPoint(eye) + (Math.abs(level - nearest) < 0.05 ? 0 : 6)
      if (away >= closest) continue
      closest = away
      next = level
    }
    nearest = next
  }
  // The airplane shows in the water it floats on or skims, down to the hull line.
  let airplane: T.Object3D | undefined
  const mirrored: T.Object3D[] = [], masks: number[] = []
  function mirror(o: T.Object3D) {
    // Neither the cabin nor its glass tells from below.
    if (!o.visible || o.userData.interior) return
    if (o instanceof T.Mesh && !(o.material as T.Material).transparent && !(o.layers.mask & 1 << casterLayer)) {
      mirrored.push(o)
      masks.push(o.layers.mask)
      o.layers.enable(reflectLayer)
    }
    for (const child of o.children) mirror(child)
  }
  function showAirplane() {
    airplane ??= scene.children.find(o => o.userData.aircraft)
    if (!airplane || airplane.position.y - nearest > 25 || airplane.position.distanceToSquared(eye) > 14400) return
    mirror(airplane)
  }
  // Render at renderStateStack depth 0 before the world pass so the mirror
  // shares renderState[0] (preventing lights.state.version program thrash) and
  // avoids breaking out of the MSAA HDR world render target mid-pass.
  function prepare(renderer: T.WebGLRenderer, targetScene: T.Scene, camera: T.Camera) {
    if (!hasVisiblePatch(camera)) return
    findLevel()
    if (windScale.value > 0) {
      spectrum ??= createSpectrum(renderer)
      spectrum.update(material.uniforms.time.value, headSea.value)
      windMap.value = spectrum.texture
    }
    swell.render(renderer, material.uniforms.time.value)
    showAirplane()
    renderReflection(renderer, targetScene, camera)
    for (let i = 0; i < mirrored.length; i++) mirrored[i].layers.mask = masks[i]
    mirrored.length = masks.length = 0
  }
  // The water is the first thing drawn over the finished opaque scene that
  // needs to look into it. High over the water nothing is copied.
  const lookUnder: T.Mesh['onBeforeRender'] = (renderer, _, camera) => {
    const copy = camera instanceof T.PerspectiveCamera && hasVisiblePatch(camera, sunkenReach)
      ? solids.take(renderer, camera) : undefined
    solidReach.value = copy ? sunkenReach : 0
    solidMap.value = copy ?? null
    if (copy) eyeClip(camera, solidClip.value)
  }
  function createPool(): WaterPool {
    const pool = mergedGeometryPool(
      [
        ['position', 3],
        ['flow', 4],
        ['lane', 2],
        ['response', 2],
      ],
      true,
      524288,
      1572864,
      // River stage and waves move the surface in the shader.
      { up: 6, down: 6, out: 1 },
    )
    const mesh = new T.Mesh(pool.geometry, material)
    mesh.renderOrder = 3
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.visible = false
    mesh.onBeforeRender = lookUnder
    scene.add(mesh)
    // The snow on frozen lakes is drawn from the same buffers, straight after the ice.
    const drifts = new T.Mesh(pool.geometry, snow)
    drifts.renderOrder = 3.1
    drifts.frustumCulled = drifts.matrixAutoUpdate = drifts.matrixWorldAutoUpdate = drifts.visible = false
    scene.add(drifts)
    showSnow = () => { drifts.visible = material.uniforms.freeze.value && mesh.visible }
    function add(data: WaterPatchData, visible = true): WaterHandle {
      const splitAt = splitShoreCount(data.flow, data.index)
      const chunk = pool.add(
        { position: data.position, flow: data.flow, lane: data.lane, response: data.response },
        data.index,
        visible,
        splitAt,
      )
      const level = waterLevel(data)
      const handle: PooledWater = { chunk, sphere: data.sphere, level, extent: waterExtent(data, level) }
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
    function setVisible(handle: PooledWater, visible: boolean) {
      if (handle.chunk.visible !== visible) spray.track(handle, visible)
      pool.setVisible(handle.chunk, visible)
    }
    function update(handle: PooledWater) {
      pool.update(handle.chunk)
    }
    function remove(handle: PooledWater) {
      spray.track(handle, false)
      pooledPatches.delete(handle)
      pool.remove(handle.chunk)
    }
    function flush() {
      pool.flush(mesh)
      pool.flush(drifts)
      showSnow!()
    }
    function disposePool() {
      spray.clear()
      pooledPatches.clear()
      drifts.removeFromParent()
      pool.dispose(mesh)
    }
    poolDisposer = disposePool
    return { add, addFromTerrain, setVisible, update, remove, flush, dispose: disposePool }
  }
  // Terrain owns each patch's visibility and lifetime. Existing grids and
  // subsequently streamed tiles both supply indexed, world-space biome data.
  function attach(tile: T.Object3D, prepared?: T.BufferGeometry | null) {
    if (!(tile instanceof T.Mesh) || !tile.geometry.hasAttribute('biome') || !tile.geometry.index)
      return
    if (tile.children.some((child) => child instanceof T.Mesh && child.material === material))
      return
    const geometry = prepared === undefined ? channelGeometry(tile.geometry, surface) : prepared
    if (!geometry) return
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const patch = new T.Mesh(geometry, material)
    patch.renderOrder = 3
    patch.matrixAutoUpdate = false
    patch.matrixWorldAutoUpdate = false
    patch.onBeforeRender = reflect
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
  scene.children.forEach(child => attach(child))
  if (observeTiles) scene.addEventListener('childadded', added)
  function update(time: number, eye?: T.Vector3, weather?: Atmosphere) {
    if (eye && weather) {
      sea.update(time, eye, weather, windScale.value, surface)
      // Project the local ten-metre wind onto the spectrum's dominant heading.
      const local = sea.wind[4]
      headSea.value = .5 - .5 * T.MathUtils.clamp((.46 * local.x + .89 * local.y) / Math.max(1, local.length()), -1, 1)
      swell.update(time, eye, sea.wind[4])
      material.uniforms.rain.value = Math.min(1, weather.conditions.rain)
      storm = Math.max(weather.conditions.rain, weather.conditions.snow)
      spray(eye, sea.wind.some(w => w.lengthSq() > 100))
    }
    waterLight(settings, sunlight, storm, climate, sunWater, bedSun)
    advance()
    material.uniforms.time.value = time
    if (sun) material.uniforms.direct.value = sun.intensity / clear
  }
  return Object.assign(update, { attach, createPool, prepare, season, waterControls })
}
