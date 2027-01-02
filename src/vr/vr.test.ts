import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { button, Xbox } from '../gamepad'
import { Bindings } from '../ui/bindings'
import { CockpitControls } from '../cockpit/interaction'
import { cabinLayer } from '../render/shadows'
import {
  chooseTargetFrameRate,
  createVRInput,
  createVRPacer,
  createVRSession,
  createVRUI,
  extractYaw,
  isStandaloneVR,
  synthesizeStandardPad,
  VR_PAD_SOURCE,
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
    expect(p.targetFrameRate).toBe(90)
    expect(p.cloudBudget).toBeLessThan(0.5)
    expect(chooseTargetFrameRate(new Float32Array([72, 80, 90, 120]), Infinity)).toBe(120)
    expect(chooseTargetFrameRate(new Float32Array([72, 80, 90, 120]), 90)).toBe(90)
    expect(chooseTargetFrameRate(new Float32Array([72, 80]), 90)).toBe(80)
  })

  it('demotes and promotes adaptive VR pacing tiers smoothly under sustained load/headroom', () => {
    const pacer = createVRPacer(true, 90)
    const startIndex = pacer.tierIndex
    expect(pacer.tier.foveation).toBe(1)
    // Sustained over-budget frames (15ms > 11.1ms * 1.12) demote after cooldown + 12 frames.
    let demoted = null
    for (let i = 0; i < 60; i++) demoted = pacer.observe(15, 9) ?? demoted
    expect(demoted).not.toBeNull()
    expect(pacer.tierIndex).toBe(startIndex + 1)
    expect(pacer.tier.cloudBudget).toBeLessThan(0.35)
    expect(pacer.tier.shadowStride).toBeGreaterThanOrEqual(3)
    // Sustained clean frames (10.5ms, 3.5ms CPU) promote back up without oscillating early.
    let promoted = null
    for (let i = 0; i < 260; i++) promoted = pacer.observe(10.5, 3.5) ?? promoted
    expect(promoted).not.toBeNull()
    expect(pacer.tierIndex).toBe(startIndex)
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

  it('cancels VR-owned synthetic A and L-stick holds on exit or hand disconnect without tapping, while preserving real Xbox, mouse, keyboard, and normal tap/hold', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(0, 0.6, -0.1)
    c1.position.set(0, 0.6, -0.1)
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const controls = new CockpitControls()
    const magsPart = new T.Group()
    magsPart.position.set(0, 0.6, -0.5)
    magsPart.updateMatrixWorld(true)
    controls.bind('mags', magsPart, [0, 0, 0], 0.03)

    const xbox = new Xbox()
    const cancelHand = (hand?: 'left' | 'right') => {
      controls.release('vr', true)
      if (!xbox.isOwnedBy(VR_PAD_SOURCE)) return
      if (hand === undefined || vrInput.handForButton(xbox.physicalButton(button.a)) === hand) {
        controls.release('a', true)
      }
      if (hand === undefined || vrInput.handForButton(xbox.physicalButton(button.leftStick)) === hand) {
        controls.release('stick', true)
      }
    }
    const vrInput = createVRInput([c0, c1], [g0, g1], rig, {
      onHandLost: (hand) => cancelHand(hand),
    })

    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const sessionState = { inputSources: [leftSrc, rightSrc] }
    const session = sessionState as unknown as XRSession
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      aircraftRoot: new T.Group(),
      currentThrottle: 0,
      dt: 1 / 72,
    }

    const stepVR = () => {
      const p = vrInput.update(session, cfg)
      xbox.read(p ? [p] : [])
      controls.update(true, xbox, cfg.dt)
    }

    // Highlight ignition.
    vrInput.syncSources(session)
    const r = vrInput.readHandRay('right')
    controls.lookRay(r.origin, r.direction)
    expect(controls.target).toBe('mags')

    // Case A: Hold synthetic A for 5 frames then disconnect right hand (left stays connected).
    rightPad.buttons[4] = mkBtn(true, 1)
    for (let i = 0; i < 5; i++) stepVR()
    expect(controls.heldContact?.key).toBe('mags')
    expect(controls.state.mags).toBe('BOTH')
    sessionState.inputSources = [leftSrc]
    c1.dispatchEvent({ type: 'disconnected', data: rightSrc } as never)
    stepVR()
    expect(controls.state.mags).toBe('BOTH') // Must NOT tap BOTH -> OFF!
    expect(controls.heldContact).toBeUndefined()

    // Case B: Hold synthetic L-stick click for 5 frames then exit VR.
    leftPad.buttons[3] = mkBtn(true, 1)
    for (let i = 0; i < 5; i++) stepVR()
    expect(controls.heldContact?.key).toBe('mags')
    cancelHand()
    vrInput.reset(true)
    xbox.read([])
    controls.update(true, xbox, 1 / 60)
    expect(controls.state.mags).toBe('BOTH') // Must NOT tap BOTH -> OFF on exit!

    // Case C: Real physical Xbox controller (index 3, same numeric slot as VR_PAD_INDEX)
    // is preserved across VR exit/disconnect and never collides with synthetic VR pad identity.
    const realXboxButtons = Array.from({ length: 16 }, () => mkBtn(false, 0))
    const realXbox = { index: 3, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: realXboxButtons } as unknown as Gamepad
    // Connect real Xbox neutral first (Xbox itself requires neutral rearm after a drop), then press A.
    xbox.read([null, null, null, realXbox])
    controls.update(true, xbox, 1 / 60)
    controls.lookRay(r.origin, r.direction)
    realXboxButtons[button.a] = mkBtn(true, 1)
    xbox.read([null, null, null, realXbox])
    controls.update(true, xbox, 1 / 60)
    expect(xbox.deviceIndex).toBe(3)
    expect(xbox.isOwnedBy(VR_PAD_SOURCE)).toBe(false)
    expect(controls.heldContact?.key).toBe('mags')
    // VR disconnect/exit check must NOT cancel real Xbox hold even at index 3.
    cancelHand('right')
    cancelHand()
    expect(controls.heldContact?.key).toBe('mags')
    // Normal release on real Xbox still taps BOTH -> OFF.
    realXboxButtons[button.a] = mkBtn(false, 0)
    xbox.read([null, null, null, realXbox])
    controls.update(true, xbox, 1 / 60)
    expect(controls.state.mags).toBe('OFF')

    // Desktop keyboard hold is also preserved across VR cancel checks.
    controls.state.mags = 'BOTH'
    controls.lookRay(r.origin, r.direction)
    expect(controls.press('key')).toBe(true)
    controls.release('vr', true)
    controls.release('a', true)
    controls.release('stick', true)
    expect(controls.heldContact?.key).toBe('mags')
    controls.release('key')
    expect(controls.state.mags).toBe('OFF')

    // Case D: Normal VR synthetic A tap and long press still work when hand stays connected.
    controls.state.mags = 'BOTH'
    rightPad.buttons[4] = mkBtn(false, 0)
    leftPad.buttons[3] = mkBtn(false, 0)
    const rightSrc2 = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    sessionState.inputSources = [rightSrc2]
    c1.dispatchEvent({ type: 'connected', data: rightSrc2 } as never)
    xbox.read([])
    stepVR()
    // Tap A -> BOTH -> OFF.
    rightPad.buttons[4] = mkBtn(true, 1)
    stepVR()
    rightPad.buttons[4] = mkBtn(false, 0)
    stepVR()
    expect(controls.state.mags).toBe('OFF')
    // Long press A -> START, then spring back to BOTH on release.
    controls.state.mags = 'BOTH'
    rightPad.buttons[4] = mkBtn(true, 1)
    for (let i = 0; i < 30; i++) stepVR()
    expect(controls.state.mags).toBe('START')
    rightPad.buttons[4] = mkBtn(false, 0)
    stepVR()
    expect(controls.state.mags).toBe('BOTH')

    vrInput.dispose()
  })

  it('acts on left hand cockpit target without driving throttle when right hand is in free space, and preserves free-space throttle', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(-0.25, 0.6, -0.1) // left points straight at master (-0.25, 0.6, -0.6)
    c1.position.set(0.8, 0.6, -0.1) // right points into empty space
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const controls = new CockpitControls()
    const masterPart = new T.Group()
    masterPart.position.set(-0.25, 0.6, -0.6)
    masterPart.updateMatrixWorld(true)
    controls.bind('master', masterPart, [0, 0, 0], 0.03)

    const vrInput = createVRInput([c0, c1], [g0, g1], rig)
    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const session = { inputSources: [leftSrc, rightSrc] } as unknown as XRSession
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const xbox = new Xbox()
    const cfgBase = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      aircraftRoot: new T.Group(),
      currentThrottle: 0.5,
      dt: 1 / 72,
    }

    // Pull left trigger while left ray is on master and right ray is in empty space.
    leftPad.buttons[0] = mkBtn(true, 1)
    vrInput.syncSources(session)
    const lRay = vrInput.readHandRay('left')
    const rRay = vrInput.readHandRay('right')
    const lHit = controls.pickRay(lRay.origin, lRay.direction)
    const rHit = controls.pickRay(rRay.origin, rRay.direction)
    expect(lHit?.key).toBe('master')
    expect(rHit).toBeUndefined()

    const pad = vrInput.update(session, {
      ...cfgBase,
      suppressLeftTrigger: Boolean(lHit),
      suppressRightTrigger: Boolean(rHit),
    })!
    xbox.read([pad])
    // Left trigger must NOT drive throttle (-1); it interacts with master instead.
    expect(xbox.throttle).toBe(0)
    expect(vrInput.leftTrigger.pressed).toBe(true)
    controls.lookRay(lRay.origin, lRay.direction)
    expect(controls.press('vr')).toBe(true)
    leftPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, { ...cfgBase, suppressLeftTrigger: true, suppressRightTrigger: false })
    expect(vrInput.leftTrigger.released).toBe(true)
    controls.release('vr', false)
    expect(controls.state.master).toBe(false)

    // Move left ray into empty space -> left trigger now drives free-space throttle down (-1).
    c0.position.set(-0.9, 0.6, -0.1)
    rig.updateMatrixWorld(true)
    leftPad.buttons[0] = mkBtn(true, 1)
    vrInput.syncSources(session)
    const lHitEmpty = controls.pickRay(vrInput.readHandRay('left').origin, vrInput.readHandRay('left').direction)
    expect(lHitEmpty).toBeUndefined()
    const freePad = vrInput.update(session, {
      ...cfgBase,
      suppressLeftTrigger: false,
      suppressRightTrigger: false,
    })!
    xbox.read([freePad])
    expect(xbox.throttle).toBeCloseTo(-1, 3)

    vrInput.dispose()
  })

  it('requires neutral rearm when right reconnects already pressed over ignition while left highlights master', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(-0.25, 0.6, -0.1) // left aims at master
    c1.position.set(0.25, 0.6, -0.1) // right aims at mags (ignition)
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const controls = new CockpitControls()
    const masterPart = new T.Group()
    masterPart.position.set(-0.25, 0.6, -0.6)
    masterPart.updateMatrixWorld(true)
    const magsPart = new T.Group()
    magsPart.position.set(0.25, 0.6, -0.6)
    magsPart.updateMatrixWorld(true)
    controls.bind('master', masterPart, [0, 0, 0], 0.03)
    controls.bind('mags', magsPart, [0, 0, 0], 0.03)

    const vrInput = createVRInput([c0, c1], [g0, g1], rig)
    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const sessionState = { inputSources: [leftSrc] }
    const session = sessionState as unknown as XRSession
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)

    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      suppressLeftTrigger: true,
      suppressRightTrigger: true,
      aircraftRoot: new T.Group(),
      currentThrottle: 0,
      dt: 1 / 72,
    }

    // Left highlights master.
    vrInput.update(session, cfg)
    const lRay = vrInput.readHandRay('left')
    controls.lookRay(lRay.origin, lRay.direction)
    expect(controls.target).toBe('master')

    // Right reconnects ALREADY PRESSED (trigger down) over ignition.
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(true, 1), mkBtn(), mkBtn(), mkBtn(), mkBtn(true, 1), mkBtn()] }
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    sessionState.inputSources = [leftSrc, rightSrc]
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    // Frame 1 with right still held down: masked by neutral rearm (no surprise press, master untouched).
    const pad1 = vrInput.update(session, cfg)!
    expect(vrInput.rightTrigger.pressed).toBe(false)
    expect(vrInput.rightTrigger.down).toBe(false)
    expect(pad1.buttons[button.a].pressed).toBe(false)
    expect(controls.state.master).toBe(true)
    expect(controls.state.mags).toBe('BOTH')

    // Frame 2: right releases to neutral -> still no release/tap on master or ignition!
    rightPad.buttons[0] = mkBtn(false, 0)
    rightPad.buttons[4] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.released).toBe(false)
    expect(controls.state.master).toBe(true)
    expect(controls.state.mags).toBe('BOTH')

    // Frame 3: right deliberately presses after rearm -> acts on right's current target ('mags'), never 'master'.
    rightPad.buttons[0] = mkBtn(true, 1)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.pressed).toBe(true)
    const rRay = vrInput.readHandRay('right')
    controls.lookRay(rRay.origin, rRay.direction)
    expect(controls.target).toBe('mags')
    expect(controls.press('vr')).toBe(true)
    rightPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.released).toBe(true)
    controls.release('vr', false)
    expect(controls.state.mags).toBe('OFF')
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
      buttons: [mkBtn(false, 0), mkBtn(), mkBtn(), mkBtn(false, 0), mkBtn(), mkBtn()],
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

    // Connect neutral, then press and hold right trigger + right stick click (< 0.38s) on ignition until START engages.
    vrInput.update(session, cfg)
    rightPad.buttons[0] = mkBtn(true, 1)
    rightPad.buttons[3] = mkBtn(true, 1)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.pressed).toBe(true)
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

  it('cancels remapped bindings on the owning hand, drops controls on tracking loss, and preserves pre-start neutral rearm', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(0, 0.6, -0.1)
    c1.position.set(0, 0.6, -0.1)
    g0.position.set(0, 0.6, -0.1)
    g1.position.set(0.25, 0.215, -0.088)
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const aircraftRoot = new T.Group()
    const stick = new T.Group()
    stick.name = 'Stick'
    stick.position.set(0.25, 0.215 - 0.58, -0.088)
    aircraftRoot.add(stick)

    const controls = new CockpitControls()
    const magsPart = new T.Group()
    magsPart.position.set(0, 0.6, -0.5)
    magsPart.updateMatrixWorld(true)
    controls.bind('mags', magsPart, [0, 0, 0], 0.03)

    const bindings = new Bindings()
    bindings.choose('pad', 'flight', 'a', 'x')
    const xbox = new Xbox()
    let vrHeldHand: 'left' | 'right' | null = null
    const cancelHand = (hand: 'left' | 'right') => {
      if (vrHeldHand === hand) {
        vrHeldHand = null
        controls.release('vr', true)
      }
      if (!xbox.isOwnedBy(vrInput.padSource)) return
      if (vrInput.handForButton(xbox.physicalButton(button.a)) === hand) controls.release('a', true)
      if (vrInput.handForButton(xbox.physicalButton(button.leftStick)) === hand) controls.release('stick', true)
    }
    const vrInput = createVRInput([c0, c1], [g0, g1], rig, { onHandLost: cancelHand })

    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const sessionState = { inputSources: [leftSrc, rightSrc] }
    const session = sessionState as unknown as XRSession
    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      aircraftRoot,
      currentThrottle: 0,
      dt: 1 / 72,
    }

    // 1. Startup pre-held buttons connected BEFORE reset(false) (simulating connected before sessionstart).
    rightPad.buttons[0] = mkBtn(true, 1)
    rightPad.buttons[4] = mkBtn(true, 1)
    leftPad.buttons[3] = mkBtn(true, 1)
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)
    vrInput.reset(false) // must preserve initial stale masks for already-connected slots!

    xbox.layout = bindings.layout('flight')
    const pStart = vrInput.update(session, cfg)!
    expect(vrInput.rightTrigger.pressed).toBe(false)
    expect(vrInput.rightTrigger.down).toBe(false)
    expect(pStart.buttons[button.a].pressed).toBe(false)
    expect(pStart.buttons[button.leftStick].pressed).toBe(false)
    // Release pre-held controls -> neutral, no tap.
    rightPad.buttons[0] = mkBtn(false, 0)
    rightPad.buttons[4] = mkBtn(false, 0)
    leftPad.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.released).toBe(false)
    expect(controls.state.mags).toBe('BOTH')

    // 2. Remapped A -> X (on left hand): holding Left X over mags then disconnecting left hand cancels cleanly.
    const r = vrInput.readHandRay('right')
    controls.lookRay(r.origin, r.direction)
    leftPad.buttons[4] = mkBtn(true, 1)
    for (let i = 0; i < 4; i++) {
      const p = vrInput.update(session, cfg)!
      xbox.read([p])
      controls.update(true, xbox, cfg.dt)
    }
    expect(controls.heldContact?.key).toBe('mags')
    sessionState.inputSources = [rightSrc]
    c0.dispatchEvent({ type: 'disconnected', data: leftSrc } as never)
    const pAfterLeftDrop = vrInput.update(session, cfg)!
    xbox.read([pAfterLeftDrop])
    controls.update(true, xbox, cfg.dt)
    expect(controls.state.mags).toBe('BOTH')
    expect(controls.heldContact).toBeUndefined()

    // 3. Tracking loss (controller & grip hidden by Three.js on null poses):
    //    clears active ray, releases stick grab, cancels active trigger hold without tapping,
    //    and suppresses new presses while untracked.
    rightPad.buttons[1] = mkBtn(true, 1)
    vrInput.update(session, cfg)
    expect(vrInput.grab.stickActive).toBe(true)
    g1.position.x = 0.39
    rig.updateMatrixWorld(true)
    vrInput.update(session, cfg)
    expect(vrInput.grab.roll).toBeGreaterThan(0.95)

    rightPad.buttons[0] = mkBtn(true, 1)
    vrInput.update(session, { ...cfg, suppressRightTrigger: true })
    expect(vrInput.rightTrigger.pressed).toBe(true)
    expect(controls.press('vr')).toBe(true)
    vrHeldHand = 'right'

    // Pose returns null -> Three hides controller & grip.
    c1.visible = false
    g1.visible = false
    vrInput.update(session, cfg)
    expect(vrInput.readHandRay('right').active).toBe(false)
    expect(vrInput.grab.stickActive).toBe(false)
    expect(vrInput.grab.roll).toBe(0)
    expect(controls.heldContact).toBeUndefined()
    expect(controls.state.mags).toBe('BOTH')

    // Releasing trigger after tracking loss must stay neutral.
    rightPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.rightTrigger.released).toBe(false)
    expect(controls.state.mags).toBe('BOTH')

    vrInput.dispose()
  })

  it('tracks actual XR frameRate when updateTargetFrameRate rejects or runtime changes refresh rate', async () => {
    const scene = new T.Scene()
    const listeners = new Map<string, Set<() => void>>()
    const fakeSession = {
      frameRate: 72,
      supportedFrameRates: new Float32Array([72, 90, 120]),
      addEventListener(type: string, fn: () => void) {
        let set = listeners.get(type)
        if (!set) listeners.set(type, (set = new Set()))
        set.add(fn)
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn)
      },
      dispatch(type: string) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn()
      },
      async requestReferenceSpace() {
        return {} as XRReferenceSpace
      },
      async updateTargetFrameRate() {
        throw new Error('rate unsupported right now')
      },
      async end() {
        this.dispatch('end')
      },
    }
    const fakeRenderer = {
      getPixelRatio: () => 1,
      setPixelRatio() {},
      getSize: (v: T.Vector2) => v.set(1280, 720),
      setSize() {},
      xr: {
        enabled: false,
        isPresenting: false,
        setReferenceSpaceType() {},
        setFramebufferScaleFactor() {},
        setFoveation() {},
        getController: () => new T.Group(),
        getControllerGrip: () => new T.Group(),
        getReferenceSpace: () => ({} as XRReferenceSpace),
        async setSession() {
          fakeRenderer.xr.isPresenting = true
        },
        updateCamera() {},
        getCamera: () => new T.ArrayCamera(),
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
      const pacer = createVRPacer(true, 90)
      const vr = createVRSession(fakeRenderer, scene, {
        onStart: () => pacer.reset(vr.frameRate),
        onFrameRateChange: (hz) => pacer.setTargetHz(hz),
      })

      // Rejected 120 Hz request keeps actual 72 Hz display cadence with zero false demotions.
      expect(await vr.enter()).toBe(true)
      expect(vr.frameRate).toBe(72)
      expect(pacer.targetHz).toBe(72)
      for (let i = 0; i < 240; i++) pacer.observe(1000 / 72, 2)
      expect(pacer.tierIndex).toBe(0)

      // Subsequent runtime frameratechange to 90 Hz updates both vr.frameRate and pacer.targetHz.
      fakeSession.frameRate = 90
      fakeSession.dispatch('frameratechange')
      expect(vr.frameRate).toBe(90)
      expect(pacer.targetHz).toBe(90)
      for (let i = 0; i < 240; i++) pacer.observe(1000 / 90, 2)
      expect(pacer.tierIndex).toBe(0)

      await vr.exit()
      vr.dispose()
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav })
    }
  })

  it('keeps consumed triggers out of throttle across tracking loss, blur, return, and menu Resume, and keeps RB pad grips from faking release on grip loss or stick entry', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    c0.position.set(-0.25, 0.6, -0.1)
    c1.position.set(0.25, 0.6, -0.1)
    g0.position.set(-0.25, 0.6, -0.1)
    g1.position.set(0.5, 0.6, -0.1) // away from stick
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const aircraftRoot = new T.Group()
    const stick = new T.Group()
    stick.name = 'Stick'
    stick.position.set(0, -0.315, -0.335)
    aircraftRoot.add(stick)

    const controls = new CockpitControls()
    const magsPart = new T.Group()
    magsPart.position.set(0.25, 0.6, -0.5)
    magsPart.updateMatrixWorld(true)
    controls.bind('mags', magsPart, [0, 0, 0], 0.03)

    const xbox = new Xbox()
    const bindings = new Bindings()
    const vrInput = createVRInput([c0, c1], [g0, g1], rig, {
      onHandLost: (hand) => {
        controls.release('vr', true)
        if (!xbox.isOwnedBy(vrInput.padSource)) return
        if (vrInput.handForButton(xbox.physicalButton(button.a)) === hand) controls.release('a', true)
        if (vrInput.handForButton(xbox.physicalButton(button.leftStick)) === hand) controls.release('stick', true)
      },
    })

    const leftPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const leftSrc = { handedness: 'left', gamepad: leftPad } as unknown as XRInputSource
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const sessionState = {
      inputSources: [leftSrc, rightSrc],
      visibilityState: 'visible' as XRVisibilityState,
    }
    const session = sessionState as unknown as XRSession
    c0.dispatchEvent({ type: 'connected', data: leftSrc } as never)
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const baseCfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      aircraftRoot,
      currentThrottle: 0.5,
      dt: 1 / 90,
    }

    // 1. Trigger consumed by cockpit hold must stay at 0 throttle across tracking loss,
    //    visible-blurred, and return into free space until physically released.
    rightPad.buttons[0] = mkBtn(true, 1)
    let pad = vrInput.update(session, { ...baseCfg, suppressRightTrigger: true })!
    xbox.read([pad])
    expect(xbox.throttle).toBe(0)
    expect(vrInput.rightTrigger.pressed).toBe(true)

    // Tracking lost -> still 0 throttle while squeezed.
    c1.visible = false
    g1.visible = false
    pad = vrInput.update(session, { ...baseCfg, suppressRightTrigger: false })!
    xbox.read([pad])
    expect(xbox.throttle).toBe(0)

    // Visibility blurred -> still 0 throttle while squeezed.
    c1.visible = true
    g1.visible = true
    sessionState.visibilityState = 'visible-blurred'
    pad = vrInput.update(session, { ...baseCfg, suppressRightTrigger: false })!
    xbox.read([pad])
    expect(xbox.throttle).toBe(0)

    // Tracking and visibility return in empty space while still squeezed -> still 0 throttle.
    sessionState.visibilityState = 'visible'
    pad = vrInput.update(session, { ...baseCfg, suppressRightTrigger: false })!
    xbox.read([pad])
    expect(xbox.throttle).toBe(0)

    // Release and pull fresh in free space -> deliberate throttle works (+1).
    rightPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, baseCfg)
    rightPad.buttons[0] = mkBtn(true, 1)
    pad = vrInput.update(session, baseCfg)!
    xbox.read([pad])
    expect(xbox.throttle).toBeCloseTo(1, 4)
    rightPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, baseCfg)

    // 2. Trigger pulled on menu Resume must stay at 0 throttle after modal closes until released.
    leftPad.buttons[0] = mkBtn(true, 1)
    pad = vrInput.update(session, { ...baseCfg, modal: true, uiHover: true, suppressLeftTrigger: true })!
    xbox.read([pad])
    expect(vrInput.leftTrigger.pressed).toBe(true)
    expect(xbox.throttle).toBe(0)
    // Next frames after Resume closes modal while left trigger is still squeezed -> 0 throttle.
    for (let i = 0; i < 4; i++) {
      pad = vrInput.update(session, { ...baseCfg, modal: false, uiHover: false, suppressLeftTrigger: false })!
      xbox.read([pad])
      expect(xbox.throttle).toBe(0)
    }
    // Release and squeeze fresh in free space -> deliberate throttle down (-1).
    leftPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, baseCfg)
    leftPad.buttons[0] = mkBtn(true, 1)
    pad = vrInput.update(session, baseCfg)!
    xbox.read([pad])
    expect(xbox.throttle).toBeCloseTo(-1, 4)
    leftPad.buttons[0] = mkBtn(false, 0)
    vrInput.update(session, baseCfg)

    // 3. Remap A to RB (right grip): holding RB away from stick, then losing only grip pose
    //    or moving the squeezed hand onto the stick must NOT fake-release RB (ignition stays BOTH).
    bindings.choose('pad', 'flight', 'a', 'rb')
    xbox.layout = bindings.layout('flight')
    const rRay = vrInput.readHandRay('right')
    controls.lookRay(rRay.origin, rRay.direction)
    expect(controls.target).toBe('mags')

    rightPad.buttons[1] = mkBtn(true, 1)
    for (let i = 0; i < 3; i++) {
      pad = vrInput.update(session, baseCfg)!
      xbox.read([pad])
      controls.update(true, xbox, baseCfg.dt)
    }
    expect(controls.heldContact?.key).toBe('mags')

    // Lose only grip pose (ray stays visible) -> RB remains held, ignition stays BOTH.
    g1.visible = false
    pad = vrInput.update(session, baseCfg)!
    xbox.read([pad])
    controls.update(true, xbox, baseCfg.dt)
    expect(controls.state.mags).toBe('BOTH')
    expect(controls.heldContact?.key).toBe('mags')

    // Restore grip pose directly on top of Stick while still squeezed -> does not hijack or tap.
    g1.visible = true
    g1.position.set(0, 0.265, -0.335)
    rig.updateMatrixWorld(true)
    pad = vrInput.update(session, baseCfg)!
    xbox.read([pad])
    controls.update(true, xbox, baseCfg.dt)
    expect(vrInput.grab.stickActive).toBe(false)
    expect(controls.state.mags).toBe('BOTH')
    expect(controls.heldContact?.key).toBe('mags')

    // Physical release still taps ignition BOTH -> OFF.
    rightPad.buttons[1] = mkBtn(false, 0)
    pad = vrInput.update(session, baseCfg)!
    xbox.read([pad])
    controls.update(true, xbox, baseCfg.dt)
    expect(controls.state.mags).toBe('OFF')

    vrInput.dispose()
  })

  it('cancels pending right-stick click on tracking loss, visibility blur, release during loss, and source replacement without firing pause or recenter', () => {
    const rig = new T.Group()
    const c0 = new T.Group()
    const c1 = new T.Group()
    const g0 = new T.Group()
    const g1 = new T.Group()
    rig.add(c0, c1, g0, g1)
    rig.updateMatrixWorld(true)

    const vrInput = createVRInput([c0, c1], [g0, g1], rig)
    const rightPad = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn(), mkBtn()] }
    const rightSrc = { handedness: 'right', gamepad: rightPad } as unknown as XRInputSource
    const sessionState = {
      inputSources: [rightSrc] as XRInputSource[],
      visibilityState: 'visible' as XRVisibilityState,
    }
    const session = sessionState as unknown as XRSession
    c1.dispatchEvent({ type: 'connected', data: rightSrc } as never)

    const cfg = {
      mode: 'flight' as const,
      modal: false,
      cockpit: true,
      turnMode: 'Snap' as const,
      uiHover: false,
      aircraftRoot: new T.Group(),
      currentThrottle: 0.5,
      dt: 1 / 72,
    }

    // 1. Tracking loss while holding right stick click (7 frames @ 72 Hz): no pause, no recenter after recovery, neutral on release.
    rightPad.buttons[3] = mkBtn(true, 1)
    for (let i = 0; i < 7; i++) {
      vrInput.update(session, cfg)
      expect(vrInput.pauseRequested).toBe(false)
      expect(vrInput.recenterRequested).toBe(false)
    }
    c1.visible = false
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)
    expect(vrInput.recenterRequested).toBe(false)
    c1.visible = true
    for (let i = 0; i < 35; i++) {
      vrInput.update(session, cfg)
      expect(vrInput.pauseRequested).toBe(false)
      expect(vrInput.recenterRequested).toBe(false)
    }
    rightPad.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)
    expect(vrInput.recenterRequested).toBe(false)

    // 2. Visibility blur + release during blur: no pause on blur or release.
    rightPad.buttons[3] = mkBtn(true, 1)
    for (let i = 0; i < 7; i++) vrInput.update(session, cfg)
    sessionState.visibilityState = 'visible-blurred'
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)
    rightPad.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)
    sessionState.visibilityState = 'visible'

    // 3. Source replacement while held (new source already pressed): cancels old hold and requires neutral.
    rightPad.buttons[3] = mkBtn(true, 1)
    for (let i = 0; i < 7; i++) vrInput.update(session, cfg)
    const rightPad2 = { axes: [0, 0, 0, 0], buttons: [mkBtn(), mkBtn(), mkBtn(), mkBtn(true, 1), mkBtn(), mkBtn()] }
    const rightSrc2 = { handedness: 'right', gamepad: rightPad2 } as unknown as XRInputSource
    sessionState.inputSources = [rightSrc2]
    c1.dispatchEvent({ type: 'connected', data: rightSrc2 } as never)
    for (let i = 0; i < 35; i++) {
      vrInput.update(session, cfg)
      expect(vrInput.pauseRequested).toBe(false)
      expect(vrInput.recenterRequested).toBe(false)
    }
    rightPad2.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)

    // 4. Fresh short tap pauses; fresh long press (>= 0.42s) recenters without pausing.
    rightPad2.buttons[3] = mkBtn(true, 1)
    for (let i = 0; i < 5; i++) vrInput.update(session, cfg)
    rightPad2.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(true)

    rightPad2.buttons[3] = mkBtn(true, 1)
    let recentered = false
    for (let i = 0; i < 40; i++) {
      vrInput.update(session, cfg)
      if (vrInput.recenterRequested) recentered = true
      expect(vrInput.pauseRequested).toBe(false)
    }
    expect(recentered).toBe(true)
    rightPad2.buttons[3] = mkBtn(false, 0)
    vrInput.update(session, cfg)
    expect(vrInput.pauseRequested).toBe(false)

    vrInput.dispose()
  })
})
