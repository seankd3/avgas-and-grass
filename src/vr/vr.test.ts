import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { button } from '../gamepad'
import { CockpitControls } from '../cockpit/interaction'
import {
  chooseTargetFrameRate,
  createVRSession,
  extractYaw,
  isStandaloneVR,
  synthesizeStandardPad,
  vrProfile,
} from './index'

function mkBtn(pressed = false, value = pressed ? 1 : 0) {
  return { pressed, touched: pressed || value > 0, value }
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
