import * as T from 'three'
import { altitude, smooth } from '../land'
import type { VolumetricClouds } from '../weather/volumetric'
import { createPost, type PostQuality } from './post'
import { screen } from './detail'
import { reflectLayer } from './reflection'
import { reconstruction } from './upscale'
import { casterLayer, configureShadow, snapSun } from './shadows'

export const quality = {
  low: { post: 'low', world: 768, cockpit: 1024, reflection: 320, highDetailCrowns: false },
  medium: { post: 'medium', world: 1024, cockpit: 1536, reflection: 448, highDetailCrowns: false },
  high: { post: 'high', world: 1536, cockpit: 2560, reflection: 576, highDetailCrowns: true, lines: 1080 },
  ultra: { post: 'ultra', world: 2048, cockpit: 3072, reflection: 768, highDetailCrowns: true, lines: 1080 },
} as const
export const defaultQuality = quality.medium

// Use a separate view layer only during rendering. Camera picking, external
// views and reflections keep their normal world-space depth and layers.
const cabin = 1
const shadowLayer = 4

export type QualitySettings = {
  readonly temporal?: boolean
  /** Finish the picture once at world size, then enlarge and sharpen it (post/fsr.ts). */
  readonly fsr?: boolean
  readonly post: PostQuality
  readonly world: number
  readonly cockpit: number
  readonly reflection: number
  /** The fewest lines the world is drawn with, where the window has that many. */
  readonly lines?: number
}

export type CloudPipeline = {
  readonly volumetric: VolumetricClouds
  setDeferredPrecip(deferred: boolean): void
  renderDeferredPrecip(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depthTex: T.DepthTexture): void
  precompile?(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera): Promise<void>
}

export function createPipeline(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  aircraft: T.Object3D,
  sun: T.DirectionalLight,
  settings: QualitySettings = defaultQuality,
  prepareReflection?: (renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera) => void,
  clouds?: CloudPipeline,
) {
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.93
  const nearSun = new T.DirectionalLight()
  const texel = configureShadow(sun, settings.world, false)
  configureShadow(nearSun, settings.cockpit, true)
  // Both lights need the Cub and nearby trees even when drawing one layer.
  sun.shadow.camera.layers.enable(cabin)
  sun.shadow.camera.layers.enable(casterLayer)
  nearSun.shadow.camera.layers.enable(cabin)
  nearSun.layers.set(cabin)
  nearSun.layers.enable(shadowLayer)
  // Keep non-directional scene lights visible across reflection, world,
  // shadow-only, and cockpit passes so all share one light count and never thrash lights.state.version.
  const sharedLights = new Set<T.Light>()
  const shadowLights = new Set<T.Light>()
  const reflectedLights = new Set<T.Light>()
  const cabinLights = new Set<T.Light>()
  function shareLight(o: T.Object3D) {
    if (
      o === sun ||
      o === nearSun ||
      !(o instanceof T.HemisphereLight || o instanceof T.PointLight || o instanceof T.SpotLight)
    )
      return
    cabinLights.add(o)
    if (!o.layers.isEnabled(cabin)) {
      o.layers.enable(cabin)
      sharedLights.add(o)
    }
    if (!o.layers.isEnabled(shadowLayer)) {
      o.layers.enable(shadowLayer)
      shadowLights.add(o)
    }
    if (!o.layers.isEnabled(reflectLayer)) {
      o.layers.enable(reflectLayer)
      reflectedLights.add(o)
    }
  }
  scene.traverse(shareLight)
  let disposed = false
  const onSceneAdd = ({ child }: { child: T.Object3D }) => {
    child?.traverse(shareLight)
    // Catch lights added to a group right after scene.add(group) (Three's childadded does not bubble).
    queueMicrotask(() => {
      if (!disposed) child?.traverse(shareLight)
    })
  }
  scene.addEventListener('childadded', onSceneAdd)
  scene.add(nearSun, nearSun.target)
  const direction = new T.Vector3()
  const viewport = new T.Vector4()
  const buffer = new T.Vector2()
  let frame: T.FramebufferTexture | undefined

  const output = reconstruction()
  let cockpitSeen = false
  let renderedFrames = 0
  let post: ReturnType<typeof createPost>
  let tier: PostQuality = settings.post, motion = false, currentScale = 0
  function setPostQuality(next: PostQuality, motionBlur = false) {
    if (next === tier && motionBlur === motion) return
    tier = next
    motion = motionBlur
    post?.dispose()
    post = undefined
    if (currentScale) {
      post = createPost(renderer, tier, motion, settings.temporal, settings.fsr)
      resize(currentScale)
    }
  }
  function resize(scale: number) {
    if (!currentScale) post = createPost(renderer, tier, motion, settings.temporal, settings.fsr)
    renderer.getDrawingBufferSize(buffer)
    scale = Math.max(scale, Math.min(1, (settings.lines ?? 0) / buffer.y))
    currentScale = scale
    const width = Math.max(1, Math.round(buffer.x * scale))
    const height = Math.max(1, Math.round(buffer.y * scale))
    if (post) {
      frame?.dispose()
      frame = undefined
      output.set()
      post.resize(width, height, scale * renderer.getPixelRatio() / (globalThis.devicePixelRatio || 1))
      return
    }
    if (frame && frame.image.width === width && frame.image.height === height) return
    frame?.dispose()
    frame = undefined
    // The compositor also enlarges a reduced presentation buffer. Restore
    // detail there even when the world fills that buffer one-to-one.
    if (scale < 1 || renderer.getPixelRatio() < globalThis.devicePixelRatio) {
      frame = new T.FramebufferTexture(width, height)
      frame.minFilter = frame.magFilter = T.LinearFilter
    }
    output.set(frame)
  }

  const offset = new T.Vector3(), eye = new T.Vector3()
  const nodes: T.Object3D[] = [], masks: number[] = []
  const lastWorldFocus = new T.Vector3(Infinity, 0, 0)
  const lastWorldDir = new T.Vector3()
  const lastWorldPos = new T.Vector3(Infinity, 0, 0)
  const lastWorldQuat = new T.Quaternion()
  let lastWorldStrength = -1, worldShadowAge = 0
  const lastNearPos = new T.Vector3(Infinity, 0, 0)
  const lastNearDir = new T.Vector3()
  const lastNearQuat = new T.Quaternion()
  let lastNearAirborne: boolean | undefined, nearShadowAge = 0
  function moveToCabin(o: T.Object3D) {
    masks.push(o.layers.mask)
    nodes.push(o)
    if (!o.layers.isEnabled(casterLayer)) o.layers.set(cabin)
  }

  // Three uploads model matrices and shadow coordinates as float32. At
  // 20 km the roundoff is already larger than small panel hardware. When
  // clear of scenery, draw the cabin about its own origin. Leave all
  // authored transforms untouched, including those used for picking.
  function translateCabin(sign: number) {
    for (const node of nodes) {
      const e = node.matrixWorld.elements
      e[12] += offset.x * sign
      e[13] += offset.y * sign
      e[14] += offset.z * sign
    }
  }

  const cabinRoots = new Set<T.Object3D>()
  const cabinChildren: T.Object3D[] = []
  function includeRoot(o: T.Object3D | undefined) {
    let cur = o
    while (cur && cur.parent !== scene) cur = cur.parent ?? undefined
    if (cur && !cabinRoots.has(cur)) {
      cabinRoots.add(cur)
      cabinChildren.push(cur)
    }
  }
  // Cabin and airborne cockpit-shadow passes draw only the target rig plus cabin
  // lights. Temporarily scoping scene.children skips walking unrelated world
  // subtrees in Three.js projectObject (which cannot prune by layer).
  function isolatedChildren(target: T.Object3D | undefined, includeSun: boolean) {
    cabinRoots.clear()
    cabinChildren.length = 0
    includeRoot(target)
    includeRoot(nearSun)
    includeRoot(nearSun.target)
    if (includeSun) {
      includeRoot(sun)
      includeRoot(sun.target)
    }
    for (const light of cabinLights) includeRoot(light)
    return cabinChildren
  }

  type Foreground = T.Object3D & { viewFov?: number }
  const lens = new T.PerspectiveCamera()
  const shadowCam = new T.PerspectiveCamera()
  shadowCam.layers.set(shadowLayer)
  let foreground: Foreground | undefined
  function setViewModel(rig: Foreground) {
    foreground = rig
  }

  function render(
    camera: T.PerspectiveCamera,
    cockpit: boolean,
    onPhase?: (name: 'reflection' | 'world' | 'postAo' | 'postBloom' | 'postFinish' | 'cockpit') => void,
  ) {
    screen.pixelsPerMetre = (camera.projectionMatrix.elements[5] * worldInfo().height) / 2
    direction.subVectors(sun.position, sun.target.position).normalize()
    snapSun(sun, direction, texel)
    const { x, y, z } = aircraft.position
    const height = y - Math.max(0, altitude(x, z))
    // Fade out the local ground map once its receivers are beyond reach.
    // Keep the shader variant and texture alive, never show a stale map.
    const strength = cockpit ? 1 - smooth(48, 80, height) : 1
    const shadow = sun.shadow
    shadow.intensity = strength
    const worldDirty =
      !shadow.map ||
      lastWorldFocus.distanceToSquared(sun.target.position) > 1e-4 ||
      lastWorldDir.dot(direction) < 0.9999995 ||
      lastWorldPos.distanceToSquared(aircraft.position) > 1e-4 ||
      Math.abs(lastWorldQuat.dot(aircraft.quaternion)) < 0.999998 ||
      Math.abs(lastWorldStrength - strength) > 0.01 ||
      worldShadowAge >= 4
    const updateWorldShadow = !shadow.map || (strength > 0 && worldDirty)
    shadow.autoUpdate = updateWorldShadow
    const hands = !cockpit && foreground?.visible
    const lightMask = sun.layers.mask
    const airborne = cockpit && strength === 0
    let shifted = false
    let cameraShifted = false
    let cockpitShadowDone = false
    const shadowMap = renderer.shadowMap as (T.WebGLShadowMap & {
      render?: (lights: T.Light[], scene: T.Scene, camera: T.Camera) => void
    }) | undefined
    const prevShadowAutoUpdate = shadowMap?.autoUpdate
    const mask = camera.layers.mask, background = scene.background
    const near = camera.near, far = camera.far
    const clear = renderer.autoClearColor, update = scene.matrixWorldAutoUpdate
    const info = renderer.info
    const prevAutoReset = info?.autoReset
    if (info) {
      info.autoReset = false
      info.reset()
    }
    if (frame) renderer.getViewport(viewport)
    try {
      if (cockpit) cockpitSeen = true
      // Carry the first-person layer through the same native-resolution
      // depth clear as the cabin. Reuse the world shadow map on foot.
      if (hands) foreground!.traverse(moveToCabin)
      nearSun.visible = cockpit
      if (cockpit) {
        // Includes instruments and weather glass attached after construction.
        aircraft.traverse(moveToCabin)
        camera.layers.disable(cabin)
        camera.near = 0.45
        camera.updateProjectionMatrix()
        nearSun.color.copy(sun.color)
        nearSun.intensity = sun.intensity
        nearSun.shadow.camera.layers.mask = airborne ? (1 << cabin) | (1 << casterLayer) : sun.shadow.camera.layers.mask
        if (airborne) nearSun.target.position.setScalar(0)
        else nearSun.target.position.copy(aircraft.position)
        nearSun.position.copy(nearSun.target.position).addScaledVector(direction, 115)
        const nearDirty =
          !nearSun.shadow.map ||
          lastNearAirborne !== airborne ||
          lastNearPos.distanceToSquared(nearSun.target.position) > 1e-4 ||
          lastNearDir.dot(direction) < 0.9999995 ||
          Math.abs(lastNearQuat.dot(aircraft.quaternion)) < 0.9999995 ||
          nearShadowAge >= 3
        nearSun.shadow.autoUpdate = nearDirty
      }
      clouds?.volumetric.renderShadow(renderer, camera)
      // Defer the full-scene water reflection pass until Frame 1 so Frame 0 compiles
      // only the primary view shaders (Spruce Creek's menu framing shows no water).
      if (prepareReflection && renderedFrames > 0) {
        onPhase?.('reflection')
        sun.layers.enable(reflectLayer)
        if (update) scene.updateMatrixWorld()
        camera.updateMatrixWorld()
        scene.matrixWorldAutoUpdate = false
        prepareReflection(renderer, scene, camera)
      }
      renderedFrames++
      if (frame) {
        const ratio = renderer.getPixelRatio()
        renderer.setViewport(0, 0, frame.image.width / ratio, frame.image.height / ratio)
      }
      onPhase?.('world')
      if (post && clouds) {
        clouds.volumetric.renderSky(renderer, camera, post.world.width, post.world.height)
        clouds.setDeferredPrecip(true)
      }
      if (post) renderer.setRenderTarget(post.world)
      post?.history?.begin(camera, cockpit)
      renderer.render(scene, camera)
      if (strength > 0) {
        if (updateWorldShadow) {
          lastWorldFocus.copy(sun.target.position)
          lastWorldDir.copy(direction)
          lastWorldPos.copy(aircraft.position)
          lastWorldQuat.copy(aircraft.quaternion)
          lastWorldStrength = strength
          worldShadowAge = 0
        } else {
          worldShadowAge++
        }
      }
      post?.history?.end()
      // Render the cockpit shadow map before postFinish binds the native MSAA
      // default framebuffer, using a shadow-only camera on shadowLayer (same light
      // count, zero color draws, autoClear=false). That keeps postFinish and the
      // cabin overlay in one unbroken default-FBO pass (no mid-frame MSAA store/reload).
      if (cockpit && post && shadowMap?.enabled && nearSun.shadow.autoUpdate) {
        if (airborne) {
          offset.copy(aircraft.position)
          translateCabin(-1)
          shifted = true
        }
        const prevUpdate = scene.matrixWorldAutoUpdate
        const prevAutoClear = renderer.autoClear
        scene.matrixWorldAutoUpdate = false
        scene.background = null
        renderer.autoClear = false
        // Resolve post.world once while still in world phase.
        renderer.setRenderTarget(null)
        onPhase?.('cockpit')
        const prevChildren = airborne ? scene.children : undefined
        if (airborne) scene.children = isolatedChildren(aircraft, false)
        try {
          renderer.render(scene, shadowCam)
        } finally {
          if (prevChildren) scene.children = prevChildren
          renderer.autoClear = prevAutoClear
          scene.background = background
          scene.matrixWorldAutoUpdate = prevUpdate
        }
        cockpitShadowDone = true
      }
      post?.render(camera, cockpit, direction, sun.intensity, clouds?.volumetric, onPhase)
      if (post && clouds) clouds.renderDeferredPrecip(renderer, camera, post.world.depthTexture!)
      if (frame) {
        onPhase?.('postFinish')
        renderer.copyFramebufferToTexture(frame)
        renderer.setViewport(viewport)
        output.render(renderer)
      }
      if (!cockpit && !hands) return
      if (hands) {
        sun.layers.enable(cabin)
        shadow.autoUpdate = false
      }
      // Clear depth only. The 17 km landscape never shares quantization
      // with the pilot's 12 mm near plane. Instruments stay at native size.
      if (airborne) {
        if (!shifted) {
          offset.copy(aircraft.position)
          translateCabin(-1)
          shifted = true
        }
        eye.copy(camera.position)
        camera.position.sub(offset)
        cameraShifted = true
      }
      // Keep the horizon, binocular zoom and post-processing on the world
      // projection. A held gun has its own lens in this existing depth pass.
      const fov = hands && foreground?.viewFov
      const close = fov ? lens : camera
      if (fov) {
        lens.position.copy(camera.position)
        lens.quaternion.copy(camera.quaternion)
        lens.aspect = camera.aspect
        lens.fov = fov
      }
      close.layers.set(cabin)
      close.near = 0.012
      close.far = 8
      close.updateProjectionMatrix()
      renderer.autoClearColor = false
      scene.background = null
      scene.matrixWorldAutoUpdate = false
      if (cockpitShadowDone && shadowMap) shadowMap.autoUpdate = false
      onPhase?.('cockpit')
      const isolateClose =
        Boolean(hands) ||
        cockpitShadowDone ||
        airborne ||
        !shadowMap?.enabled ||
        !nearSun.shadow.autoUpdate
      const prevCloseChildren = isolateClose ? scene.children : undefined
      if (isolateClose) scene.children = isolatedChildren(cockpit ? aircraft : foreground, Boolean(hands))
      try {
        renderer.render(scene, close)
      } finally {
        if (prevCloseChildren) scene.children = prevCloseChildren
      }
      if (cockpit) {
        if (nearSun.shadow.autoUpdate) {
          lastNearPos.copy(nearSun.target.position)
          lastNearDir.copy(direction)
          lastNearQuat.copy(aircraft.quaternion)
          lastNearAirborne = airborne
          nearShadowAge = 0
        } else {
          nearShadowAge++
        }
      }
    } finally {
      clouds?.volumetric.resetFlags()
      clouds?.setDeferredPrecip(false)
      post?.history?.end()
      if (shadowMap && prevShadowAutoUpdate !== undefined) shadowMap.autoUpdate = prevShadowAutoUpdate
      if (info && prevAutoReset !== undefined) info.autoReset = prevAutoReset
      if (post && renderer.getRenderTarget()) renderer.setRenderTarget(null)
      if (frame) renderer.setViewport(viewport)
      scene.matrixWorldAutoUpdate = update
      sun.layers.mask = lightMask
      if (cockpit || hands) {
        if (hands) shadow.autoUpdate = true
        if (shifted) translateCabin(1)
        if (cameraShifted) {
          camera.position.copy(eye)
          camera.updateMatrixWorld()
        }
        for (let i = 0; i < nodes.length; i++) nodes[i].layers.mask = masks[i]
        nodes.length = masks.length = 0
        nearSun.visible = false
        renderer.autoClearColor = clear
        scene.background = background
        camera.layers.mask = mask
        camera.near = near
        camera.far = far
        camera.updateProjectionMatrix()
      }
    }
  }
  function dispose() {
    disposed = true
    scene.removeEventListener('childadded', onSceneAdd)
    for (const light of sharedLights) light.layers.disable(cabin)
    for (const light of shadowLights) light.layers.disable(shadowLayer)
    for (const light of reflectedLights) light.layers.disable(reflectLayer)
    sharedLights.clear()
    shadowLights.clear()
    reflectedLights.clear()
    cabinLights.clear()
    sun.shadow.camera.layers.disable(cabin)
    sun.shadow.camera.layers.disable(casterLayer)
    sun.shadow.autoUpdate = true
    sun.shadow.intensity = 1
    scene.remove(nearSun, nearSun.target)
    nearSun.dispose()
    frame?.dispose()
    output.dispose()
    post?.dispose()
  }
  const nextFrame = () =>
    new Promise<void>((resolve) =>
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0),
    )

  // Collect unique (material, geometry attribute signature) visible meshes so progressive
  // precompile warms what the pilot will actually see first without stalling GPUs that
  // lack KHR_parallel_shader_compile (e.g. Vulkan ANGLE, mobile Safari/Android).
  function uniqueMeshes(root: T.Object3D) {
    const seen = new WeakMap<T.Material, Set<string>>()
    const list: T.Object3D[] = []
    const walk = (o: T.Object3D) => {
      if (!o.visible) return
      const mesh = o as T.Mesh
      if (mesh.isMesh || (o as T.Points).isPoints) {
        const geom = mesh.geometry
        if (geom) {
          const sig = [o.type, ...Object.keys(geom.attributes)].join(',')
          let fresh = false
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            if (!m) continue
            let set = seen.get(m)
            if (!set) seen.set(m, (set = new Set()))
            if (!set.has(sig)) {
              set.add(sig)
              fresh = true
            }
          }
          if (fresh && !o.children.length) list.push(o)
        }
      }
      for (const child of o.children) walk(child)
    }
    walk(root)
    return list
  }

  // Precompile world, cabin, hands, and post shader programs against their exact
  // render targets and light masks so climbIn/climbOut and first weapon equip never
  // trigger synchronous shader compiles mid-frame. When `progressive` is true, time-slices
  // individual meshes across frames (<= 4 ms/frame) so GPUs without KHR_parallel_shader_compile
  // stay 100% interactive during boot.
  async function precompile(camera: T.PerspectiveCamera, progressive = false) {
    if (!renderer.compileAsync) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    const prevMask = camera.layers.mask
    const prevSunMask = sun.layers.mask
    const prevNearVisible = nearSun.visible
    const restore = () => {
      for (let i = 0; i < nodes.length; i++) nodes[i].layers.mask = masks[i]
      nodes.length = masks.length = 0
      nearSun.visible = prevNearVisible
      sun.layers.mask = prevSunMask
      camera.layers.mask = prevMask
      renderer.setRenderTarget(prevTarget)
    }
    const compileSliced = async (targetRoot: T.Object3D, setup: () => void, stopIfCockpit = false) => {
      const list = uniqueMeshes(targetRoot)
      for (let i = 0; i < list.length; ) {
        if (disposed || (stopIfCockpit && cockpitSeen)) return
        await nextFrame()
        if (disposed || (stopIfCockpit && cockpitSeen)) return
        const start = performance.now()
        setup()
        try {
          // Compile 1 mesh minimum per frame; continue only if well under budget (<= 3 ms).
          do {
            renderer.compile(list[i++], camera, scene)
          } while (i < list.length && performance.now() - start < 3)
        } finally {
          restore()
        }
      }
    }
    try {
      if (!progressive) {
        // 1. World pass (HDR world FBO, NoToneMapping, layer 0, aircraft exterior + world)
        nearSun.visible = false
        camera.layers.set(0)
        renderer.setRenderTarget(post ? post.world : null)
        await renderer.compileAsync(scene, camera)

        // 2. Cabin pass (default FBO, ACESFilmicToneMapping, cabin layer, nearSun + sharedLights)
        aircraft.traverse(moveToCabin)
        if (foreground) foreground.traverse(moveToCabin)
        nearSun.visible = true
        camera.layers.set(cabin)
        renderer.setRenderTarget(null)
        await renderer.compileAsync(aircraft, camera, scene)
        if (foreground) await renderer.compileAsync(foreground, camera, scene)

        // 3. On-foot hands pass (default FBO, cabin layer, world sun enabled on cabin, no nearSun)
        if (foreground) {
          nearSun.visible = false
          sun.layers.enable(cabin)
          await renderer.compileAsync(foreground, camera, scene)
        }

        // 4. Post fullscreen quad shaders and offscreen weather/cloud/rain-map shaders
        await post?.precompile?.()
        await clouds?.precompile?.(renderer, camera)
        return
      }

      // Progressive time-sliced warming strictly after Frame 0.
      // 1. Cabin meshes (stops immediately if user enters cockpit so visible meshes render first)
      await compileSliced(
        aircraft,
        () => {
          aircraft.traverse(moveToCabin)
          nearSun.visible = true
          camera.layers.set(cabin)
          renderer.setRenderTarget(null)
        },
        true,
      )
      if (disposed) return

      // 2. On-foot hands meshes (if attached)
      if (foreground) {
        await compileSliced(foreground, () => {
          foreground!.traverse(moveToCabin)
          nearSun.visible = false
          sun.layers.enable(cabin)
          camera.layers.set(cabin)
          renderer.setRenderTarget(null)
        })
        if (disposed) return
      }

      // 3. Post & cloud shaders (yield before each so frames stay interactive)
      await nextFrame()
      if (disposed) return
      await post?.precompile?.()
      await nextFrame()
      if (disposed) return
      await clouds?.precompile?.(renderer, camera)
    } finally {
      restore()
    }
  }
  function worldInfo() {
    if (post) return { width: post.world.width, height: post.world.height, samples: post.world.samples }
    renderer.getDrawingBufferSize?.(buffer)
    return {
      width: frame ? frame.image.width : buffer.x,
      height: frame ? frame.image.height : buffer.y,
      samples: 0,
    }
  }
  return { render, resize, setPostQuality, setViewModel, precompile, worldInfo, dispose }
}
