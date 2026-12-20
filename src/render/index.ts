import * as T from 'three'
import { configureCamera, setDepthRange, worldDepthMax } from './depth'
import { Sun } from '../tsl/localLights'
import { MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu'
import { cameraProjectionMatrix, cameraViewMatrix, float, Fn, modelWorldMatrix, positionLocal, vec4 } from 'three/tsl'
import { altitude, smooth } from '../land'
import { getSceneWeather } from '../tsl/atmosphere'
import type { VolumetricCloudsTSL } from '../tsl/volumetric'
import { createPost, type PostQuality, type PrecipitationOverlay } from './post'
import { reflectLayer } from './reflection'
import type { GpuPass } from './telemetry'
import { casterLayer, configureShadow, earlyZLayer, snapSun } from './shadows'

export const quality = {
  low: { post: 'low', world: 768, cockpit: 1024, reflection: 320 },
  medium: { post: 'medium', world: 1024, cockpit: 1536, reflection: 448 },
  high: { post: 'high', world: 1536, cockpit: 2560, reflection: 576 },
  ultra: { post: 'ultra', world: 2048, cockpit: 3072, reflection: 768 },
} as const
export const defaultQuality = quality.medium

// View layers used only during rendering; picking, external views and reflections
// keep normal world-space transforms and layers.
const cabin = 1
const shadowLayer = 4

export type QualitySettings = {
  readonly post: PostQuality
  readonly world: number
  readonly cockpit: number
  readonly reflection: number
}

export type CloudPipeline = {
  readonly volumetric: VolumetricCloudsTSL
  readonly precipitation?: PrecipitationOverlay
}

// Draw the valley and the rebased cockpit into a single native HDR image.
// Forward-depth renderers reserve the bottom of the interval for the close lens.
const cabinDepth = 0.0001

export function createPipeline(
  renderer: WebGPURenderer,
  scene: T.Scene,
  aircraft: T.Object3D,
  sun: T.DirectionalLight,
  settings: QualitySettings = defaultQuality,
  prepareReflection?: (renderer: WebGPURenderer, scene: T.Scene, camera: T.PerspectiveCamera) => void,
  clouds?: CloudPipeline,
) {
  // The finish shader owns the display transform. Three would otherwise
  // allocate a second HDR surface and run ACES and sRGB again on every draw.
  function setOutput(graded: boolean) {
    renderer.outputColorSpace = graded ? T.LinearSRGBColorSpace : T.SRGBColorSpace
    renderer.toneMapping = graded ? T.NoToneMapping : T.ACESFilmicToneMapping
  }
  setOutput(settings.post !== 'low')
  renderer.toneMappingExposure = 0.93

  // Three caches the light graph per scene, not per camera. Give the
  // close light its own cache so toggling views keeps both pipelines warm.
  // This read-only view borrows the world tree (including shadow casters)
  // without reparenting or updating it. The close lens stops at 8 m and
  // doesn't need the valley's aerial perspective integration.
  const cabinScene = new T.Scene()
  cabinScene.children = scene.children
  cabinScene.matrixWorldAutoUpdate = false
  cabinScene.environment = scene.environment
  cabinScene.environmentIntensity = scene.environmentIntensity
  cabinScene.environmentRotation.copy(scene.environmentRotation)
  const nearSun = new Sun()
  const texel = configureShadow(sun, settings.world, false)
  configureShadow(nearSun, settings.cockpit, true)

  sun.shadow.camera.layers.enable(cabin)
  sun.shadow.camera.layers.enable(casterLayer)
  nearSun.shadow.camera.layers.enable(cabin)
  nearSun.layers.set(cabin)
  nearSun.layers.enable(shadowLayer)

  // Wire cloud-shadow attenuation onto nearSun using the aircraft's real world position
  // (even when the cabin is rebased to origin at altitude).
  const wx = getSceneWeather(scene)
  if (wx) {
    ;(nearSun as T.DirectionalLight & { colorNode?: unknown }).colorNode = wx.uniforms.nearSunRadiance.mul(
      wx.cloudDirect(wx.uniforms.aircraftPos),
    )
  }

  // Share non-directional lights across reflection, world, shadow, and cockpit passes.
  const sharedLights = new Set<T.Light>()
  const shadowLights = new Set<T.Light>()
  const reflectedLights = new Set<T.Light>()
  function shareLight(o: T.Object3D) {
    if (
      o === sun ||
      o === nearSun ||
      !(o instanceof T.HemisphereLight || o instanceof T.PointLight || o instanceof T.SpotLight)
    ) {
      return
    }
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
    queueMicrotask(() => {
      if (!disposed) child?.traverse(shareLight)
    })
  }
  scene.addEventListener('childadded', onSceneAdd)
  scene.add(nearSun, nearSun.target)

  // Depth-only material for the Cockpit Early-Z pre-mask (colorWrite = false).
  // The opaque part of the airframe hides the landscape behind it.
  const depthMaskMat = new MeshBasicNodeMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    fog: false,
  })
  depthMaskMat.vertexNode = Fn(() => {
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(positionLocal, float(1)))))
    // The same close lens draws the finished cabin. Bias the shell slightly
    // behind the paint to allow for roundoff in the merged geometry.
    const z = renderer.reversedDepthBuffer
      ? clip.z.sub(clip.w.mul(0.00002))
      : clip.z.add(clip.w.mul(0.00002)).mul(cabinDepth)
    return vec4(clip.xy, z, clip.w)
  })()

  const direction = new T.Vector3()
  const buffer = new T.Vector2()
  let post: ReturnType<typeof createPost>
  let tier: PostQuality = settings.post
  let sized = false

  function setPostQuality(next: PostQuality) {
    if (next === tier) return
    tier = next
    setOutput(tier !== 'low')
    post?.dispose()
    post = undefined
    if (sized) {
      post = createPost(renderer, tier, clouds?.precipitation)
      resize()
    }
  }

  function resize(_scale = 1) {
    if (!sized) {
      post = createPost(renderer, tier, clouds?.precipitation)
      sized = true
    }
    renderer.getDrawingBufferSize(buffer)
    const width = Math.max(1, Math.round(buffer.x))
    const height = Math.max(1, Math.round(buffer.y))
    post?.resize(width, height)
  }

  const offset = new T.Vector3()
  const eye = new T.Vector3()
  const nodes: T.Object3D[] = []
  const masks: number[] = []
  const lastWorldFocus = new T.Vector3(Infinity, 0, 0)
  const lastWorldDir = new T.Vector3()
  const lastWorldPos = new T.Vector3(Infinity, 0, 0)
  const lastWorldQuat = new T.Quaternion()
  let lastWorldBlade: number | undefined
  let lastWorldStrength = -1
  let worldShadowAge = 0
  const lastNearPos = new T.Vector3(Infinity, 0, 0)
  const lastNearDir = new T.Vector3()
  const lastNearQuat = new T.Quaternion()
  let lastNearBlade: number | undefined
  let lastNearAirborne: boolean | undefined
  let nearShadowAge = 0

  function moveToCabin(o: T.Object3D) {
    masks.push(o.layers.mask)
    nodes.push(o)
    if (!o.layers.isEnabled(casterLayer)) o.layers.set(cabin)
  }

  // Rebase cabin matrices around origin at altitude so float32 GPU math keeps
  // sub-millimetre precision on cockpit panel needles and placards even 20 km out.
  function translateCabin(sign: number) {
    for (const node of nodes) {
      const e = node.matrixWorld.elements
      e[12] += offset.x * sign
      e[13] += offset.y * sign
      e[14] += offset.z * sign
    }
  }

  type Foreground = T.Object3D & { viewFov?: number }
  const lens = new T.PerspectiveCamera()
  configureCamera(lens, renderer)
  let foreground: Foreground | undefined
  function setViewModel(rig: Foreground) {
    foreground = rig
  }

  function render(
    camera: T.PerspectiveCamera,
    cockpit: boolean,
    onPhase?: (name: GpuPass) => void,
    still = false,
  ) {
    direction.subVectors(sun.position, sun.target.position).normalize()
    snapSun(sun, direction, texel)
    const { x, y, z } = aircraft.position
    if (wx) wx.uniforms.aircraftPos.value.set(x, y, z)
    const height = y - Math.max(0, altitude(x, z))
    const lit = sun.intensity > 0
    const strength = cockpit ? 1 - smooth(48, 80, height) : 1
    const shadow = sun.shadow
    shadow.intensity = strength
    const blade: number | undefined = aircraft.userData.bladeShadowAngle
    const worldDirty =
      !shadow.map ||
      blade !== lastWorldBlade ||
      lastWorldFocus.distanceToSquared(sun.target.position) > 1e-4 ||
      lastWorldDir.dot(direction) < 0.9999995 ||
      lastWorldPos.distanceToSquared(aircraft.position) > 1e-4 ||
      Math.abs(lastWorldQuat.dot(aircraft.quaternion)) < 0.999998 ||
      Math.abs(lastWorldStrength - strength) > 0.01 ||
      worldShadowAge >= 45
    const updateWorldShadow = !shadow.map || (lit && strength > 0 && worldDirty)
    shadow.autoUpdate = updateWorldShadow

    const hands = !cockpit && foreground?.visible
    const lightMask = sun.layers.mask
    const airborne = cockpit && strength === 0
    let shifted = false
    let cameraShifted = false
    const mask = camera.layers.mask
    const background = scene.background
    const near = camera.near
    const far = camera.far
    const clear = renderer.autoClearColor
    const update = scene.matrixWorldAutoUpdate
    const info = renderer.info
    const prevAutoReset = info?.autoReset
    if (info) {
      info.autoReset = false
      info.reset()
    }

    try {
      if (hands) foreground!.traverse(moveToCabin)
      nearSun.visible = cockpit
      if (cockpit) {
        aircraft.traverse(moveToCabin)
        camera.layers.disable(cabin)
        camera.near = 0.45
        camera.updateProjectionMatrix()
        nearSun.color.copy(sun.color)
        nearSun.intensity = sun.intensity
        if (wx) wx.uniforms.nearSunRadiance.value.copy(nearSun.color).multiplyScalar(nearSun.intensity)
        nearSun.shadow.camera.layers.mask = airborne
          ? (1 << cabin) | (1 << casterLayer)
          : sun.shadow.camera.layers.mask
        if (airborne) nearSun.target.position.setScalar(0)
        else nearSun.target.position.copy(aircraft.position)
        nearSun.position.copy(nearSun.target.position).addScaledVector(direction, 115)
        const nearDirty =
          !nearSun.shadow.map ||
          blade !== lastNearBlade ||
          lastNearAirborne !== airborne ||
          lastNearPos.distanceToSquared(nearSun.target.position) > 1e-4 ||
          lastNearDir.dot(direction) < 0.9999995 ||
          Math.abs(lastNearQuat.dot(aircraft.quaternion)) < 0.9999995 ||
          nearShadowAge >= 45
        nearSun.shadow.autoUpdate = !nearSun.shadow.map || (lit && nearDirty)
      }

      clouds?.volumetric.renderShadow(renderer, camera)

      if (prepareReflection) {
        sun.layers.enable(reflectLayer)
        if (update) scene.updateMatrixWorld()
        camera.updateMatrixWorld()
        scene.matrixWorldAutoUpdate = false
      }

      if (post && clouds) {
        onPhase?.('volumetrics')
        clouds.volumetric.renderSky(renderer, camera, post.world.width, post.world.height, still)
      }

      if (prepareReflection) {
        onPhase?.('reflection')
        // The mirror can reuse this frame's sky, but never gets the scene
        // cloud composite. Integrate all the way to the reflected terrain.
        const postCloud = wx?.uniforms.postCloud
        const saved = postCloud?.value
        if (postCloud) postCloud.value = 0
        try {
          prepareReflection(renderer, scene, camera)
        } finally {
          if (postCloud && saved !== undefined) postCloud.value = saved
        }
      }

      // Prepare cabin rebase early so Early-Z pre-mask and final cabin pass share exact transforms.
      // Renders ONLY the pre-merged static airframe depth shell (earlyZLayer, <= 2 draw calls!)
      // instead of all 140 cabin hardware meshes — cutting ~120 overrideMaterial draws & pipelines
      // while preserving ~40% hardware Early-Z rejection behind the panel, glareshield, and cowl.
      const runWorldEarlyZMask = () => {
        if (airborne && !shifted) {
          offset.copy(aircraft.position)
          translateCabin(-1)
          shifted = true
        }
        if (airborne && !cameraShifted) {
          eye.copy(camera.position)
          camera.position.sub(offset)
          cameraShifted = true
        }
        const prevOverride = scene.overrideMaterial
        const prevShadow = renderer.shadowMap.enabled
        const prevAutoClear = renderer.autoClear
        const prevAutoColor = renderer.autoClearColor
        const prevAutoDepth = renderer.autoClearDepth
        const prevBg = scene.background
        const prevNear = camera.near
        const prevFar = camera.far
        const prevCamMask = camera.layers.mask
        const prevMatAuto = scene.matrixWorldAutoUpdate
        camera.layers.set(earlyZLayer)
        camera.near = 0.012
        camera.far = 8
        camera.updateProjectionMatrix()
        scene.overrideMaterial = depthMaskMat
        scene.background = null
        scene.matrixWorldAutoUpdate = false
        renderer.shadowMap.enabled = false
        renderer.autoClear = true
        renderer.autoClearColor = true
        renderer.autoClearDepth = true
        try {
          renderer.render(scene, camera)
        } finally {
          scene.overrideMaterial = prevOverride
          scene.background = prevBg
          scene.matrixWorldAutoUpdate = prevMatAuto
          renderer.shadowMap.enabled = prevShadow
          renderer.autoClear = prevAutoClear
          renderer.autoClearColor = prevAutoColor
          renderer.autoClearDepth = prevAutoDepth
          camera.layers.mask = prevCamMask
          camera.near = prevNear
          camera.far = prevFar
          camera.updateProjectionMatrix()
          if (cameraShifted) {
            camera.position.copy(eye)
            camera.updateMatrixWorld()
            cameraShifted = false
          }
        }
      }

      // A solid scene background forces a depth clear in Three even with
      // autoClear disabled. The sky dome already fills unoccupied pixels.
      if (post) {
        renderer.setRenderTarget(post.world)
      }
      if (post && cockpit) {
        onPhase?.('cabinMask')
        if (renderer.reversedDepthBuffer) setDepthRange(post.world, worldDepthMax, 1)
        runWorldEarlyZMask()
        if (renderer.reversedDepthBuffer) setDepthRange(post.world, 0, worldDepthMax)
        scene.background = null
        const prevAutoClear = renderer.autoClear
        renderer.autoClear = false
        try {
          onPhase?.('world')
          renderer.render(scene, camera)
        } finally {
          scene.background = background
          renderer.autoClear = prevAutoClear
        }
      } else {
        if (post && renderer.reversedDepthBuffer) setDepthRange(post.world, 0, worldDepthMax)
        onPhase?.('world')
        renderer.render(scene, camera)
      }

      if (strength > 0) {
        if (updateWorldShadow) {
          lastWorldFocus.copy(sun.target.position)
          lastWorldDir.copy(direction)
          lastWorldPos.copy(aircraft.position)
          lastWorldQuat.copy(aircraft.quaternion)
          lastWorldBlade = blade
          lastWorldStrength = strength
          worldShadowAge = 0
        } else {
          worldShadowAge++
        }
      }

      if (!cockpit && !hands) {
        post?.render(camera, false, direction, sun.intensity, clouds?.volumetric, onPhase)
        return
      }

      if (hands) {
        sun.layers.enable(cabin)
        shadow.autoUpdate = false
      }
      if (airborne) {
        if (!shifted) {
          offset.copy(aircraft.position)
          translateCabin(-1)
          shifted = true
        }
        if (!cameraShifted) {
          eye.copy(camera.position)
          camera.position.sub(offset)
          cameraShifted = true
        }
      }

      const fov = hands && foreground?.viewFov
      const close = fov || post ? lens : camera
      if (close === lens) {
        lens.position.copy(camera.position)
        lens.quaternion.copy(camera.quaternion)
        lens.aspect = camera.aspect
        lens.fov = fov || camera.fov
        lens.zoom = camera.zoom
        lens.coordinateSystem = camera.coordinateSystem
      }
      close.layers.set(cabin)
      close.near = 0.012
      close.far = 8
      close.updateProjectionMatrix()
      if (post && renderer.reversedDepthBuffer) {
        setDepthRange(post.world, worldDepthMax, 1)
      } else if (post) {
        // Compress only projected Z. Preserve XY, near clipping, lens FOV
        // and world depth through the windows for cloud and contact tests.
        const e = close.projectionMatrix.elements
        e[10] *= cabinDepth
        e[14] *= cabinDepth
        close.projectionMatrixInverse.copy(close.projectionMatrix).invert()
      }
      const autoClear = renderer.autoClear
      renderer.autoClearColor = false
      if (post) renderer.autoClear = false
      scene.background = null
      scene.matrixWorldAutoUpdate = false
      onPhase?.('cockpit')
      try {
        renderer.render(cockpit ? cabinScene : scene, close)
      } finally {
        renderer.autoClear = autoClear
      }
      if (post) {
        if (cameraShifted) {
          camera.position.copy(eye)
          camera.updateMatrixWorld()
          cameraShifted = false
        }
        post.render(camera, cockpit, direction, sun.intensity, clouds?.volumetric, onPhase)
      }

      if (cockpit) {
        if (nearSun.shadow.autoUpdate) {
          lastNearPos.copy(nearSun.target.position)
          lastNearDir.copy(direction)
          lastNearQuat.copy(aircraft.quaternion)
          lastNearBlade = blade
          lastNearAirborne = airborne
          nearShadowAge = 0
        } else {
          nearShadowAge++
        }
      }
    } finally {
      if (post && renderer.reversedDepthBuffer) setDepthRange(post.world)
      clouds?.volumetric.resetFlags()
      if (info && prevAutoReset !== undefined) info.autoReset = prevAutoReset
      if (post && renderer.getRenderTarget()) renderer.setRenderTarget(null)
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
    sun.shadow.camera.layers.disable(cabin)
    sun.shadow.camera.layers.disable(casterLayer)
    sun.shadow.autoUpdate = true
    sun.shadow.intensity = 1
    scene.remove(nearSun, nearSun.target)
    cabinScene.children = []
    cabinScene.dispose()
    nearSun.dispose()
    depthMaskMat.dispose()
    post?.dispose()
  }

  // A different light and clipping range are used inside the cockpit.
  // Prepare both variants while the world is loading so the first view
  // change cannot block simulation on compiling the whole airframe.
  async function precompile(camera: T.PerspectiveCamera, onStage?: (name: string) => void, signal?: AbortSignal) {
    if (!renderer.compileAsync || signal?.aborted) return
    onStage?.('Preparing the valley…')
    // Deliver device notifications queued during world creation before
    // Three starts submitting texture uploads and compiling the scene.
    if (signal) await new Promise<void>(resolve => setTimeout(resolve, 0))
    if (signal?.aborted) return
    const target = renderer.getRenderTarget()
    const background = scene.background
    const nearVisible = nearSun.visible
    const override = scene.overrideMaterial
    const shadows = renderer.shadowMap.enabled
    // Compiling a pipeline doesn't bind the actual mesh or upload a
    // panel. Exercise each first draw in the existing offscreen target.
    // Scissor just the warm-up draws and keep the native viewport intact.
    function warmDraw(view: T.Scene, eye: T.Camera) {
      if (!post || signal?.aborted) return
      const { world } = post
      const { x, y, z, w } = world.scissor
      const enabled = world.scissorTest
      world.scissor.set(0, 0, 1, 1)
      world.scissorTest = true
      try {
        renderer.render(view, eye)
      } finally {
        world.scissor.set(x, y, z, w)
        world.scissorTest = enabled
      }
    }
    const variants: { node: T.Object3D; visible: boolean; culled: boolean; phase: 'both' | 'exterior' | 'cabin' }[] = []
    const outside = camera.clone()
    outside.position.set(0, 3, 14).applyQuaternion(aircraft.quaternion).add(aircraft.position)
    outside.lookAt(aircraft.position)
    outside.updateProjectionMatrix()
    try {
      renderer.setRenderTarget(post?.world ?? null)
      nearSun.visible = false
      // A parked view can miss the close trees and the pilot's hands.
      // Include one representative even when it falls outside the lens.
      scene.traverse((node) => {
        const material = (node as T.Mesh).material
        const phase = node.userData.precompile ?? (!Array.isArray(material) && material?.userData.precompile)
        if (!phase) return
        variants.push({ node, phase, visible: node.visible, culled: node.frustumCulled })
        node.visible ||= phase !== 'cabin'
        node.frustumCulled = false
      })
      await renderer.compileAsync(scene, outside)
      warmDraw(scene, outside)
      if (signal?.aborted) return
      onStage?.('Lighting the cockpit…')
      if (signal?.aborted) return
      for (const { node, visible, phase } of variants) node.visible = visible || phase !== 'exterior'
      aircraft.traverse(moveToCabin)
      scene.background = null
      lens.position.set(0, 0.795, -0.088).applyQuaternion(aircraft.quaternion).add(aircraft.position)
      lens.quaternion.copy(aircraft.quaternion)
      lens.rotateX(-0.18)
      lens.aspect = camera.aspect
      lens.fov = 96
      lens.near = 0.012
      lens.far = 8
      lens.updateProjectionMatrix()
      scene.updateMatrixWorld()
      if (post) {
        lens.layers.set(earlyZLayer)
        scene.overrideMaterial = depthMaskMat
        renderer.shadowMap.enabled = false
        await renderer.compileAsync(scene, lens)
        warmDraw(scene, lens)
        if (signal?.aborted) return
        scene.overrideMaterial = override
        renderer.shadowMap.enabled = shadows
      }
      nearSun.visible = true
      lens.layers.set(cabin)
      await renderer.compileAsync(cabinScene, lens)
      warmDraw(cabinScene, lens)
    } finally {
      for (const { node, visible, culled } of variants) {
        node.visible = visible
        node.frustumCulled = culled
      }
      scene.overrideMaterial = override
      renderer.shadowMap.enabled = shadows
      for (let i = 0; i < nodes.length; i++) nodes[i].layers.mask = masks[i]
      nodes.length = masks.length = 0
      nearSun.visible = nearVisible
      scene.background = background
      renderer.setRenderTarget(target)
    }
    if (signal?.aborted) return
    onStage?.('Preparing the view…')
    await post?.precompile(signal)
  }

  function worldInfo() {
    if (post) return { width: post.world.width, height: post.world.height, samples: post.world.samples }
    renderer.getDrawingBufferSize?.(buffer)
    return { width: buffer.x, height: buffer.y, samples: 0 }
  }

  return { render, resize, setPostQuality, setViewModel, precompile, worldInfo, dispose }
}
