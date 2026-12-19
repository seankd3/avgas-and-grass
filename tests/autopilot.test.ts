import { describe, expect, it } from 'vitest'
import { Plane, ft, kt, rad, step, type Controls } from '../src/flight'
import { clamp } from '../src/math'
import { createKeys, createPilot, type Hud, type Inputs } from './autopilot.mjs'

// The browser tests fly the real game with this pilot through the keyboard or a gamepad. Fly it
// here the same way: from the rounded HUD numbers, one decision per rendered frame.
function hud(p: Plane): Hud {
  return {
    airspeed: Math.round(p.speed * kt),
    height: Math.round(Math.max(0, p.agl) * ft),
    climb: Math.round(p.vy * ft),
    power: Math.round(p.throttle * 100),
    heading: Math.round((360 + ((p.heading / rad) % 360)) % 360),
    bearing: Math.round((Math.atan2(p.target.x - p.x, p.z - p.target.z) - p.heading) / rad),
    distance: Math.round(p.distance),
  }
}
// Analog sticks and triggers through the gamepad's dead zone and curve; bumpers are on-off.
function gamepad() {
  const curve = (v: number) => {
    const travel = (Math.abs(v) - 0.14) / 0.86
    return travel > 0 ? Math.sign(v) * travel * (0.6 + 0.4 * travel) : 0
  }
  const raw = (d: number) => (d ? Math.sign(d) * (0.14 + 0.86 * ((-0.6 + Math.sqrt(0.36 + 1.6 * Math.abs(d))) / 0.8)) : 0)
  const bumpers = createKeys()
  return (c: Inputs, ticks: number): Controls => {
    const { rudder } = bumpers(c, ticks)
    return { power: curve(raw(c.power)), pitch: curve(raw(c.pitch)), roll: curve(raw(c.roll)), rudder, brake: c.brake }
  }
}
// The game redraws the HUD at most every 75 ms, after the frame's ticks; the pilot decides when it
// changes and the keys follow every frame.
function fly(p: Plane, frame: number, device: (c: Inputs, ticks: number) => Controls, seconds: number) {
  const pilot = createPilot(p.target.length / 2)
  ;(globalThis as any).last = pilot
  let lag = 0,
    now = 0,
    drawn = -1,
    redraw = 0,
    decided = 0,
    shown = hud(p),
    wish: Inputs = pilot.step(shown, frame)
  for (let t = 0; t < seconds && !p.crash && !p.completed; t += frame) {
    now += frame
    if (drawn !== decided) {
      wish = pilot.step(shown, drawn - decided || frame)
      decided = drawn
    }
    // The game runs whole ticks for each frame and carries the remainder, as here.
    const ticks = Math.floor((lag + frame) / step + 1e-9)
    lag += frame - ticks * step
    const c = device(wish, ticks)
    // As the game does: braking with rudder held brakes only that side's wheel.
    const side = Math.sign(c.rudder)
    const input = { ...c, power: clamp(c.power, -1, 1), brakeLeft: c.brake && side <= 0 ? 1 : 0, brakeRight: c.brake && side >= 0 ? 1 : 0 }
    for (let i = 0; i < ticks; i++) p.tick(input)
    if (now > redraw) {
      shown = hud(p)
      drawn = now
      redraw = now + 0.075
    }
  }
}
describe('the browser test pilot', () => {
  if ((globalThis as any).process?.env.SWEEP)
    it('sweep', () => {
      for (const frame of [1 / 144, 1 / 60, 1 / 30, 0.1]) for (const wheels of ['Tundra', 'Standard'] as const) for (const [name, device] of [['keys', createKeys], ['pad', gamepad]] as const) for (const practice of [false, true]) {
        const p = new Plane(); p.wheels = wheels; p.reset(0, practice)
        fly(p, frame, device(), 150)
        console.log('SW', (1/frame).toFixed(0), wheels, name, practice ? 'practice' : 'route', p.crash || (p.completed ? 'ok' : 'NOT DONE'), 'touch', p.touchdown.toFixed(2), 'phase', (globalThis as any).last.phase, 'kt', (p.speed*kt).toFixed(1), 'dist', p.distance.toFixed(0), 'x', (p.x-p.target.x).toFixed(1), 'pitch', (p.pitch/rad).toFixed(1), 'thr', p.throttle.toFixed(2), 't', p.time.toFixed(0))
      }
    })
  for (const [name, device] of [['keyboard', createKeys], ['gamepad', gamepad]] as const) {
    it('flies Spruce Creek to Otter Bar by ' + name + ' at 10 frames a second', () => {
      const p = new Plane()
      fly(p, 0.1, device(), 150)
      expect(p.crash).toBe('')
      expect(p.completed).toBe(true)
    })
    it('lands the practice approach by ' + name + ' at 60 frames a second', () => {
      const p = new Plane()
      p.reset(0, true)
      fly(p, 1 / 60, device(), 80)
      expect(p.crash).toBe('')
      expect(p.completed).toBe(true)
    })
  }
})
