import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { button, Xbox } from '../gamepad'
import { CockpitControls } from '../cockpit/interaction'
import { cabinLayer } from '../render/shadows'
import {
  chooseTargetFrameRate,
  createVRInput,
  createVRSession,
  createVRUI,
  extractYaw,
  isStandaloneVR,
  synthesizeStandardPad,
  vrProfile,
} from './index'

function mkBtn(pressed = false, value = pressed ? 1 : 0) {
  return { pressed, touched: pressed || value > 0, value }
}

function fakeCanvas2D() {
  const ctx = {
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    save() {},
    restore() {},
    rect() {},
    clip() {},
    fillText() {},
    measureText: (s: string) => ({ width: s.length * 10 }),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  }
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
  }
}

describe('Quest 3 VR profile and detection', () => {
  it('identifies standalone Quest headsets and chooses 72 Hz foveated defaults', () => {
    const questUA =
      'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0 SamsungBrowser/4.0 Chrome/128.0.0.0 Mobile VR Safari/537.36'
    expect(isStandaloneVR(questUA)).toBe(true)
    expect(isStandaloneVR('Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0 Safari/537.36')).toBe(false)

    const p = vrProfile(true, 0.85)
    expect(p.foveation).toBe(1)
    expect(p.framebufferScale).toBe(0.85)
    expect(p.targetFrameRate).toBe(72)
    expect(p.cloudBudget).toBeLessThan(0.5)
    expect(chooseTargetFrameRate(new Float32Array([72, 80, 90, 120]), 72)).toBe(72)
    expect(chooseTargetFrameRate(new Float32Array([90, 120]), 72)).toBe(90)
  })
})

describe('VR rig calibration and world-camera sync', () => {
  it('aligns calibrated headset pose to seat eye and preserves 6DOF leaning and bank', () => {
    const scene = new T.Scene()
    const xrCamArray = new T.ArrayCamera()
    const fakeRenderer = {
      xr: {
        enabled: false,
        isPresenting: true,
        getController: () => new T.Group(),
        getControllerGrip: () => new T.Group(),
        getReferenceSpace: () => ({} as XRReferenceSpace),
        updateCamera(cam: T.PerspectiveCamera) {
          cam.parent?.updateMatrixWorld(true)
          // Compose rig world transform * local headset pose
          const local = new T.Matrix4().compose(localPos, localQuat, new T.Vector3(1, 1, 1))
          xrCamArray.matrixWorld.multiplyMatrices(cam.parent!.matrixWorld, local)
          xrCamArray.matrixWorldInverse.copy(xrCamArray.matrixWorld).invert()
          xrCamArray.projectionMatrix.makePerspective(-1, 1, 1, -1, 0.045, 24000)
          xrCamArray.projectionMatrixInverse.copy(xrCamArray.projectionMatrix).invert()
        },
        getCamera: () => xrCamArray,
      },
    } as unknown as T.WebGLRenderer

    const vr = createVRSession(fakeRenderer, scene)
    const worldCamera = new T.PerspectiveCamera(55, 1.6, 0.045, 64000)

    // User sits slightly off-center and turned 30 deg left in their room.
    const localPos = new T.Vector3(0.15, 1.12, -0.08)
    const localQuat = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), 0.5)
    const fakeFrame = {
      getViewerPose: () => ({
        transform: {
          position: { x: localPos.x, y: localPos.y, z: localPos.z },
          orientation: { x: localQuat.x, y: localQuat.y, z: localQuat.z, w: localQuat.w },
        },
      }),
    } as unknown as XRFrame

    const seatEye = new T.Vector3(120, 45.8, -340)
    const planeQuat = new T.Quaternion().setFromEuler(new T.Euler(0.1, -0.8, 0.35, 'YXZ'))
    vr.placeRig(seatEye, planeQuat, fakeFrame)
    vr.syncWorldCamera(worldCamera)

    // World eye lands exactly at the pilot seat eye.
    expect(worldCamera.position.distanceTo(seatEye)).toBeLessThan(1e-4)
    // Forward direction aligns with the aircraft's nose despite the room yaw offset.
    const planeFwd = new T.Vector3(0, 0, -1).applyQuaternion(planeQuat)
    const headFwd = new T.Vector3(0, 0, -1).applyQuaternion(worldCamera.quaternion)
    expect(headFwd.dot(planeFwd)).toBeGreaterThan(0.999)

    // Leaning 10 cm forward in real life moves world eye 10 cm along the aircraft's forward axis.
    const leanForwardLocal = new T.Vector3(0, 0, -0.1).applyAxisAngle(new T.Vector3(0, 1, 0), 0.5)
    localPos.add(leanForwardLocal)
    vr.placeRig(seatEye, planeQuat, fakeFrame)
    vr.syncWorldCamera(worldCamera)
    const moved = worldCamera.position.clone().sub(seatEye)
    expect(moved.length()).toBeCloseTo(0.1, 4)
    expect(moved.normalize().dot(planeFwd)).toBeGreaterThan(0.999)
    expect(Math.abs(extractYaw(localQuat) - 0.5)).toBeLessThan(1e-4)

    vr.dispose()
  })
})

describe('Quest 3 Touch Plus gamepad synthesis', () => {
  it('maps flight sticks, triggers, grips, face buttons, trim, and forwards haptics', async () => {
    const pulses: [number, number, number][] = []
    const left = {
      axes: [0, 0, -0.4, 0.6],
      buttons: [mkBtn(false, 0.2), mkBtn(true, 1), mkBtn(), mkBtn(), mkBtn(true), mkBtn(false)],
    }
    const right = {
      axes: [0, 0, 0.5, 0.7],
      buttons: [mkBtn(true, 0.9), mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(true), mkBtn(false)],
    }
    const pad = synthesizeStandardPad(
      left,
      right,
      {
        mode: 'flight',
        modal: false,
        cockpit: true,
        suppressTriggers: false,
        suppressLeftGrip: false,
        suppressRightGrip: false,
        suppressRightStickY: false,
        smoothTurn: false,
      },
      (s, w, d) => pulses.push([s, w, d]),
    )!

    expect(pad.axes[0]).toBeCloseTo(-0.4)
    expect(pad.axes[1]).toBeCloseTo(0.6)
    expect(pad.buttons[button.lt].value).toBeCloseTo(0.2)
    expect(pad.buttons[button.rt].value).toBeCloseTo(0.9)
    expect(pad.buttons[button.lb].pressed).toBe(true) // left grip -> left rudder
    expect(pad.buttons[button.a].pressed).toBe(true)
    expect(pad.buttons[button.x].pressed).toBe(true)
    expect(pad.buttons[button.down].pressed).toBe(true) // right stick Y > 0.45 -> trim nose up

    await pad.vibrationActuator?.playEffect('dual-rumble', { strongMagnitude: 0.6, weakMagnitude: 0.2, duration: 80 })
    expect(pulses).toEqual([[0.6, 0.2, 80]])

    // When hovering a cockpit switch, triggers are suppressed so trigger pulls flip the switch instead of moving throttle.
    const suppressed = synthesizeStandardPad(left, right, {
      mode: 'flight',
      modal: false,
      cockpit: true,
      suppressTriggers: true,
      suppressLeftGrip: true,
      suppressRightGrip: true,
      suppressRightStickY: false,
      smoothTurn: false,
    })!
    expect(suppressed.buttons[button.rt].value).toBe(0)
    expect(suppressed.buttons[button.lb].pressed).toBe(false)
  })
})

describe('6DOF hand-ray cockpit switch interaction', () => {
  it('highlights and toggles a panel switch via lookRay and vr press/release', () => {
    const controls = new CockpitControls()
    const masterPart = new T.Group()
    masterPart.position.set(0.18, 0.62, -0.55)
    masterPart.updateMatrixWorld(true)
    controls.bind('master', masterPart, [0, 0, 0], 0.025)

    const handOrigin = new T.Vector3(0.22, 0.45, -0.15)
    const handDir = masterPart.position.clone().sub(handOrigin).normalize()
    controls.lookRay(handOrigin, handDir)
    expect(controls.target).toBe('master')
    expect(controls.hitDistance).toBeCloseTo(handOrigin.distanceTo(masterPart.position), 2)

    expect(controls.state.master).toBe(true)
    expect(controls.press('vr')).toBe(true)
    controls.release('vr')
    expect(controls.state.master).toBe(false)
  })
})

describe('VR review regressions (layers, controller identity, stale state, session restore)', () => {
  it('clicks the same Resume button across layers 0, cabinLayer (5), and 0 without dropping cabin clicks', () => {
    const origDoc = globalThis.document
    globalThis.document = {
      createElement: () => fakeCanvas2D(),
    } as unknown as Document
    try {
      const scene = new T.Scene()
      const xrCamera = new T.PerspectiveCamera(90, 1, 0.045, 24000)
      const worldCamera = new T.PerspectiveCamera(55, 1.6, 0.045, 64000)
      worldCamera.position.set(0, 1.6, 0)
      worldCamera.lookAt(0, 1.6, -1)
      worldCamera.updateMatrixWorld(true)

      const ui = createVRUI(scene, xrCamera, { recenter() {}, exitVR() {} })
      let clicks = 0
      const snapshot = {
        open: true,
        eyebrow: 'N72AK',
        title: 'Paused',
        detailLines: [],
        items: [{ label: 'Resume', selected: true, click: () => clicks++ }],
      }

      // First button in redrawSlate sits at y = 58 + 42 + 22 + 28 = 150..204 (center y = 177 on 768px slate).
      // Slate is anchored at z = -1.55, height = 0.99m, so y=177px corresponds to v = 1 - 177/768 = 0.7695 -> +0.2668m above center.
      const aimPoint = new T.Vector3(0, 1.6 + (0.5 - 177 / 768) * (1.32 * (768 / 1024)), -1.55)
      const rayOrigin = new T.Vector3(0, 1.6, 0)
      const rayDir = aimPoint.clone().sub(rayOrigin).normalize()

      const counts: number[] = []
      for (const layer of [0, cabinLayer, 0]) {
        const before = clicks
        const res = ui.update({
          presenting: true,
          snapshot,
          worldCamera,
          ray: { hand: 'right', origin: rayOrigin, direction: rayDir, active: true },
          triggerPressed: true,
          scrollDelta: 0,
          hintText: '',
          blackout: 0,
          vignetteEnabled: true,
          layer,
          dt: 1 / 72,
        })
        expect(res.hovered).toBe(true)
        counts.push(clicks - before)
      }
      expect(counts).toEqual([1, 1, 1])

      // Hiding on exit hides the headset slate immediately.
      ui.hide()
      expect(ui.overlay.visible).toBe(false)
      ui.dispose()
    } finally {
      globalThis.document = origDoc
    }
  })

  it('keeps right controller bound to its Three.js slot after left disconnects and reconnects', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(-0.25, 0.6, -0.1) // slot 0 = left hand at x = -0.25
    c1.position.set(0.25, 0.6, -0.1) // slot 1 = right hand at x = +0.25
    g0.position.copy(c0.position)
    g1.position.copy(c1.position)
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const controls = new CockpitControls()
    const leftSwitch = new T.Group()
    leftSwitch.position.set(-0.25, 0.6, -0.6)
    leftSwitch.updateMatrixWorld(true)
    const rightSwitch = new T.Group()
    rightSwitch.position.set(0.25, 0.6, -0.6)
    rightSwitch.updateMatrixWorld(true)
    controls.bind('master', leftSwitch, [0, 0, 0], 0.03)
    controls.bind('alternator', rightSwitch, [0, 0, 0], 0.03)

    const vrInput = createVRInput([c0, c1], [g0, g1], rig)
    const aircraftRoot = new T.Group()

    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const sessionState = { inputSources: [leftSrc, rightSrc] }
    const session = sessionState as unknown as XRSession

    // Three.js WebXRManager connects left -> slot 0, right -> slot 1.
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      cockpitHover: false,
      aircraftRoot,
      currentThrottle: 0,
      dt: 1 / 72,
    }

    // Remove left: session.inputSources shrinks to [rightSrc] (index 0), while Three keeps right on slot 1.
    sessionState.inputSources = [rightSrc]
    c0.dispatchEvent({ type: 'disconnected', data: leftSrc } as never)
    vrInput.update(session, cfg)
    const rayWhileLeftGone = vrInput.readPointerRay()
    expect(rayWhileLeftGone.active).toBe(true)
    expect(rayWhileLeftGone.origin.x).toBeCloseTo(0.25, 4)

    // Reconnect a fresh left source on slot 0 (session.inputSources is [rightSrc, leftSrc2]).
    const leftSrc2 = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    sessionState.inputSources = [rightSrc, leftSrc2]
    c0.dispatchEvent({ type: 'connected', data: leftSrc2 } as never)

    // Pull right trigger -> must aim from x = +0.25 and toggle right switch ('alternator'), NOT left ('master').
    rightPad.buttons[0] = mkBtn(true, 1)
    vrInput.update(session, cfg)
    const ray = vrInput.readPointerRay()
    expect(ray.origin.x).toBeCloseTo(0.25, 4)
    controls.lookRay(ray.origin, ray.direction)
    expect(controls.target).toBe('alternator')
    expect(controls.press('vr')).toBe(true)
    controls.release('vr')
    expect(controls.state.alternator).toBe(false)
    expect(controls.state.master).toBe(true)

    vrInput.dispose()
  })

  it('clears VR ignition hold and stale trigger/stick state on exit and untouched reentry while preserving desktop controls', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c1.position.set(0, 0.6, -0.1)
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const controls = new CockpitControls()
    const magsPart = new T.Group()
    magsPart.position.set(0, 0.6, -0.5)
    magsPart.updateMatrixWorld(true)
    controls.bind('mags', magsPart, [0, 0, 0], 0.03)

    let cancels = 0
    const vrInput = createVRInput([c0, c1], [g0, g1], rig, {
      onPointerCancel: () => {
        cancels++
        controls.release('vr', true)
      },
    })
    const rightPad = {
      axes: [0, 0, 0, 0],
      buttons: [mkBtn(true, 1), mkBtn(), mkBtn(), mkBtn(true, 1), mkBtn(), mkBtn()],
    }
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const session = { inputSources: [rightSrc] } as unknown as XRSession
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      cockpitHover: true,
      aircraftRoot: new T.Group(),
      currentThrottle: 0,
      dt: 0.2,
    }

    // Hold right trigger + right stick click (< 0.38s) on ignition until START engages.
    vrInput.update(session, cfg)
    const ray = vrInput.readPointerRay()
    controls.lookRay(ray.origin, ray.direction)
    expect(controls.press('vr')).toBe(true)
    const xbox = new Xbox()
    controls.update(true, xbox, 0.4)
    expect(controls.state.mags).toBe('START')

    // Exit VR while trigger & right stick click are still held.
    vrInput.reset(true)
    controls.release('vr', true)
    expect(controls.state.mags).toBe('BOTH')
    expect(controls.heldContact).toBeUndefined()

    // 32 desktop frames later, ignition stays BOTH and desktop mouse click works immediately.
    for (let i = 0; i < 32; i++) controls.update(true, xbox, 1 / 60)
    expect(controls.state.mags).toBe('BOTH')
    expect(controls.press('mouse')).toBe(true)
    // Calling VR release while desktop mouse holds must NOT cancel the mouse hold.
    controls.release('vr', true)
    expect(controls.heldContact?.key).toBe('mags')
    controls.release('mouse')
    expect(controls.heldContact).toBeUndefined()

    // Re-enter VR with untouched controllers: no stale trigger release or pause pulse.
    const untouchedPad = {
      axes: [0, 0, 0, 0],
      buttons: [mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(false, 0), mkBtn(), mkBtn()],
    }
    const rightSrc2 = { handedness: 'right', gamepad: untouchedPad } as unknown as XRInputSource
    const session2 = { inputSources: [rightSrc2] } as unknown as XRSession
    c1.dispatchEvent({ type: 'connected', data: rightSrc2 } as never)
    vrInput.reset(false)
    vrInput.update(session2, { ...cfg, dt: 1 / 72 })
    expect(vrInput.triggerPressed).toBe(false)
    expect(vrInput.triggerReleased).toBe(false)
    expect(vrInput.pauseRequested).toBe(false)
    expect(vrInput.recenterRequested).toBe(false)
    expect(cancels).toBe(0)

    vrInput.dispose()
  })

  it('restores desktop camera far/fov and renderer size/DPR after local-floor fallback to local and session end', async () => {
    const scene = new T.Scene()
    const xrCamArray = new T.ArrayCamera()
    let width = 1280
    let height = 720
    let dpr = 1.5
    let refType: XRReferenceSpaceType = 'local-floor'
    let setSessionCalls = 0
    const endListeners: (() => void)[] = []

    const fakeSession = {
      addEventListener(type: string, fn: () => void) {
        if (type === 'end') endListeners.push(fn)
      },
      removeEventListener(type: string, fn: () => void) {
        if (type === 'end') {
          const i = endListeners.indexOf(fn)
          if (i >= 0) endListeners.splice(i, 1)
        }
      },
      async requestReferenceSpace(type: XRReferenceSpaceType) {
        if (type === 'local-floor') throw new Error('local-floor unsupported')
        return {} as XRReferenceSpace
      },
      async end() {
        for (const fn of [...endListeners]) fn()
      },
    } as unknown as XRSession

    let savedByThreeSize = { w: 0, h: 0 }
    let savedByThreeDpr = 1
    const fakeRenderer = {
      getPixelRatio: () => dpr,
      setPixelRatio(next: number) {
        dpr = next
      },
      getSize(out: T.Vector2) {
        return out.set(width, height)
      },
      setSize(w: number, h: number) {
        width = w
        height = h
      },
      xr: {
        enabled: false,
        isPresenting: false,
        setReferenceSpaceType(t: XRReferenceSpaceType) {
          refType = t
        },
        setFramebufferScaleFactor() {},
        setFoveation() {},
        getController: () => new T.Group(),
        getControllerGrip: () => new T.Group(),
        getReferenceSpace: () => ({} as XRReferenceSpace),
        async setSession(s: XRSession) {
          setSessionCalls++
          // Mirror Three.js r187 WebXRManager.setSession: snapshot size/DPR,
          // resize to XR projection layer, then requestReferenceSpace.
          savedByThreeDpr = dpr
          savedByThreeSize = { w: width, h: height }
          dpr = 1
          width = 3600
          height = 1900
          await s.requestReferenceSpace(refType)
          s.addEventListener('end', () => {
            fakeRenderer.xr.isPresenting = false
            dpr = savedByThreeDpr
            width = savedByThreeSize.w
            height = savedByThreeSize.h
          })
          fakeRenderer.xr.isPresenting = true
        },
        updateCamera() {
          xrCamArray.matrixWorld.identity()
          xrCamArray.matrixWorldInverse.identity()
          xrCamArray.projectionMatrix.makePerspective(-1, 1, 1, -1, 0.045, 24000)
          xrCamArray.projectionMatrixInverse.copy(xrCamArray.projectionMatrix).invert()
        },
        getCamera: () => xrCamArray,
      },
    } as unknown as T.WebGLRenderer

    const origNav = globalThis.navigator
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Quest 3 OculusBrowser',
        xr: {
          isSessionSupported: async () => true,
          requestSession: async () => fakeSession,
        },
      },
    })

    try {
      let endedWithPresenting: boolean | undefined
      const vr = createVRSession(fakeRenderer, scene, {
        onEnd: () => {
          endedWithPresenting = vr.presenting
        },
      })
      const worldCamera = new T.PerspectiveCamera(55, 1280 / 720, 0.045, 64000)

      expect(await vr.enter()).toBe(true)
      // Reference space was probed before setSession so Three.js only entered once with 'local'.
      expect(setSessionCalls).toBe(1)
      expect(refType).toBe('local')
      expect(width).toBe(3600)
      expect(height).toBe(1900)
      expect(dpr).toBe(1)

      vr.syncWorldCamera(worldCamera)
      expect(worldCamera.far).toBe(24000)

      await vr.exit()
      // On exit: isPresenting is already false when onEnd runs, size/DPR & camera.far are restored.
      expect(endedWithPresenting).toBe(false)
      expect(width).toBe(1280)
      expect(height).toBe(720)
      expect(dpr).toBe(1.5)
      expect(worldCamera.far).toBe(64000)
      expect(worldCamera.near).toBe(0.045)
      expect(worldCamera.fov).toBe(55)

      vr.dispose()
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav })
    }
  })
})
