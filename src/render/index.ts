import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { altitude, smooth } from '../land'
import type { VolumetricClouds } from '../weather/volumetric'
import { createPost, type PostQuality } from './post'
import { reflectLayer } from './reflection'
import { casterLayer, configureShadow, snapSun } from './shadows'

export const quality = {
  low: { post: 'low', world: 768, cockpit: 1024, reflection: 320 },
  medium: { post: 'medium', world: 1024, cockpit: 1536, reflection: 448 },
  high: { post: 'high', world: 1536, cockpit: 2560, reflection: 576 },
  ultra: { post: 'ultra', world: 2048, cockpit: 3072, reflection: 768 },
} as const
export const defaultQuality = quality.medium

// Use a separate view layer only during rendering. Camera picking, external
// views and reflections keep their normal world-space depth and layers.
const cabin = 1
const shadowLayer = 4

export type QualitySettings = {
  readonly temporal?: boolean
  readonly post: PostQuality
  readonly world: number
  readonly cockpit: number
  readonly reflection: number
}

export type CloudPipeline = {
  readonly volumetric: VolumetricClouds
  setDeferredPrecip(deferred: boolean): void
  renderDeferredPrecip(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depthTex: T.DepthTexture): void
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
  function shareLight(o: T.Object3D) {
    if (
      o === sun ||
      o === nearSun ||
      !(o instanceof T.HemisphereLight || o instanceof T.PointLight || o instanceof T.SpotLight)
    )
      return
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
  const buffer = new T.Vector2()
  type CockpitOccluder = {
    readonly version: number
    build(): { front: Float32Array; double: Float32Array }
  }
  let maskTarget: T.WebGLRenderTarget | null = null
  let maskEroded: T.WebGLRenderTarget | null = null
  const maskFillFront = new T.MeshBasicMaterial({ color: 0xffffff, fog: false, side: T.FrontSide })
  const maskFillDouble = new T.MeshBasicMaterial({ color: 0xffffff, fog: false, side: T.DoubleSide })
  // 3x3 integer texelFetch min erosion at 1/16 res (216x135 = 29k px) followed by
  // a single bilinear textureLod (>= .995) at full native res requires >= 48x48
  // native px of solid cabin coverage (eliminating thin struts/trusses and slits)
  // and keeps >= 24 native px inward margin (clearing ultra wideBloom's 24 px reach).
  const maskErodeMat = new T.ShaderMaterial({
    uniforms: { maskMap: { value: null as T.Texture | null } },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      void main() { gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D maskMap;
      void main() {
        ivec2 sz = textureSize(maskMap, 0) - 1;
        ivec2 c = ivec2(gl_FragCoord.xy);
        float m = 1.;
        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) {
            m = min(m, texelFetch(maskMap, clamp(c + ivec2(dx, dy), ivec2(0), sz), 0).r);
          }
        }
        gl_FragColor = vec4(m, 0., 0., 1.);
      }`,
  })
  const maskStampMat = new T.ShaderMaterial({
    uniforms: { maskMap: { value: null as T.Texture | null } },
    depthTest: true,
    depthFunc: T.AlwaysDepth,
    depthWrite: true,
    colorWrite: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, -1., 1.); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D maskMap;
      varying vec2 vUv;
      void main() {
        if (textureLod(maskMap, vUv, 0.).r < .995) discard;
        gl_FragColor = vec4(0.);
      }`,
  })
  const maskErodeQuad = new FullScreenQuad(maskErodeMat)
  // Draw inside the main world pass (renderOrder = -1000, layer 0 only) so Three's
  // MSAA render target clears and resolves once without mutating internal target state.
  const maskStampGeo = new T.PlaneGeometry(2, 2)
  const maskStampMesh = new T.Mesh(maskStampGeo, maskStampMat)
  maskStampMesh.name = 'cockpitEarlyZMask'
  maskStampMesh.renderOrder = -1000
  maskStampMesh.frustumCulled = false
  maskStampMesh.matrixAutoUpdate = false
  maskStampMesh.matrixWorldAutoUpdate = false
  maskStampMesh.layers.set(0)
  maskStampMesh.visible = false
  scene.add(maskStampMesh)
  const maskClearColor = new T.Color()
  const maskScene = new T.Scene()
  let maskMeshFront: T.Mesh | null = null
  let maskMeshDouble: T.Mesh | null = null
  let maskVersion = -1
  let maskWidth = 1
  let maskHeight = 1
  function ensureMaskTargets() {
    if (!maskTarget || !maskEroded) {
      maskTarget = new T.WebGLRenderTarget(maskWidth, maskHeight, {
        format: T.RGBAFormat,
        type: T.UnsignedByteType,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
      })
      maskEroded = new T.WebGLRenderTarget(maskWidth, maskHeight, {
        format: T.RGBAFormat,
        type: T.UnsignedByteType,
        depthBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
      })
      maskErodeMat.uniforms.maskMap.value = maskTarget.texture
      maskStampMat.uniforms.maskMap.value = maskEroded.texture
    } else if (maskTarget.width !== maskWidth || maskTarget.height !== maskHeight) {
      maskTarget.setSize(maskWidth, maskHeight)
      maskEroded.setSize(maskWidth, maskHeight)
    }
    return { raw: maskTarget, eroded: maskEroded }
  }
  function updateMaskSide(current: T.Mesh | null, positions: Float32Array, mat: T.Material): T.Mesh | null {
    if (!positions.length) {
      if (current) {
        maskScene.remove(current)
        current.geometry.dispose()
      }
      return null
    }
    if (current) {
      const attr = current.geometry.getAttribute('position') as T.BufferAttribute | undefined
      if (attr && attr.array.length === positions.length) {
        ;(attr.array as Float32Array).set(positions)
        attr.needsUpdate = true
      } else {
        current.geometry.dispose()
        const geo = new T.BufferGeometry()
        geo.setAttribute('position', new T.BufferAttribute(positions, 3))
        current.geometry = geo
      }
      return current
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(positions, 3))
    const m = new T.Mesh(geo, mat)
    m.frustumCulled = false
    m.matrixAutoUpdate = false
    m.matrixWorldAutoUpdate = false
    maskScene.add(m)
    return m
  }
  function syncCockpitMask(): boolean {
    const occ = aircraft.userData?.cockpitOccluder as CockpitOccluder | undefined
    if (!occ) return false
    if ((maskMeshFront || maskMeshDouble) && occ.version === maskVersion) return true
    const { front, double } = occ.build()
    maskVersion = occ.version
    maskMeshFront = updateMaskSide(maskMeshFront, front, maskFillFront)
    maskMeshDouble = updateMaskSide(maskMeshDouble, double, maskFillDouble)
    return Boolean(maskMeshFront || maskMeshDouble)
  }

  let warmed = false
  let post: ReturnType<typeof createPost>
  let tier: PostQuality = settings.post, motion = false, sized = false
  function setPostQuality(next: PostQuality, motionBlur = false) {
    if (next === tier && motionBlur === motion) return
    tier = next
    motion = motionBlur
    post?.dispose()
    post = undefined
    if (sized) {
      post = createPost(renderer, tier, motion, settings.temporal)
      resize()
    }
  }
  // Always match the renderer's native drawing buffer 1:1; never downscale.
  function resize() {
    if (!sized) post = createPost(renderer, tier, motion, settings.temporal)
    sized = true
    renderer.getDrawingBufferSize(buffer)
    const width = Math.max(1, buffer.x)
    const height = Math.max(1, buffer.y)
    maskWidth = Math.max(1, Math.ceil(width / 16))
    maskHeight = Math.max(1, Math.ceil(height / 16))
    if (maskTarget && maskEroded && post && !post.history) {
      maskTarget.setSize(maskWidth, maskHeight)
      maskEroded.setSize(maskWidth, maskHeight)
    }
    post?.resize(width, height)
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
    const clear = renderer.autoClearColor, clearDepth = renderer.autoClearDepth, update = scene.matrixWorldAutoUpdate
    const info = renderer.info
    const prevAutoReset = info?.autoReset
    if (info) {
      info.autoReset = false
      info.reset()
    }
    try {
      if (!warmed && !cockpit && renderer.compileAsync) {
        // The menu sees only one side of the aircraft. Include hidden
        // gauges, weather and wildlife before the pilot turns to face them.
        warmed = true
        void renderer.compileAsync(scene, camera)
      }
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
          lastNearPos.distanceToSquared(nearSun.target.position) > 1e-3 ||
          lastNearDir.dot(direction) < 0.99999 ||
          Math.abs(lastNearQuat.dot(aircraft.quaternion)) < 0.99999 ||
          nearShadowAge >= 3
        nearSun.shadow.autoUpdate = nearDirty
      }
      clouds?.volumetric.renderShadow(renderer, camera)
      if (prepareReflection) {
        onPhase?.('reflection')
        sun.layers.enable(reflectLayer)
        if (update) scene.updateMatrixWorld()
        camera.updateMatrixWorld()
        scene.matrixWorldAutoUpdate = false
        prepareReflection(renderer, scene, camera)
      }
      onPhase?.('world')
      if (post && clouds) {
        clouds.volumetric.renderSky(renderer, camera, post.world.width, post.world.height)
        clouds.setDeferredPrecip(true)
      }
      // Cockpit Early-Z pre-mask: render the authoritative opaque airframe shell
      // with matching FrontSide/DoubleSide winding at 1/16 res, erode inward by
      // 5x5 texels (>=32 native px, eliminating struts/slits and clearing ultra
      // wideBloom), then enable maskStampMesh (renderOrder = -1000) inside the
      // single world pass so hardware Early-Z skips hidden terrain/sky pixels.
      let depthPreMasked = false
      if (cockpit && post && !post.history && typeof renderer.clear === 'function' && typeof renderer.getClearColor === 'function') {
        if (syncCockpitMask()) {
          const { raw, eroded } = ensureMaskTargets()
          if (update && scene.matrixWorldAutoUpdate) {
            scene.updateMatrixWorld()
            camera.updateMatrixWorld()
            scene.matrixWorldAutoUpdate = false
          }
          lens.position.copy(camera.position)
          if (airborne) {
            const ae = aircraft.matrixWorld.elements
            lens.position.x -= ae[12]
            lens.position.y -= ae[13]
            lens.position.z -= ae[14]
          }
          for (const occMesh of [maskMeshFront, maskMeshDouble]) {
            if (!occMesh) continue
            occMesh.matrixWorld.copy(aircraft.matrixWorld)
            if (airborne) {
              const e = occMesh.matrixWorld.elements
              e[12] = e[13] = e[14] = 0
            }
          }
          lens.quaternion.copy(camera.quaternion)
          lens.aspect = camera.aspect
          lens.fov = camera.fov
          lens.view = camera.view ? { ...camera.view } : null
          lens.near = 0.012
          lens.far = 8
          lens.layers.set(0)
          lens.updateProjectionMatrix()
          lens.updateMatrixWorld()
          const prevAutoClear = renderer.autoClear
          const prevClearAlpha = renderer.getClearAlpha()
          renderer.getClearColor(maskClearColor)
          try {
            if (shadowMap) shadowMap.autoUpdate = false
            renderer.autoClear = false
            renderer.setRenderTarget(raw)
            renderer.setClearColor(0x000000, 0)
            renderer.clear(true, true, false)
            renderer.render(maskScene, lens)
            renderer.setRenderTarget(eroded)
            maskErodeQuad.render(renderer)
            depthPreMasked = true
          } finally {
            renderer.setClearColor(maskClearColor, prevClearAlpha)
            renderer.autoClear = prevAutoClear
            if (shadowMap && prevShadowAutoUpdate !== undefined) shadowMap.autoUpdate = prevShadowAutoUpdate
          }
        }
      }
      if (post) renderer.setRenderTarget(post.world)
      post?.history?.begin(camera, cockpit)
      maskStampMesh.visible = depthPreMasked
      try {
        renderer.render(scene, camera)
      } finally {
        maskStampMesh.visible = false
      }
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
        try {
          renderer.render(scene, shadowCam)
        } finally {
          renderer.autoClear = prevAutoClear
          scene.background = background
          scene.matrixWorldAutoUpdate = prevUpdate
        }
        cockpitShadowDone = true
      }
      post?.render(camera, cockpit, direction, sun.intensity, clouds?.volumetric, onPhase, depthPreMasked)
      if (post && clouds) clouds.renderDeferredPrecip(renderer, camera, post.world.depthTexture!)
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
      renderer.render(scene, close)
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
      renderer.autoClearDepth = clearDepth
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
    nearSun.dispose()
    scene.remove(maskStampMesh)
    maskStampGeo.dispose()
    if (maskMeshFront) {
      maskScene.remove(maskMeshFront)
      maskMeshFront.geometry.dispose()
      maskMeshFront = null
    }
    if (maskMeshDouble) {
      maskScene.remove(maskMeshDouble)
      maskMeshDouble.geometry.dispose()
      maskMeshDouble = null
    }
    maskTarget?.dispose()
    maskTarget = null
    maskEroded?.dispose()
    maskEroded = null
    maskFillFront.dispose()
    maskFillDouble.dispose()
    maskErodeMat.dispose()
    maskStampMat.dispose()
    maskErodeQuad.dispose()
    post?.dispose()
  }
  // Precompile world, cabin, hands, and post shader programs against their exact
  // render targets and light masks during startup so climbIn/climbOut and first
  // weapon equip never trigger synchronous shader compiles mid-frame.
  async function precompile(camera: T.PerspectiveCamera) {
    warmed = true
    if (!renderer.compileAsync) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    const prevMask = camera.layers.mask
    const prevSunMask = sun.layers.mask
    const prevNearVisible = nearSun.visible
    const hiddenDrawables: T.Object3D[] = []
    const cabinExtras: T.Object3D[] = []
    scene.traverse((o) => {
      if (o === maskStampMesh || o instanceof T.Light) return
      if (!o.visible) {
        hiddenDrawables.push(o)
        o.visible = true
      }
      if (o instanceof T.SkinnedMesh) {
        let underAircraft = false
        for (let p: T.Object3D | null = o; p; p = p.parent) {
          if (p === aircraft) {
            underAircraft = true
            break
          }
        }
        if (!underAircraft) cabinExtras.push(o)
      }
    })
    try {
      // 1. World pass (HDR world FBO, NoToneMapping, layer 0, aircraft exterior + world)
      nearSun.visible = false
      camera.layers.set(0)
      renderer.setRenderTarget(post ? post.world : null)
      await renderer.compileAsync(scene, camera)
      const precompileTerrain = scene.userData.precompileTerrain as
        | ((r: T.WebGLRenderer, c: T.Camera) => Promise<void>)
        | undefined
      if (precompileTerrain) await precompileTerrain(renderer, camera)

      // 2. Cabin pass (default FBO, ACESFilmicToneMapping, cabin layer, nearSun + sharedLights)
      aircraft.traverse(moveToCabin)
      for (const extra of cabinExtras) extra.traverse(moveToCabin)
      if (foreground) foreground.traverse(moveToCabin)
      nearSun.visible = true
      camera.layers.set(cabin)
      renderer.setRenderTarget(null)
      await renderer.compileAsync(aircraft, camera, scene)
      for (const extra of cabinExtras) await renderer.compileAsync(extra, camera, scene)
      if (foreground) await renderer.compileAsync(foreground, camera, scene)

      // 3. On-foot hands pass (default FBO, cabin layer, world sun enabled on cabin, no nearSun)
      if (foreground) {
        nearSun.visible = false
        sun.layers.enable(cabin)
        await renderer.compileAsync(foreground, camera, scene)
      }

      // 4. Post fullscreen quad shaders + cockpit Early-Z pre-mask shaders
      await post?.precompile?.()
      if (post && !post.history) {
        if (syncCockpitMask()) {
          const { raw, eroded } = ensureMaskTargets()
          renderer.setRenderTarget(raw)
          await renderer.compileAsync(maskScene, lens)
          const plane = new T.PlaneGeometry(2, 2)
          const quadMesh = new T.Mesh(plane, maskErodeMat)
          const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
          try {
            renderer.setRenderTarget(eroded)
            await renderer.compileAsync(quadMesh, ortho)
            maskStampMesh.visible = true
            renderer.setRenderTarget(post.world)
            await renderer.compileAsync(maskStampMesh, camera, scene)
          } finally {
            maskStampMesh.visible = false
            plane.dispose()
          }
        }
      }
    } finally {
      for (let i = 0; i < hiddenDrawables.length; i++) hiddenDrawables[i].visible = false
      for (let i = 0; i < nodes.length; i++) nodes[i].layers.mask = masks[i]
      nodes.length = masks.length = 0
      nearSun.visible = prevNearVisible
      sun.layers.mask = prevSunMask
      camera.layers.mask = prevMask
      renderer.setRenderTarget(prevTarget)
    }
  }
  function worldInfo() {
    if (post) return { width: post.world.width, height: post.world.height, samples: post.world.samples }
    renderer.getDrawingBufferSize?.(buffer)
    return {
      width: buffer.x,
      height: buffer.y,
      samples: 0,
    }
  }
  return { render, resize, setPostQuality, setViewModel, precompile, worldInfo, dispose }
}
