import { describe, expect, it } from 'vitest'
import {
  Engine,
  bladePassHz,
  firingHz,
  idleRpm,
  propLoad,
  redline,
  stallWarning,
  targetRpm,
  tipMach,
  valveHz,
  type EngineInput,
} from './engine'
import { absorptionCutoff, directivity } from './space'
import { aircraftSynth, controls, outputs, processorName, workletSource, type Control } from './synth'

const kt = 0.514444

describe('frequencies', () => {
  it('fires a four-cylinder four-stroke twice per revolution', () => {
    expect(firingHz(2400)).toBe(80)
    expect(firingHz(600)).toBe(20)
    expect(firingHz(3000, 6)).toBe(150)
  })
  it('passes a two-blade prop twice per revolution', () => {
    expect(bladePassHz(2700)).toBe(90)
    expect(bladePassHz(2700, 3)).toBe(135)
  })
  it('closes valves four times per revolution on four cylinders', () => {
    expect(valveHz(1200)).toBe(80)
  })
  it('puts the prop tips near Mach 0.78 at redline', () => {
    expect(tipMach(redline)).toBeCloseTo(0.775, 2)
  })
})

describe('rpm from throttle and airspeed', () => {
  it('matches Super Cub figures', () => {
    expect(targetRpm(0, 0)).toBeCloseTo(idleRpm, -1.5)
    expect(targetRpm(1, 0)).toBeCloseTo(2300, -1.5)
    expect(targetRpm(1, 50 * kt)).toBeGreaterThan(2400)
    expect(targetRpm(1, 50 * kt)).toBeLessThan(2550)
    expect(targetRpm(1, 100 * kt)).toBeGreaterThan(2650)
    expect(targetRpm(1, 100 * kt)).toBeLessThan(2760)
    const glide = targetRpm(0, 60 * kt)
    expect(glide).toBeGreaterThan(950)
    expect(glide).toBeLessThan(1300)
  })
  it('rises with throttle and with airspeed', () => {
    let previous = 0
    for (let t = 0; t <= 1; t += 0.1) {
      const rpm = targetRpm(t, 40)
      expect(rpm).toBeGreaterThan(previous)
      previous = rpm
    }
    expect(targetRpm(0.5, 50)).toBeGreaterThan(targetRpm(0.5, 20))
  })
  it('windmills a dead engine only above about 25 kt', () => {
    expect(targetRpm(1, 10, false)).toBe(0)
    expect(targetRpm(0, 60 * kt, false)).toBeGreaterThan(500)
    expect(targetRpm(0, 60 * kt, false)).toBeLessThan(800)
  })
  it('loses rpm to carburetor ice, carb heat and a lean mixture', () => {
    const clean = targetRpm(0.7, 40)
    expect(targetRpm(0.7, 40, true, { icing: 1 })).toBeLessThan(clean - 200)
    const heat = clean - targetRpm(0.7, 40, true, { carbHeat: true })
    expect(heat).toBeGreaterThan(20)
    expect(heat).toBeLessThan(120)
    expect(targetRpm(0.7, 40, true, { mixture: 0.15 })).toBeLessThan(clean - 100)
  })
})

describe('prop load and stall warning', () => {
  it('loads the prop hardest standing still and least windmilling', () => {
    expect(propLoad(2300, 0)).toBeGreaterThan(propLoad(2480, 26))
    expect(propLoad(2480, 26)).toBeGreaterThan(propLoad(2350, 46))
    expect(propLoad(1050, 31)).toBe(0)
  })
  it('warns from about 43 kt and holds by 38 kt, not at cruise or on the takeoff roll', () => {
    expect(stallWarning(60 * kt, false)).toBe(0)
    expect(stallWarning(43.5 * kt, false)).toBeGreaterThan(0)
    expect(stallWarning(38 * kt, false)).toBe(1)
    expect(stallWarning(30 * kt, true, 0)).toBe(0)
    expect(stallWarning(38 * kt, true, 0.13)).toBeGreaterThan(0.5)
  })
})

const fly = (e: Engine, seconds: number, input: Partial<EngineInput>, dt = 1 / 60) => {
  let out = e.step(dt, { on: true, throttle: 0, airspeed: 0, ...input })
  for (let t = dt; t < seconds; t += dt) out = e.step(dt, { on: true, throttle: 0, airspeed: 0, ...input })
  return out
}

describe('engine start, run and shutdown', () => {
  it('cranks near 150 rpm on the starter, catches, flares and settles to idle', () => {
    const e = new Engine(() => 0.5)
    const cranking = fly(e, 0.8, {})
    expect(cranking.phase).toBe('cranking')
    expect(cranking.starter).toBeGreaterThan(0.9)
    expect(cranking.rpm).toBeGreaterThan(120)
    expect(cranking.rpm).toBeLessThan(170)
    let peak = 0
    for (let t = 0; t < 4; t += 1 / 60) peak = Math.max(peak, e.step(1 / 60, { on: true, throttle: 0, airspeed: 0 }).rpm)
    expect(e.phase).toBe('running')
    expect(peak).toBeGreaterThan(900)
    expect(peak).toBeLessThan(1300)
    const idle = fly(e, 12, {})
    expect(idle.rpm).toBeGreaterThan(530)
    expect(idle.rpm).toBeLessThan(720)
    expect(idle.starter).toBeLessThan(0.01)
    expect(idle.rough).toBeGreaterThan(0.2) // still cold and lumpy
  })
  it('smooths out as it warms', () => {
    const e = new Engine(() => 0.5)
    fly(e, 6, {})
    const cold = fly(e, 1, {}).rough
    const warm = fly(e, 600, { throttle: 0.6 })
    expect(warm.warm).toBeGreaterThan(0.95)
    expect(fly(e, 10, {}).rough).toBeLessThan(cold * 0.2)
  })
  it('follows throttle with prop inertia', () => {
    const e = new Engine()
    e.set('running')
    const after = fly(e, 0.3, { throttle: 1 })
    expect(after.rpm).toBeGreaterThan(1000)
    expect(after.rpm).toBeLessThan(2200)
    expect(fly(e, 5, { throttle: 1 }).rpm).toBeCloseTo(2300, -2)
  })
  it('winds down and stops on the ground, then ticks as it cools', () => {
    const e = new Engine()
    e.set('running')
    fly(e, 120, { throttle: 0.8 })
    fly(e, 3, {})
    const stopping = fly(e, 0.5, { on: false })
    expect(stopping.phase).toBe('stopping')
    expect(stopping.combustion).toBe(0)
    const stopped = fly(e, 5, { on: false })
    expect(stopped.phase).toBe('off')
    expect(stopped.rpm).toBe(0)
    expect(stopped.cooling).toBeGreaterThan(0.5)
    expect(fly(e, 400, { on: false }).cooling).toBeLessThan(0.05)
  })
  it('keeps windmilling in the air and restarts without the starter', () => {
    const e = new Engine()
    e.set('running')
    const dead = fly(e, 10, { on: false, airspeed: 30 })
    expect(dead.rpm).toBeGreaterThan(500)
    const restart = fly(e, 0.1, { airspeed: 30 })
    expect(restart.phase).toBe('running')
    expect(restart.starter).toBe(0)
  })
  it('runs rough on a lean mixture and ice, and dies at idle cutoff', () => {
    const e = new Engine()
    e.set('running')
    expect(fly(e, 2, { throttle: 0.7 }).rough).toBeLessThan(0.05)
    expect(fly(e, 2, { throttle: 0.7, mixture: 0.2 }).rough).toBeGreaterThan(0.5)
    expect(fly(e, 2, { throttle: 0.7, icing: 0.6 }).rough).toBeGreaterThan(0.4)
    expect(fly(e, 1, { throttle: 0.7, mixture: 0 }).phase).toBe('stopping')
  })
  it('stops dead on a prop strike', () => {
    const e = new Engine()
    e.set('running', 2300)
    expect(fly(e, 1.2, { throttle: 1, crash: true }).rpm).toBe(0)
  })
})

describe('space', () => {
  it('absorbs highs with distance', () => {
    expect(absorptionCutoff(1)).toBe(20000)
    expect(absorptionCutoff(100)).toBeCloseTo(4470, -1)
    expect(absorptionCutoff(400)).toBeLessThan(absorptionCutoff(100))
  })
  it('radiates prop noise most to the side and exhaust most aft', () => {
    expect(directivity('prop', Math.PI / 2)).toBeGreaterThan(directivity('prop', 0))
    expect(directivity('stackLeft', Math.PI)).toBeGreaterThan(directivity('stackLeft', 0))
  })
})

// Renders the synth directly and checks the spectrum where the physics says it should be.
function render(values: Partial<Record<Control, number>>, seconds = 2, rate = 48000) {
  const Synth = aircraftSynth(controls)
  const synth = new Synth(rate)
  const frames = Math.floor(seconds * rate)
  const buffers = outputs.map(([, channels]) => Array.from({ length: channels }, () => new Float32Array(frames)))
  const block = 128
  const all = Object.fromEntries(controls.map((c) => [c, values[c] ?? 0])) as Record<Control, number>
  for (let i = 0; i < frames; i += block) {
    const n = Math.min(block, frames - i)
    const view = buffers.map((b) => b.map((ch) => ch.subarray(i, i + n)))
    synth.render(view, n, all)
  }
  return buffers
}

// Magnitude at one frequency (Goertzel).
function magnitude(x: Float32Array, f: number, rate = 48000) {
  const w = (2 * Math.PI * f) / rate,
    c = 2 * Math.cos(w)
  let s1 = 0,
    s2 = 0
  for (let i = 0; i < x.length; i++) {
    const s = x[i] + c * s1 - s2
    s2 = s1
    s1 = s
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) / x.length
}

describe('synth', () => {
  it('builds a self-contained worklet module', () => {
    const registered: string[] = []
    const load = new Function('registerProcessor', 'AudioWorkletProcessor', 'sampleRate', workletSource())
    load((name: string) => registered.push(name), class {}, 48000)
    expect(registered).toEqual([processorName])
  })
  it('puts the exhaust fundamental at the firing frequency', () => {
    const rpm = 2400
    const [[left, right]] = render({ rpm, combustion: 0.9, throttle: 0.9 }, 2)
    const mix = left.map((x, i) => x + right[i]).subarray(24000)
    const f = firingHz(rpm)
    expect(magnitude(mix, f)).toBeGreaterThan(3 * magnitude(mix, f * 0.75))
    expect(magnitude(mix, f)).toBeGreaterThan(3 * magnitude(mix, f * 1.25))
  })
  it('stays finite and bounded in every bus at full power on rough ground', () => {
    const out = render({
      rpm: 2700, combustion: 1, rough: 0.6, starter: 0.5, cooling: 5, throttle: 1, airspeed: 45,
      load: 0.8, asym: 1, door: 1, wheel: 25, gravel: 1, bumpy: 1, brake: 1, stall: 1,
    }, 1)
    for (const bus of out)
      for (const ch of bus) {
        let peak = 0
        for (const x of ch) peak = Number.isFinite(x) ? Math.max(peak, Math.abs(x)) : Infinity
        expect(peak).toBeLessThan(4)
      }
  })
  it('is silent with everything at rest', () => {
    const out = render({}, 0.5)
    for (const bus of out) for (const ch of bus) expect(ch.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeLessThan(1e-6)
  })
})
