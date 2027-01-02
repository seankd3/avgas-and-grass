import * as T from 'three'
import { expect, it } from 'vitest'
import { button, Xbox } from '../gamepad'
import { CockpitControls } from './interaction'

function fixture() {
  const controls = new CockpitControls()
  const camera = new T.PerspectiveCamera()
  const pad = new Xbox()
  const aircraft = new T.Group()
  aircraft.position.set(17, 20, -900)
  aircraft.rotation.set(0.2, -0.51, 0.15)
  aircraft.add(camera)
  for (const [i, key] of (['flaps', 'mixture', 'master'] as const).entries()) {
    const part = new T.Group()
    part.position.set(i * 0.2, 0, -1)
    aircraft.add(part)
    controls.bind(key, part, [0, 0, 0], 0.02)
  }
  function look(x: number) {
    camera.rotation.y = -Math.atan(x)
    controls.look(camera)
  }
  function frame(click: boolean, y = 0, seated = true) {
    const buttons = Array.from({ length: 17 }, (_, i) => ({
      pressed: click && i === button.leftStick,
      touched: false,
      value: 0,
    }))
    pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, y, 0, 0], buttons }])
    return controls.update(seated, pad, 1 / 60)
  }
  return { controls, look, frame }
}

it('picks a moving cockpit by gaze and locks the grabbed control until release', () => {
  const { controls, look } = fixture()
  look(-0.3)
  expect(controls.press('key')).toBe(false)
  look(0.06)
  expect(controls.press('key')).toBe(true)
  look(0.4)
  controls.release('key')
  expect(controls.state.flaps).toBe(1 / 3)
  look(0.4)
  expect(controls.target).toBe('master')
  controls.press('mouse')
  controls.release('mouse', true)
  expect(controls.state.master).toBe(true)
  controls.press('mouse')
  controls.release('mouse')
  expect(controls.state.master).toBe(false)
})

it('taps down one flap notch, holds up only once, and cancels on leaving the cockpit', () => {
  const { controls, look, frame } = fixture()
  look(0)
  for (const notch of [1, 2, 3, 3]) {
    frame(true)
    frame(false)
    expect(controls.state.flaps).toBe(notch / 3)
  }
  for (let i = 0; i < 100; i++) frame(true)
  frame(false)
  expect(controls.state.flaps).toBe(2 / 3)
  frame(true)
  frame(true, 0, false)
  frame(false)
  expect(controls.target).toBeUndefined()
  expect(controls.state.flaps).toBe(2 / 3)
})

it('uses stick Y only during a lever grip, with no extra step on release', () => {
  const { controls, look, frame } = fixture()
  look(0.2)
  expect(frame(false, 1)).toBe(false)
  for (let i = 0; i < 40; i++) expect(frame(true, 1)).toBe(true)
  expect(frame(false)).toBe(false)
  expect(controls.state.mixture).toBeCloseTo(0.5)
  for (let i = 0; i < 80; i++) frame(true, -1)
  frame(false)
  expect(controls.state.mixture).toBe(1)
})

it('eases in around the panel and overhead crank, then returns to free look', () => {
  const { controls, look } = fixture()
  look(-0.7)
  const dt = 1 / 60
  const speed = (yaw: number, pitch: number) => controls.lookAssist(yaw, pitch, 0, 0, dt).rateScale
  expect(speed(0, -0.18)).toBe(1)
  expect(speed(0, -0.82)).toBeGreaterThan(0.4)
  for (let i = 0; i < 40; i++) speed(0, -0.82)
  expect(speed(0, -0.82)).toBeCloseTo(0.4)
  expect(speed(-2.2, 0.61)).toBeCloseTo(0.4)
  for (let i = 0; i < 40; i++) speed(0, -0.18)
  expect(speed(0, -0.18)).toBeCloseTo(1)
})

it('assists only in the stick direction and lets a fast sweep escape', () => {
  const { controls, look } = fixture()
  const dt = 1 / 60
  look(0.065)
  expect(controls.lookAssist(0, -0.5, 0, 0, dt).nudgeYaw).toBe(0)
  expect(controls.lookAssist(0, -0.5, 0.01, 0, dt).nudgeYaw).toBeGreaterThan(0)
  expect(controls.lookAssist(0, -0.5, -0.01, 0, dt).nudgeYaw).toBeLessThan(0)
  expect(controls.lookAssist(0, -0.5, -0.06, 0, dt).nudgeYaw).toBe(0)
  expect(controls.lookAssist(0, -0.5, 0, 0, dt).nudgeYaw).toBe(0)
})

it('holds the key on START while gripped and springs back to BOTH', () => {
  const controls = new CockpitControls()
  const camera = new T.PerspectiveCamera()
  const pad = new Xbox()
  const key = new T.Group()
  key.position.set(0, 0, -1)
  controls.bind('mags', key, [0, 0, 0], 0.02)
  controls.look(camera)
  controls.state.mags = 'OFF'
  const frame = (click: boolean) => {
    const buttons = Array.from({ length: 17 }, (_, i) => ({
      pressed: click && i === button.leftStick,
      touched: false,
      value: 0,
    }))
    pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons }])
    controls.update(true, pad, 1 / 60)
  }
  for (const position of ['R', 'L', 'BOTH', 'OFF']) {
    frame(true)
    frame(false)
    expect(controls.state.mags).toBe(position)
  }
  for (let i = 0; i < 30; i++) frame(true)
  expect(controls.state.mags).toBe('START')
  frame(false)
  expect(controls.state.mags).toBe('BOTH')
  controls.press('key')
  for (let i = 0; i < 30; i++) controls.update(true, pad, 1 / 60)
  expect(controls.state.mags).toBe('START')
  controls.update(false, pad, 1 / 60)
  expect(controls.state.mags).toBe('BOTH')
})

it('steps the flap lever a notch either way without aiming at it, and sends the hand to it', () => {
  const { controls } = fixture()
  const reached: string[] = []
  controls.onReach = (target) => reached.push(target.key)
  controls.stepFlaps(1)
  expect(controls.state.flaps).toBeCloseTo(1 / 3)
  controls.stepFlaps(1)
  controls.stepFlaps(1)
  controls.stepFlaps(1)
  expect(controls.state.flaps).toBe(1)
  controls.stepFlaps(-1)
  expect(controls.state.flaps).toBeCloseTo(2 / 3)
  for (let i = 0; i < 4; i++) controls.stepFlaps(-1)
  expect(controls.state.flaps).toBe(0)
  expect(reached.every((key) => key === 'flaps')).toBe(true)
  expect(reached).toHaveLength(9)
})

it('scopes gamepad disconnect cancellation to pad holds without cancelling VR, mouse, or keyboard holds', () => {
  const controls = new CockpitControls()
  const camera = new T.PerspectiveCamera()
  const pad = new Xbox()
  const key = new T.Group()
  key.position.set(0, 0, -1)
  controls.bind('mags', key, [0, 0, 0], 0.02)
  controls.look(camera)
  controls.state.mags = 'BOTH'

  // Pair a physical Xbox at index 3, then hold ignition starter via VR trigger.
  const activeXbox = {
    index: 3,
    connected: true,
    mapping: 'standard' as const,
    axes: [0.7, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  }
  pad.read([null, null, null, activeXbox])
  expect(controls.press('vr')).toBe(true)
  for (let i = 0; i < 30; i++) controls.update(true, pad, 1 / 60)
  expect(controls.state.mags).toBe('START')

  // Disconnecting the unrelated Xbox must not spring START back or drop the VR hold.
  pad.read([])
  expect(pad.disconnected).toBe(true)
  controls.update(true, pad, 1 / 60)
  expect(controls.heldContact?.key).toBe('mags')
  expect(controls.state.mags).toBe('START')

  // A short VR tap also survives an unrelated Xbox disconnect and toggles on release.
  controls.release('vr', true)
  controls.state.mags = 'BOTH'
  pad.read([null, null, null, activeXbox])
  expect(controls.press('vr')).toBe(true)
  controls.update(true, pad, 1 / 60)
  pad.read([])
  controls.update(true, pad, 1 / 60)
  expect(controls.heldContact?.key).toBe('mags')
  controls.release('vr', false)
  expect(controls.state.mags).toBe('OFF')
})
