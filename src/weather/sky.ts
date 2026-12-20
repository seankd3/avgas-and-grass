import * as T from 'three'
import { positionWorld } from 'three/tsl'
import { smooth } from '../land'
import { visibility as viewVisibility } from '../render/post/occlusion'
import { reflectLayer } from '../render/reflection'
import type { SkyClock } from '../sky/clock'
import { daylight } from '../sky/lighting'
import { createWeatherTSL, setSceneWeather } from '../tsl/atmosphere'
import { createSkyDomeMaterial } from '../tsl/skyDome'
import { createVolumetricCloudsTSL } from '../tsl/volumetric'
import type { Atmosphere } from './atmosphere'
import { cloudVolume } from './clouds'

// Retained as a clean helper for code that swaps a mesh's material dynamically;
// with Three.js WebGPU `scene.fogNode` + `sun.colorNode`, no manual material patching is needed!
export function setSurfaceMaterial(mesh: T.Mesh, material: T.Material | T.Material[]) {
  mesh.material = material
}

export function skyDome(
  scene: T.Scene,
  field: T.Texture,
  sun: T.DirectionalLight,
  hemi: T.HemisphereLight,
  clock: SkyClock,
  atmosphere: Atmosphere,
) {
  const debug = new URLSearchParams(globalThis.location?.search).get('debug') === 'fog'
  const tint = new T.Color(0xa5bbcd)
  scene.background = tint
  const volume = cloudVolume()
  const lighting = daylight(scene, clock, sun, hemi)
  const wx = createWeatherTSL(field, lighting.uniforms.skyView.value, volume)
  wx.uniforms.debugFog.value = debug ? 1 : 0
  setSceneWeather(scene, wx)

  // First-principles WebGPU atmosphere: ONE fogNode for every fog:true material in the scene,
  // and ONE cloud-shadow colorNode on the sun directional light — zero onBeforeCompile hacks!
  ;(scene as T.Scene & { fogNode?: unknown }).fogNode = wx.createWorldFogNode(debug)
  ;(sun as T.DirectionalLight & { colorNode?: unknown }).colorNode = wx.uniforms.sunRadiance.mul(
    wx.cloudDirect(positionWorld),
  )

  const volumetric = createVolumetricCloudsTSL(wx, debug)
  const skyMat = createSkyDomeMaterial(wx)
  const sky = new T.Mesh(new T.SphereGeometry(26000, 32, 16), skyMat)
  sky.frustumCulled = false
  sky.renderOrder = 5
  sky.matrixAutoUpdate = false
  sky.matrixWorldAutoUpdate = false
  sky.layers.enable(reflectLayer)
  scene.add(sky)

  const clear = tint.clone()
  const grey = new T.Color(0xafbdc6)
  const dark = new T.Color(0x687987)
  const white = new T.Color(0xe3e9e9)

  // Track baked envMap intensities cleanly without onBeforeCompile monkeypatching.
  const bakedEnv = new Map<T.MeshStandardMaterial, number>()
  const trackEnv = (o: T.Object3D) => {
    if (!(o instanceof T.Mesh)) return
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      // Node materials expose the standard-material flag but have a
      // different prototype chain from MeshStandardMaterial.
      if (m.isMeshStandardMaterial && m.envMap && !bakedEnv.has(m)) {
        bakedEnv.set(m, m.envMapIntensity)
        const cleanup = () => {
          m.removeEventListener('dispose', cleanup)
          bakedEnv.delete(m)
        }
        m.addEventListener('dispose', cleanup)
      }
    }
  }
  const onChildAdded = ({ child }: { child: T.Object3D }) => child?.traverse(trackEnv)
  scene.traverse(trackEnv)
  scene.addEventListener('childadded', onChildAdded)

  skyMat.addEventListener('dispose', () => {
    scene.removeEventListener('childadded', onChildAdded)
    for (const [m, level] of bakedEnv) m.envMapIntensity = level
    bakedEnv.clear()
    ;(scene as T.Scene & { fogNode?: unknown }).fogNode = null
    ;(sun as T.DirectionalLight & { colorNode?: unknown }).colorNode = null
    volumetric.dispose()
    volume.dispose()
    lighting.dispose()
    wx.dispose()
  })

  function update(camera: T.Camera) {
    const c = atmosphere.conditions
    const { above, visibility, rain, snow } = atmosphere.sample(camera.position)
    const overcast = smooth(0.35, 0.99, c.cover)
    const shade = overcast * (1 - above)
    tint
      .copy(clear)
      .lerp(grey, overcast)
      .lerp(dark, c.rain)
      .lerp(white, Math.max(c.snow, c.mist ** 5))

    lighting.update(camera, atmosphere.time, shade, atmosphere.wetness, rain, snow, visibility)

    // Sync unified TSL weather uniforms once per frame
    const u = wx.uniforms
    u.solar.value.copy(lighting.uniforms.solar.value)
    u.lunar.value.copy(lighting.uniforms.lunar.value)
    u.pole.value.copy(lighting.uniforms.pole.value)
    u.disc.value.copy(lighting.uniforms.disc.value)
    u.sidereal.value = lighting.uniforms.sidereal.value
    u.starLight.value = lighting.uniforms.starLight.value
    u.aurora.value = lighting.uniforms.aurora.value
    u.seconds.value = lighting.uniforms.seconds.value
    u.gain.value = lighting.uniforms.gain.value
    u.light.value.copy(lighting.uniforms.wxLight.value)
    u.sun.value.copy(clock.sun)
    u.sunRadiance.value.copy(sun.color).multiplyScalar(sun.intensity)
    u.solarScale.value = Math.min(1, (sun.intensity * sun.color.r) / 3)
    // Cold air collects along the river on clear, still mornings and
    // evenings. Keep this out of the cloud, shower and ice-fog profiles.
    // RGB is skylight scattered into the view, W the valley layer strength.
    const elevation = clock.sun.y
    const lowSun = smooth(-0.135, -0.032, elevation) * (1 - smooth(0.018, 0.18, elevation))
    const layer = lowSun * (1 - overcast) * (1 - smooth(2, 10, Math.hypot(c.wx, c.wz)))
    const fill = u.light.value
    u.airColumn.value.set(
      fill.r * (0.157 + 0.027 * layer),
      fill.g * (0.227 - 0.014 * layer),
      fill.b * (0.323 - 0.090 * layer),
      layer,
    )
    u.air.value.copy(tint)
    u.deck.value.set(c.base, c.depth, c.cover, smooth(0.56, 0.91, c.cover))
    u.haze.value.set(Math.max(0, 2.3 / c.range - 0.00039), c.mist, atmosphere.wetness, overcast)
    u.drift.value.set(atmosphere.driftX, atmosphere.driftZ)
    u.snow.value = c.snow
    const curtain = Math.max(c.rain, c.snow, 0.28 * smooth(0.45, 0.75, c.cover))
    const shafts = smooth(0.04, 0.16, clock.sun.y) * smooth(0.18, 0.35, c.cover) * (1 - smooth(0.62, 0.84, c.cover))
    u.fall.value.set(c.wx / 12, c.wz / 12, curtain, shafts)

    for (const [m, level] of bakedEnv) m.envMapIntensity = level * u.light.value.g
    viewVisibility.set(camera, debug ? 0 : visibility)
    return visibility
  }

  return { sky, update, volumetric, wx, incident: lighting.uniforms.wxLight.value }
}
