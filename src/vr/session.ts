// WebXR session lifecycle, stereo rig placement, seated/standing calibration,
// and world-camera synchronization.
//
// Architectural invariant:
// Three.js WebXRManager overwrites the XR camera's local position/quaternion every
// frame inside `rig`. Rather than patching 50+ world, weather, audio, wildlife and
// cockpit modules to call getWorldPosition(), we render stereo with `vr.camera`
// (child of `vr.rig`) and sync the resulting world pose onto the app's parentless
// `camera` every frame before world/audio/interaction updates run.
import * as T from 'three'
import { chooseTargetFrameRate, isStandaloneVR, vrProfile, type VRProfile } from './profile'

const UP = new T.Vector3(0, 1, 0)
const FORWARD = new T.Vector3(0, 0, -1)
const tmpFwd = new T.Vector3()

/** Extract heading (rotation around +Y, radians) from a local headset quaternion. */
export function extractYaw(q: T.Quaternion): number {
  tmpFwd.copy(FORWARD).applyQuaternion(q)
  const len = Math.hypot(tmpFwd.x, tmpFwd.z)
  if (len < 1e-4) return 0
  return Math.atan2(-tmpFwd.x, -tmpFwd.z)
}

export type VRSessionCallbacks = {
  readonly getScale?: () => number
  readonly onSupportChange?: (supported: boolean) => void
  readonly onStart?: (profile: VRProfile) => void
  readonly onEnd?: () => void
  readonly onFrameRateChange?: (frameRate: number) => void
}

export function createVRSession(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  callbacks: VRSessionCallbacks = {},
) {
  const standalone = isStandaloneVR()
  let profile = vrProfile(standalone, callbacks.getScale?.() ?? 0.85)

  const rig = new T.Group()
  rig.name = 'vr-rig'
  scene.add(rig)

  const xrCamera = new T.PerspectiveCamera(90, 1, profile.near, profile.far)
  xrCamera.name = 'vr-camera'
  rig.add(xrCamera)

  const controller0 = renderer.xr.getController(0)
  const controller1 = renderer.xr.getController(1)
  const grip0 = renderer.xr.getControllerGrip(0)
  const grip1 = renderer.xr.getControllerGrip(1)
  rig.add(controller0, controller1, grip0, grip1)

  let supported = false
  let session: XRSession | null = null
  let calibrated = false
  let enteredAt = 0
  let activeFrameRate = profile.targetFrameRate
  const headOffset = new T.Vector3()
  let yawOffset = 0

  // Pre-entry renderer and desktop world-camera snapshots restored on normal exit
  // or failed/fallback session setup.
  let savedRenderer: { pixelRatio: number; width: number; height: number } | null = null
  let savedCamera: {
    camera: T.PerspectiveCamera
    near: number
    far: number
    fov: number
    aspect: number
  } | null = null
  const sizeScratch = new T.Vector2()

  const tmpPos = new T.Vector3()
  const tmpQuat = new T.Quaternion()
  const tmpScale = new T.Vector3()
  const unYaw = new T.Quaternion()
  const localHeadPos = new T.Vector3()
  const localHeadQuat = new T.Quaternion()

  function captureRendererState() {
    if (savedRenderer) return
    if (typeof renderer.getSize !== 'function' || typeof renderer.getPixelRatio !== 'function') return
    renderer.getSize(sizeScratch)
    savedRenderer = {
      pixelRatio: renderer.getPixelRatio(),
      width: sizeScratch.x,
      height: sizeScratch.y,
    }
  }

  function restoreRendererState() {
    if (!savedRenderer) return
    const { pixelRatio, width, height } = savedRenderer
    savedRenderer = null
    if (typeof renderer.setPixelRatio === 'function') renderer.setPixelRatio(pixelRatio)
    if (typeof renderer.setSize === 'function' && width > 0 && height > 0) {
      renderer.setSize(width, height, false)
    }
  }

  function restoreWorldCameraState() {
    if (!savedCamera) return
    const { camera: cam, near, far, fov, aspect } = savedCamera
    savedCamera = null
    cam.near = near
    cam.far = far
    cam.fov = fov
    cam.aspect = aspect
    cam.updateProjectionMatrix()
  }

  async function probeSupport() {
    try {
      const xr = (navigator as Navigator & { xr?: XRSystem }).xr
      if (!xr || typeof xr.isSessionSupported !== 'function') return false
      const ok = await xr.isSessionSupported('immersive-vr')
      if (ok !== supported) {
        supported = ok
        callbacks.onSupportChange?.(supported)
      }
      return ok
    } catch {
      return false
    }
  }
  void probeSupport()

  function readSessionFrameRate(s: XRSession | null): number | undefined {
    const hz = (s as (XRSession & { frameRate?: number }) | null)?.frameRate
    return typeof hz === 'number' && Number.isFinite(hz) && hz > 0 ? hz : undefined
  }

  function syncFrameRate(fallback?: number) {
    const actual = readSessionFrameRate(session) ?? fallback ?? profile.targetFrameRate
    if (actual === activeFrameRate) return
    activeFrameRate = actual
    callbacks.onFrameRateChange?.(activeFrameRate)
  }

  function onFrameRateChange() {
    syncFrameRate()
  }

  function onSessionEnd() {
    session?.removeEventListener('end', onSessionEnd)
    session?.removeEventListener('frameratechange', onFrameRateChange)
    session = null
    calibrated = false
    renderer.xr.enabled = false
    restoreRendererState()
    restoreWorldCameraState()
    callbacks.onEnd?.()
  }

  async function enter(): Promise<boolean> {
    if (session) return true
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr
    if (!xr || typeof xr.requestSession !== 'function') return false
    profile = vrProfile(standalone, callbacks.getScale?.() ?? 0.85)
    xrCamera.near = profile.near
    xrCamera.far = profile.far
    xrCamera.updateProjectionMatrix()

    const optionalFeatures = ['local-floor', 'bounded-floor', 'layers']
    let nextSession: XRSession
    try {
      nextSession = await xr.requestSession('immersive-vr', { optionalFeatures })
    } catch {
      // Fallback for runtimes that reject optional layer/bounded-floor requests.
      nextSession = await xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] })
    }

    session = nextSession
    calibrated = false
    enteredAt = performance.now()
    captureRendererState()

    // Probe reference space BEFORE calling renderer.xr.setSession so Three's
    // WebXRManager never overwrites its saved desktop size/DPR on a failed
    // local-floor attempt before falling back to local.
    let refSpaceType: XRReferenceSpaceType = 'local-floor'
    if (typeof session.requestReferenceSpace === 'function') {
      try {
        await session.requestReferenceSpace('local-floor')
      } catch {
        refSpaceType = 'local'
      }
    }

    renderer.xr.setReferenceSpaceType(refSpaceType)
    renderer.xr.setFramebufferScaleFactor(profile.framebufferScale)
    renderer.xr.setFoveation(profile.foveation)
    renderer.xr.enabled = true
    try {
      await renderer.xr.setSession(session)
    } catch (error) {
      if (refSpaceType === 'local-floor') {
        // Restore renderer size/DPR before retrying with 'local' so WebXRManager
        // snapshots the original pre-entry size/DPR instead of XR layer dimensions.
        const saved = savedRenderer
        restoreRendererState()
        if (saved) savedRenderer = saved
        try {
          renderer.xr.setReferenceSpaceType('local')
          await renderer.xr.setSession(session)
        } catch (fallbackError) {
          await session.end().catch(() => {})
          session = null
          renderer.xr.enabled = false
          restoreRendererState()
          restoreWorldCameraState()
          throw fallbackError
        }
      } else {
        await session.end().catch(() => {})
        session = null
        renderer.xr.enabled = false
        restoreRendererState()
        restoreWorldCameraState()
        throw error
      }
    }

    // Register 'end' AFTER renderer.xr.setSession so Three's WebXRManager
    // onSessionEnd runs first (clearing isPresenting) before our cleanup runs.
    session.addEventListener('end', onSessionEnd)
    session.addEventListener('frameratechange', onFrameRateChange)

    // Request the highest smooth display refresh rate supported by the headset,
    // but always pace against the actual rate the runtime settles on.
    const rateSession = session as XRSession & {
      frameRate?: number
      supportedFrameRates?: Float32Array
      updateTargetFrameRate?: (rate: number) => Promise<void>
    }
    activeFrameRate = readSessionFrameRate(session) ?? profile.targetFrameRate
    const maxSupported = chooseTargetFrameRate(rateSession.supportedFrameRates, Infinity)
    const rate = maxSupported ?? chooseTargetFrameRate(rateSession.supportedFrameRates, profile.targetFrameRate)
    if (rate && typeof rateSession.updateTargetFrameRate === 'function') {
      try {
        await rateSession.updateTargetFrameRate(rate)
        if (session !== nextSession) return false
        activeFrameRate = readSessionFrameRate(session) ?? rate
      } catch {
        if (session !== nextSession) return false
        activeFrameRate = readSessionFrameRate(session) ?? profile.targetFrameRate
      }
    }

    // Keep xr.enabled false outside stereo scene draws so offscreen passes
    // (tracks, cloud shadows, water mirror, rain map) never render in stereo.
    renderer.xr.enabled = false
    callbacks.onStart?.(profile)
    return true
  }

  async function exit() {
    if (!session) return
    await session.end().catch(() => {})
  }

  function recenter() {
    calibrated = false
  }

  /**
   * Read the current headset local pose (in XR reference space) and place `rig`
   * so that the calibrated head lands at `(targetEyePos, targetBaseQuat)`.
   *
   * When `pivotCurrentXZ` is true (on foot), horizontal room offset is absorbed
   * so snap-turning rotates around the player's actual head rather than swinging
   * them in a circle around the playspace origin.
   */
  function placeRig(
    targetEyePos: T.Vector3,
    targetBaseQuat: T.Quaternion,
    xrFrame?: XRFrame,
    pivotCurrentXZ = false,
  ) {
    if (session) syncFrameRate()
    // Sample raw headset local pose from the current XRFrame when available.
    const refSpace = renderer.xr.getReferenceSpace?.()
    const viewerPose = xrFrame && refSpace ? xrFrame.getViewerPose(refSpace) : null
    if (viewerPose) {
      const p = viewerPose.transform.position
      const o = viewerPose.transform.orientation
      localHeadPos.set(p.x, p.y, p.z)
      localHeadQuat.set(o.x, o.y, o.z, o.w)
      if (!calibrated) {
        headOffset.copy(localHeadPos)
        yawOffset = extractYaw(localHeadQuat)
        calibrated = true
      } else if (pivotCurrentXZ) {
        headOffset.x = localHeadPos.x
        headOffset.z = localHeadPos.z
      }
    }

    unYaw.setFromAxisAngle(UP, -yawOffset)
    rig.quaternion.copy(targetBaseQuat).multiply(unYaw)
    tmpPos.copy(headOffset).applyQuaternion(rig.quaternion)
    rig.position.copy(targetEyePos).sub(tmpPos)
    rig.updateMatrixWorld(true)
  }

  /**
   * Update Three.js's XR camera from `rig.matrixWorld` + current viewer pose and
   * mirror the resulting world-space head pose onto the app's parentless `camera`.
   */
  function syncWorldCamera(worldCamera: T.PerspectiveCamera) {
    if (!renderer.xr.isPresenting) return
    if (!savedCamera) {
      savedCamera = {
        camera: worldCamera,
        near: worldCamera.near,
        far: worldCamera.far,
        fov: worldCamera.fov,
        aspect: worldCamera.aspect,
      }
    }
    renderer.xr.updateCamera(xrCamera)
    const camXR = renderer.xr.getCamera()
    camXR.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale)
    worldCamera.position.copy(tmpPos)
    worldCamera.quaternion.copy(tmpQuat)
    worldCamera.scale.set(1, 1, 1)
    worldCamera.near = xrCamera.near
    worldCamera.far = xrCamera.far
    worldCamera.matrixWorld.copy(camXR.matrixWorld)
    worldCamera.matrixWorldInverse.copy(camXR.matrixWorldInverse)
    worldCamera.projectionMatrix.copy(camXR.projectionMatrix)
    worldCamera.projectionMatrixInverse.copy(camXR.projectionMatrixInverse)
    const projY = camXR.projectionMatrix.elements[5]
    if (projY > 1e-4) {
      worldCamera.fov = (2 * Math.atan(1 / projY) * 180) / Math.PI
    }
  }

  /** World-space horizontal look direction of the headset, for walking in the look direction. */
  function worldHeadYaw(worldCamera: T.PerspectiveCamera): number {
    tmpFwd.copy(FORWARD).applyQuaternion(worldCamera.quaternion)
    const len = Math.hypot(tmpFwd.x, tmpFwd.z)
    if (len < 1e-4) return 0
    return Math.atan2(tmpFwd.x, -tmpFwd.z)
  }

  function setFoveation(value: number) {
    if (typeof renderer.xr.setFoveation === 'function') {
      renderer.xr.setFoveation(Math.max(0, Math.min(1, value)))
    }
  }

  function dispose() {
    if (session) {
      session.removeEventListener('end', onSessionEnd)
      session.removeEventListener('frameratechange', onFrameRateChange)
      void session.end().catch(() => {})
      session = null
    }
    restoreRendererState()
    restoreWorldCameraState()
    rig.removeFromParent()
  }

  return {
    rig,
    camera: xrCamera,
    controllers: [controller0, controller1] as const,
    grips: [grip0, grip1] as const,
    get standalone() {
      return standalone
    },
    get supported() {
      return supported
    },
    get presenting() {
      return Boolean(renderer.xr.isPresenting)
    },
    get session() {
      return session
    },
    get profile() {
      return profile
    },
    get enteredAt() {
      return enteredAt
    },
    get frameRate() {
      return activeFrameRate
    },
    probeSupport,
    enter,
    exit,
    recenter,
    placeRig,
    syncWorldCamera,
    worldHeadYaw,
    setFoveation,
    dispose,
  }
}
