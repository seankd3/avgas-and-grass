import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { VolumetricClouds } from '../../weather/volumetric'
import { fires } from '../../fx/flame'
import { fullscreen } from '../upscale'
import { bloom } from './bloom'
import { temporal } from './temporal'
import { cameraImage } from './camera'
import { easu, NATIVE_SHARPNESS, rcas, SHARPNESS } from './fsr'
import { daytime, eyes } from './meter'
import { occlusion, visibility } from './occlusion'

export const postQuality = {
  low: null, // Direct filmic output and the existing display-space upscaler.
  medium: { taps: 8, spread: 8, samples: 2 },
  high: { taps: 12, spread: 12, samples: 4 },
  ultra: { taps: 20, spread: 16, samples: 4 },
} as const
export type PostQuality = keyof typeof postQuality

// A full deck removes the beam even at midday. Meter the diffuse sky
// separately, using the actual sun (the shadow camera follows the moon
// at night). Only the toe of the film curve receives this correction.
export function deckRecovery(sky: Pick<VolumetricClouds, 'deck' | 'solarElevation'>, altitude: number) {
  const { deck, solarElevation } = sky
  const below = 1 - T.MathUtils.smoothstep(altitude - deck.x, 0, deck.y)
  return 2.55 * below * deck.w * T.MathUtils.smoothstep(solarElevation, -.015, .15)
}

/**
 * How far deep shade is lifted before the toe of the film curve. A sensor holds more of open shade
 * than that toe does: least under a high sun, more where the light grazes, and most of all in the dark.
 */
export function shadeLift(intensity: number, height: number, solarElevation = 1) {
  const night = 1 - T.MathUtils.smoothstep(solarElevation, .01, .09)
  const day = T.MathUtils.smoothstep(intensity, .18, .43) * (2.1 - .5 * T.MathUtils.smoothstep(height, .06, .50))
  return Math.max(day, 2.3 * night)
}

// Keep alpha-to-coverage for the trees. A packed linear HDR target costs
// four bytes per sample, including highlights above display white.
const hdr = { format: T.RGBFormat, type: T.UnsignedInt101111Type } as const

export function createPost(renderer: T.WebGLRenderer, tier: PostQuality, motion: boolean, taau = false, fsr = false) {
  const preset = postQuality[tier]
  if (!preset || !renderer.extensions.get('EXT_color_buffer_float')) return
  const { spread, samples: desiredSamples } = preset
  // The temporal path has its own reconstruction.
  const once = fsr && !taau
  let samples = 0
  if (!taau) {
    const gl = renderer.getContext() as WebGL2RenderingContext
    const supported: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES)
    samples = supported?.includes(desiredSamples)
      ? desiredSamples
      : supported?.includes(4)
        ? 4
        : supported?.includes(2)
          ? 2
          : 0
    if (!samples) return
  }
  // Three uses zero for a single-sample texture. Any positive count
  // requests multisample renderbuffers and a resolve, even one.
  const world = new T.WebGLRenderTarget(1, 1, {
    ...hdr, samples, count: taau ? 2 : 1, depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
  })
  const contact = new T.WebGLRenderTarget(1, 1, {
    format: T.RGFormat, type: T.HalfFloatType, depthBuffer: false,
    minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  })
  const close = new T.WebGLRenderTarget(1, 1, { ...hdr, depthBuffer: false })
  const wide = new T.WebGLRenderTarget(1, 1, { ...hdr, depthBuffer: false })
  const texel = new T.Vector2(), clipPlanes = new T.Vector2(), frustum = new T.Vector4()
  const sunUV = new T.Vector3()
  const previous = new T.Matrix4(), previousClip = new T.Matrix4()
  const lastEye = new T.Vector3(), lastRotation = new T.Quaternion()
  let lastCockpit: boolean | undefined
  const shared = {
    contactRange: { value: 130 },
    /** What a white surface facing the sun gives back. */
    sunlit: { value: 1 },
    sceneDepth: { value: world.depthTexture }, texel: { value: texel }, clipPlanes: { value: clipPlanes },
  }
  const history = taau ? temporal(renderer, world, texel, clipPlanes, contact.texture, shared.contactRange, shared.sunlit) : undefined
  const screen = { vertexShader: fullscreen, depthTest: false, depthWrite: false, toneMapped: false }
  const ao = new T.ShaderMaterial({
    ...screen, fragmentShader: occlusion, defines: { TAPS: preset.taps },
    uniforms: { ...shared, frustum: { value: frustum } },
  })
  const bright = new T.ShaderMaterial({
    ...screen, fragmentShader: bloom, defines: { PREFILTER: 1 }, uniforms: { source: { value: world.texture } },
  })
  const blur = new T.ShaderMaterial({
    ...screen, fragmentShader: bloom, uniforms: { source: { value: close.texture } },
  })
  // Flames are drawn over the resolved world, and bloom with it.
  const flames = { flames: { value: null as T.Texture | null }, burning: { value: 0 } }
  Object.assign(bright.uniforms, flames)
  fires.marching = true
  const wxSlabRel = new T.Vector2(), wxViewY = new T.Vector3()
  const finish = new T.ShaderMaterial({
    ...screen, toneMapped: true, fragmentShader: cameraImage(taau, once),
    defines: { CAMERA_HDR: 1, MOTION: motion },
    uniforms: {
      ...shared, ...history?.shared, ...flames, frame: { value: world.texture }, contact: { value: contact.texture },
      closeBloom: { value: close.texture }, wideBloom: { value: wide.texture },
      sharpness: { value: 0 }, sunUV: { value: sunUV }, aspect: { value: 1 },
      previousClip: { value: previousClip },
      shadeRecovery: { value: 0 },
      dark: { value: 0 },
      // Read by three.js itself unless the picture goes to the upscaler.
      toneMappingExposure: { value: 1 },
      wxSnow: { value: 0 },
      wxSkyCloud: { value: null as T.Texture | null },
      wxSceneCloud: { value: null as T.Texture | null },
      wxHasSceneCloud: { value: 0 },
      wxMinBound: { value: 0 },
      wxSlabRel: { value: wxSlabRel },
      wxViewY: { value: wxViewY },
    },
  })
  const display = once ? { depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter } as const : undefined
  const composed = display && new T.WebGLRenderTarget(1, 1, display), enlarged = display && new T.WebGLRenderTarget(1, 1, display)
  const enlarge = once ? new T.ShaderMaterial({ ...screen, fragmentShader: easu, uniforms: { frame: { value: composed!.texture } } }) : undefined
  const sharpen = once ? new T.ShaderMaterial({ ...screen, fragmentShader: rcas, uniforms: { frame: { value: null as T.Texture | null }, sharpness: { value: SHARPNESS } } }) : undefined
  const native = new T.Vector2()
  const quad = new FullScreenQuad()
  const { wxSceneCloud, wxHasSceneCloud } = finish.uniforms
  const eye = eyes(renderer, quad, { ...shared, frame: { value: world.texture }, wxSceneCloud, wxHasSceneCloud })
  function pass(material: T.ShaderMaterial, target: T.WebGLRenderTarget | null) {
    quad.material = material
    renderer.setRenderTarget(target)
    quad.render(renderer)
  }
  function resize(width: number, height: number, scale: number) {
    world.setSize(width, height)
    history?.resize()
    contact.setSize(Math.ceil(width / 2), Math.ceil(height / 2))
    close.setSize(Math.ceil(width / 4), Math.ceil(height / 4))
    wide.setSize(Math.ceil(width / spread), Math.ceil(height / spread))
    texel.set(1 / width, 1 / height)
    if (composed && enlarged) {
      composed.setSize(width, height)
      renderer.getDrawingBufferSize(native)
      // Nothing to enlarge at full size: sharpen the picture as it is.
      const larger = native.x > width || native.y > height
      if (larger) enlarged.setSize(native.x, native.y)
      sharpen!.uniforms.frame.value = (larger ? enlarged : composed).texture
      sharpen!.uniforms.sharpness.value = larger ? SHARPNESS : NATIVE_SHARPNESS
    }
    finish.uniforms.aspect.value = width / height
    finish.uniforms.sharpness.value = .28 + .18 * T.MathUtils.clamp(2 * (1 - scale), 0, 1)
    lastCockpit = undefined
  }
  function render(
    camera: T.PerspectiveCamera,
    cockpit: boolean,
    direction: T.Vector3,
    intensity: number,
    clouds?: VolumetricClouds,
    onPass?: (name: 'postAo' | 'postBloom' | 'postFinish') => void,
  ) {
    shared.contactRange.value = Math.min(130, (visibility.get(camera) ?? Infinity) * .4)
    clipPlanes.set(camera.near, camera.far)
    shared.sunlit.value = Math.max(0.15, intensity / Math.PI)
    const p = camera.projectionMatrix.elements
    frustum.set(2 / p[0], 2 / p[5], (p[8] - 1) / p[0], (p[9] - 1) / p[5])
    if (history) {
      const shift = history.shared.jitter.value
      frustum.z += shift.x * frustum.x
      frustum.w += shift.y * frustum.y
    }
    const solar = clouds?.solarElevation
    finish.uniforms.shadeRecovery.value = Math.max(shadeLift(intensity, direction.y, solar), clouds ? deckRecovery(clouds, camera.position.y) : 0)
    finish.uniforms.dark.value = 1 - T.MathUtils.smoothstep(solar ?? 1, -.16, .02)
    sunUV.copy(direction).transformDirection(camera.matrixWorldInverse)
    const facing = -sunUV.z
    if (cockpit && facing > 0) {
      sunUV.applyMatrix4(camera.projectionMatrix).multiplyScalar(.5).addScalar(.5)
      const margin = Math.min(sunUV.x, sunUV.y, 1 - sunUV.x, 1 - sunUV.y)
      sunUV.z = T.MathUtils.smoothstep(margin, 0, .1) * T.MathUtils.smoothstep(intensity, .4, 3.5)
    } else sunUV.z = 0
    if (motion) {
      if (lastCockpit === cockpit && lastEye.distanceToSquared(camera.position) < 100 &&
          Math.abs(lastRotation.dot(camera.quaternion)) > .995) {
        previousClip.multiplyMatrices(previous, camera.matrixWorld).multiply(camera.projectionMatrixInverse)
      } else previousClip.identity()
      previous.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      lastEye.copy(camera.position)
      lastRotation.copy(camera.quaternion)
      lastCockpit = cockpit
    }
    if (clouds) {
      const jitter = history?.shared.jitter.value
      const active = clouds.renderScene(renderer, camera, world.depthTexture!, world.width, world.height, jitter)
      if (active) {
        finish.uniforms.wxSnow.value = clouds.whiteout
        finish.uniforms.wxSkyCloud.value = clouds.skyTexture
        finish.uniforms.wxSceneCloud.value = clouds.sceneTexture
        finish.uniforms.wxHasSceneCloud.value = 1
        finish.uniforms.wxMinBound.value = clouds.minBound
        wxSlabRel.copy(clouds.slabRel)
        wxViewY.set(
          clouds.camRight.y * frustum.x,
          clouds.camUp.y * frustum.y,
          clouds.camRight.y * frustum.z + clouds.camUp.y * frustum.w + clouds.camFwd.y,
        )
      } else {
        finish.uniforms.wxHasSceneCloud.value = 0
      }
    } else {
      finish.uniforms.wxHasSceneCloud.value = 0
    }
    // Each post pass draws an opaque fullscreen triangle, so per-pass clears are redundant.
    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      onPass?.('postAo')
      pass(ao, contact)
      const fire = fires.march(renderer, camera, world.depthTexture!, world.width, world.height)
      flames.flames.value = fire
      flames.burning.value = fire ? 1 : 0
      onPass?.('postBloom')
      pass(bright, close)
      pass(blur, wide)
      if (history) finish.uniforms.frame.value = history.accumulate(camera, cockpit, pass)
      if (clouds) eye?.update(camera, daytime(clouds.solarElevation))
      onPass?.('postFinish')
      if (composed && enlarged) {
        finish.uniforms.toneMappingExposure.value = renderer.toneMappingExposure
        pass(finish, composed)
        if (sharpen!.uniforms.frame.value === enlarged.texture) pass(enlarge!, enlarged)
        pass(sharpen!, null)
      } else pass(finish, null)
    } finally {
      renderer.autoClear = prevClear
    }
  }
  async function precompile() {
    if (!renderer.compileAsync) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    const plane = new T.PlaneGeometry(2, 2)
    const mesh = new T.Mesh(plane, ao)
    const ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    try {
      for (const [mat, target] of [
        [ao, contact],
        [bright, close],
        [blur, wide],
        [finish, composed ?? null],
        ...(eye ? [[eye.material, eye.target]] as const : []),
        ...(once ? [[enlarge!, enlarged!], [sharpen!, null]] as const : []),
      ] as const) {
        mesh.material = mat
        renderer.setRenderTarget(target)
        await renderer.compileAsync(mesh, ortho)
      }
      if (eye) await renderer.compileAsync(eye.points, ortho)
      await fires.warm(renderer)
    } finally {
      renderer.setRenderTarget(prevTarget)
      plane.dispose()
    }
  }
  function dispose() {
    fires.marching = false
    history?.dispose()
    eye?.dispose()
    for (const resource of [world, contact, close, wide, ao, bright, blur, finish, composed, enlarged, enlarge, sharpen, quad]) resource?.dispose()
  }
  return { world, history, resize, render, precompile, dispose }
}
