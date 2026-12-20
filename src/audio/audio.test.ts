import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAudio } from '../../tests/fake-audio'
import { Sound } from '../audio'
import { DamageSound } from './damage'
import { radioCrackle, radioHiss } from './noise'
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
// Synth renders take about a second each, several times that on a loaded test machine.
const renderTimeout = 20000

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

describe('no hiss or fizz', () => {
  it('keeps the exhaust gas in its rasp band, not up in the hiss', () => {
    const [[left, right]] = render({ rpm: 2450, combustion: 1, throttle: 1, load: 0.5, airspeed: 26 }, 2)
    const exhaust = left.map((x, i) => x + right[i]).subarray(24000)
    const total = power(exhaust)
    // Above 6 kHz was white noise 13 dB below the whole exhaust; now a fabric cabin's worth less.
    expect(db(power(filtered(exhaust, ['highpass', 6000], ['highpass', 6000])) / total)).toBeLessThan(-26)
    // The 1 to 3 kHz rasp at full power stays.
    expect(db(power(filtered(exhaust, ['highpass', 1000], ['lowpass', 3000])) / total)).toBeGreaterThan(-20)
  }, renderTimeout)
  it('band-limits the stall horn so nothing folds back between its harmonics', () => {
    // 410 Hz fits exactly 410 cycles in a second, so every harmonic sits on a Goertzel bin.
    const horn = render({ stall: 1, airspeed: 19 }, 1.5)[5][0].subarray(24000, 72000)
    let harmonic = 0
    for (let k = 1; k * 410 < 24000; k++) harmonic += 2 * magnitude(horn, k * 410) ** 2
    expect(db(1 - harmonic / power(horn))).toBeLessThan(-40)
  }, renderTimeout)
})

describe('wheels on gravel', () => {
  it('rolls as rumble and crunch, not a buzz of pitched blips', () => {
    // Full power on the takeoff roll at about 25 kt, gravel under the tyres, prop wash flinging stones.
    const values = { rpm: 2300, combustion: 1, throttle: 1, load: 0.6, wheel: 12, gravel: 1, bumpy: 0.18 }
    const ground = render(values, 2)[4][0].subarray(12000)
    // The gear rattle and stone modes used to ring a hundred times a second: sharp spectral lines.
    for (const f of [430, 615, 980, 1370, 260, 340, 470, 610]) {
      const around = (magnitude(ground, f * 0.8) + magnitude(ground, f * 1.25)) / 2
      expect(magnitude(ground, f) / around).toBeLessThan(4)
    }
    // Most of the roll is low: rumble and a dull crunch.
    expect(db(power(filtered(ground, ['highpass', 4000], ['highpass', 4000])) / power(ground))).toBeLessThan(-15)
  }, renderTimeout)
})

describe('starting playback', () => {
  afterEach(() => vi.unstubAllGlobals())

  function device() {
    const audio = fakeAudio()
    for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
    const open = vi.fn()
    const suspend = vi.fn(async () => {})
    const resume = vi.fn(async () => {})
    const close = vi.fn(async () => {})
    const worklet = vi.spyOn(audio.ctx.audioWorklet, 'addModule')
    vi.stubGlobal('AudioContext', class {
      constructor(options: AudioContextOptions) {
        open(options)
        Object.assign(this, audio.ctx, { suspend, resume, close })
      }
    })
    return { sound: new Sound(), ...audio, open, suspend, resume, close, worklet }
  }

  it('keeps the title silent and opens one mixer on the starting gesture', async () => {
    const { sound, open, suspend, resume, close, worklet, nodes } = device()
    sound.preparePlayback()
    sound.preparePlayback()
    sound.update(1, 20, true)
    expect(open).toHaveBeenCalledExactlyOnceWith({ latencyHint: 'playback' })
    expect(suspend).toHaveBeenCalledOnce()
    expect(resume).not.toHaveBeenCalled()
    expect(worklet).not.toHaveBeenCalled()
    expect(nodes.map(node => node.kind)).toEqual(['destination'])
    expect(sound.context ?? sound.mixer ?? sound.bus('environment')).toBeUndefined()
    sound.muted = true
    sound.volume = 0.25
    sound.start()
    expect(resume).toHaveBeenCalledOnce()
    expect(sound.context).toBeInstanceOf(AudioContext)
    expect(sound.mixer?.muted).toBe(true)
    expect(sound.mixer?.volume).toBe(0.25)
    sound.preparePlayback()
    sound.start()
    await Promise.resolve()
    expect(worklet).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledOnce()
    expect(nodes.filter(node => node.kind === 'worklet')).toHaveLength(1)
    sound.stop()
    sound.stop()
    expect(close).toHaveBeenCalledOnce()
  })

  it('prepares the four sample buffers without playing and reuses them on the right device', async () => {
    const { sound, ctx, nodes, resume, worklet } = device()
    const create = vi.spyOn(ctx, 'createBuffer')
    sound.preparePlayback()
    await Promise.resolve()
    expect(create.mock.calls.map(([channels, length]) => [channels, length])).toEqual([
      [2, 5760], [1, 96000], [1, 144000], [1, 96000],
    ])
    expect(nodes.map(node => node.kind)).toEqual(['destination'])
    expect(sound.context ?? sound.mixer).toBeUndefined()
    expect(resume).not.toHaveBeenCalled()
    expect(worklet).not.toHaveBeenCalled()

    sound.start()
    const active = sound.context!
    expect(radioHiss(active)).toBe(create.mock.results[1].value)
    expect(radioCrackle(active)).toBe(create.mock.results[2].value)
    const damage = new DamageSound(() => ({ ctx: active, bus: sound.bus('environment')! }))
    damage.update(1, 0)
    const src = nodes.find(n => n.kind === 'buffer-source') as unknown as AudioBufferSourceNode
    expect(src.buffer).toBe(create.mock.results[3].value)
    const stop = vi.spyOn(src, 'stop')
    damage.update(0, 0)
    expect(stop).not.toHaveBeenCalled()
    Object.assign(active, { currentTime: 0.4 })
    damage.update(0, 0)
    expect(stop).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledTimes(4)
    damage.dispose()
    sound.stop()
    sound.preparePlayback()
    await Promise.resolve()
    expect(create).toHaveBeenCalledTimes(8)
    sound.stop()
  })

  it('can start immediately if buffer preparation was interrupted or lost the race', async () => {
    const { sound, ctx, close } = device()
    const create = vi.spyOn(ctx, 'createBuffer')
    create.mockImplementationOnce(() => { throw Error('preparation unavailable') })
    sound.preparePlayback()
    await Promise.resolve()
    sound.start()
    expect(sound.bus('engine')).toBeDefined()
    expect(close).not.toHaveBeenCalled()
    const count = create.mock.calls.length
    sound.stop()
    sound.preparePlayback()
    sound.start()
    await Promise.resolve()
    expect(create.mock.calls.length).toBe(count + 1) // just the cabin impulse
    expect(sound.bus('engine')).toBeDefined()
    sound.stop()
  })

  it('retries a denied open and a rejected resume on later gestures', async () => {
    const { sound, open, resume, worklet } = device()
    open.mockImplementationOnce(() => { throw Error('Interaction required') })
    sound.preparePlayback()
    expect(sound.context).toBeUndefined()
    resume.mockRejectedValueOnce(Error('No activation'))
    sound.start()
    await Promise.resolve()
    sound.start()
    expect(open).toHaveBeenCalledTimes(2)
    expect(resume).toHaveBeenCalledTimes(2)
    expect(worklet).toHaveBeenCalledOnce()
    sound.stop()
  })

  it('keeps a context already claimed by Start if its earlier suspension rejects late', async () => {
    const { sound, suspend, close } = device()
    suspend.mockRejectedValueOnce(Error('Already resumed'))
    sound.preparePlayback()
    sound.start()
    await Promise.resolve()
    expect(sound.bus('engine')).toBeDefined()
    expect(close).not.toHaveBeenCalled()
    sound.stop()
    expect(close).toHaveBeenCalledOnce()
  })

  it('closes a failed preparation without closing a replacement on hot reload', async () => {
    const { sound, suspend, close } = device()
    suspend.mockRejectedValueOnce(Error('Unavailable'))
    sound.preparePlayback()
    await Promise.resolve()
    expect(close).toHaveBeenCalledOnce()
    suspend.mockRejectedValueOnce(Error('Aborted'))
    sound.preparePlayback()
    sound.stop()
    sound.preparePlayback()
    await Promise.resolve()
    expect(close).toHaveBeenCalledTimes(2)
    sound.stop()
    expect(close).toHaveBeenCalledTimes(3)
  })

  it('leaves offline jobs independent and tolerates missing audio hardware', async () => {
    const { sound, ctx, close, open, resume } = device()
    sound.muted = true
    sound.preparePlayback()
    expect(open).not.toHaveBeenCalled()
    sound.muted = false
    sound.preparePlayback()
    await sound.attach(ctx)
    expect(close).toHaveBeenCalledOnce()
    sound.start()
    expect(resume).not.toHaveBeenCalled()
    vi.stubGlobal('AudioContext', undefined)
    sound.stop()
    sound.preparePlayback()
    sound.start()
    sound.stop()
    expect(close).toHaveBeenCalledOnce()
    expect(sound.context).toBeUndefined()
  })
})

describe('sound on a slow, stalling frame loop', () => {
  afterEach(() => vi.unstubAllGlobals())
  async function attached() {
    const audio = fakeAudio()
    for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
    const sound = new Sound()
    await sound.attach(audio.ctx)
    return { sound, audio, clock: audio.ctx as unknown as { currentTime: number } }
  }
  it('glides every control over at least half a frame at 15 fps', async () => {
    const { sound, audio, clock } = await attached()
    sound.settle({ power: 0, speed: 25 })
    for (let frame = 0; frame < 45; frame++) {
      // 15 fps with a 100 ms stall now and then.
      clock.currentTime += frame % 10 === 9 ? 0.167 : 1 / 15
      sound.update({ power: frame < 15 ? 0 : 1, speed: 25, ground: false, heading: frame * 0.01 })
    }
    // After a few frames to learn the frame rate.
    const glides = audio.calls.filter((c) => c.node.startsWith('worklet') && c.method === 'setTargetAtTime' && c.args[1] > 0.3)
    expect(glides.some((c) => c.param === 'rpm')).toBe(true)
    for (const c of glides) expect(c.args[2]).toBeGreaterThanOrEqual(0.5 / 15 - 0.005)
    // Nothing jumps: the only immediate sets are the discrete ones (touchdown counter, horn type).
    const jumps = audio.calls.filter((c) => c.node.startsWith('worklet') && c.method === 'setValueAtTime')
    for (const c of jumps) expect(['impact', 'impactLevel', 'reed']).toContain(c.param)
  })
  it('rolls the tyres at ground speed, so a parked airplane in a wind is quiet', async () => {
    const { sound, audio, clock } = await attached()
    const wheel = () => audio.calls.filter((c) => c.node.startsWith('worklet') && c.param === 'wheel').at(-1)?.args[0] ?? 0
    for (let frame = 0; frame < 10; frame++) {
      clock.currentTime += 1 / 30
      sound.update({ power: 0, speed: 9, groundSpeed: 0, ground: true, surface: 'gravel' })
    }
    expect(wheel()).toBe(0)
    clock.currentTime += 1 / 30
    sound.update({ power: 1, speed: 14, groundSpeed: 8, ground: true, surface: 'gravel' })
    expect(wheel()).toBe(8)
  })
  it('pans with cheap equal power in the seat and HRTF from outside', async () => {
    const { sound, audio, clock } = await attached()
    const panners = () => audio.nodes.filter((n) => n.kind === 'panner').map((n) => n.panningModel)
    clock.currentTime += 1 / 30
    sound.update({ power: 0.5, speed: 30, inside: true })
    expect(panners().length).toBeGreaterThan(0)
    expect(new Set(panners())).toEqual(new Set(['equalpower']))
    clock.currentTime += 1 / 30
    sound.update({ power: 0.5, speed: 0, inside: false })
    expect(new Set(panners())).toEqual(new Set(['HRTF']))
  })
})

function power(x: Float32Array) {
  let sum = 0
  for (const v of x) sum += v * v
  return sum / x.length
}

const db = (ratio: number) => 10 * Math.log10(Math.max(1e-12, ratio))

// Second-order RBJ high- and low-pass sections in series.
function filtered(x: Float32Array, ...stages: ['highpass' | 'lowpass', number][]) {
  let y = x
  for (const [type, f] of stages) {
    const w = (2 * Math.PI * f) / 48000,
      cos = Math.cos(w),
      alpha = Math.sin(w) / (2 * Math.SQRT1_2)
    const b0 = type === 'lowpass' ? (1 - cos) / 2 : (1 + cos) / 2,
      b1 = type === 'lowpass' ? 1 - cos : -(1 + cos),
      a0 = 1 + alpha,
      a1 = -2 * cos,
      a2 = 1 - alpha
    const out = new Float32Array(y.length)
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0
    for (let i = 0; i < y.length; i++) {
      const v = (b0 * y[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0
      x2 = x1
      x1 = y[i]
      y2 = y1
      y1 = v
      out[i] = v
    }
    y = out
  }
  return y
}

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
  }, renderTimeout)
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
  }, renderTimeout)
  it('is silent with everything at rest', () => {
    const out = render({}, 0.5)
    for (const bus of out) for (const ch of bus) expect(ch.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeLessThan(1e-6)
  })
})

// The weather bed, channels summed, after a second to settle.
function weather(values: Partial<Record<Control, number>>, seconds = 2.5) {
  const [left, right] = render(values, seconds)[6]
  return left.map((x, i) => x + right[i]).subarray(48000)
}
const rms = (x: Float32Array) => Math.sqrt(power(x))
const peakOf = (x: Float32Array) => {
  let peak = 0
  for (const v of x) peak = Number.isFinite(v) ? Math.max(peak, Math.abs(v)) : Infinity
  return peak
}
const meanOf = (x: Float32Array) => x.reduce((s, v) => s + v, 0) / x.length

describe('rain', () => {
  it('is exactly silent and costs nothing when dry, even in flight', () => {
    const out = render({ rpm: 2550, combustion: 0.9, throttle: 0.75, airspeed: 46, shelter: 1, agl: 300 }, 0.5)[6]
    for (const ch of out) expect(ch.every((x) => x === 0)).toBe(true)
  })
  it('grows with the rainfall, bounded and centred', () => {
    const levels = [0.1, 0.5, 1].map((rain) => weather({ rain, shelter: 1 }))
    for (const x of levels) {
      expect(peakOf(x)).toBeLessThan(2) // tanh per channel
      expect(Math.abs(meanOf(x))).toBeLessThan(0.02 * rms(x))
    }
    const [light, steady, pour] = levels.map((x) => db(power(x)))
    expect(light).toBeGreaterThan(-60)
    expect(steady).toBeGreaterThan(light + 3)
    expect(pour).toBeGreaterThan(steady + 2)
    // A downpour on the fabric stays well under cruise (-17 dBFS in the cabin).
    expect(pour).toBeLessThan(-22)
  }, renderTimeout * 2)
  it('strikes the windshield harder and faster flying into it', () => {
    const parked = weather({ rain: 1, shelter: 1 })
    const cruise = weather({ rain: 1, shelter: 1, airspeed: 46 })
    expect(db(power(cruise) / power(parked))).toBeGreaterThan(2)
    // The Plexiglas and aluminium ticks are what grows: the band above 2 kHz.
    const ticks = (x: Float32Array) => power(filtered(x, ['highpass', 2000], ['highpass', 2000]))
    expect(db(ticks(cruise) / ticks(parked))).toBeGreaterThan(4)
  }, renderTimeout)
  it('drums on the fabric in the cabin and washes over the ground in the open', () => {
    const cabin = weather({ rain: 1, shelter: 1 })
    const open = weather({ rain: 1, shelter: 0 })
    expect(db(power(open))).toBeGreaterThan(-50)
    // The taut fabric panels ring between about 120 and 460 Hz.
    const drum = (x: Float32Array) => power(filtered(x, ['highpass', 110], ['lowpass', 480])) / power(x)
    expect(db(drum(cabin) / drum(open))).toBeGreaterThan(6)
    // High above the ground, away from the airplane, there is nothing for the rain to hit.
    const aloft = render({ rain: 1, shelter: 0, agl: 400 }, 0.5)[6]
    for (const ch of aloft) expect(peakOf(ch)).toBe(0)
  }, renderTimeout * 2)
})

describe('wilderness', () => {
  it('is exactly silent when calm and far from water', () => {
    const out = render({ agl: 0, shelter: 0 }, 0.5)[6]
    for (const ch of out) expect(ch.every((x) => x === 0)).toBe(true)
  })
  it('sighs in the spruce and rushes in the river on the ground, fading with height', () => {
    const at = (agl: number) => weather({ wind: 0.5, river: 0.5, agl })
    const ground = at(0)
    expect(peakOf(ground)).toBeLessThan(2)
    expect(Math.abs(meanOf(ground))).toBeLessThan(0.02 * rms(ground))
    const levels = [0, 60, 120].map((agl) => db(power(at(agl))))
    expect(levels[0]).toBeGreaterThan(-55)
    // Alive on a gravel bar with the engine off, but well under an idling engine.
    expect(levels[0]).toBeLessThan(-35)
    expect(levels[1]).toBeLessThan(levels[0] - 2)
    expect(levels[2]).toBeLessThan(levels[1] - 6)
    expect(peakOf(at(200))).toBe(0)
  }, renderTimeout * 2)
  it('grows with the wind and the river, and snow alone is only a whisper', () => {
    expect(db(power(weather({ wind: 1 })) / power(weather({ wind: 0.3 })))).toBeGreaterThan(6)
    expect(db(power(weather({ river: 1 })) / power(weather({ river: 0.3 })))).toBeGreaterThan(6)
    const snow = db(power(weather({ snow: 1 })))
    expect(snow).toBeGreaterThan(-70)
    expect(snow).toBeLessThan(-45)
    // Snow hushes the river.
    expect(power(weather({ river: 1, snow: 1 }))).toBeLessThan(power(weather({ river: 1 })))
  }, renderTimeout * 3)
})

describe('rough running', () => {
  // How much each full engine cycle (two revolutions, all four power strokes) differs from the
  // next in the exhaust: smooth running repeats closely, a fouled plug and coughs do not.
  function cycles(rough: number) {
    const rpm = 2300
    const [[left, right], [mech]] = render({ rpm, combustion: 0.9, throttle: 0.8, load: 0.6, rough }, 4)
    const exhaust = left.map((x, i) => x + right[i]).subarray(24000)
    const span = Math.round((48000 * 120) / rpm)
    const energy: number[] = []
    for (let i = 0; i + span <= exhaust.length; i += span) energy.push(rms(exhaust.subarray(i, i + span)))
    const mean = energy.reduce((a, b) => a + b) / energy.length
    const spread = Math.sqrt(energy.reduce((a, b) => a + (b - mean) ** 2, 0) / energy.length) / mean
    return { spread, exhaust, mech: mech.subarray(24000) }
  }
  it('skips and stumbles unmistakably when rough, and repeats closely when smooth', () => {
    const smooth = cycles(0)
    const fouled = cycles(0.6)
    const failing = cycles(1)
    expect(smooth.spread).toBeLessThan(0.03)
    expect(fouled.spread).toBeGreaterThan(5 * smooth.spread)
    expect(failing.spread).toBeGreaterThan(fouled.spread)
    for (const { exhaust, mech } of [smooth, fouled, failing]) {
      expect(peakOf(exhaust)).toBeLessThan(2)
      expect(peakOf(mech)).toBeLessThan(2)
    }
    // The skipped strokes shake the block: more in the mechanical bus below 400 Hz.
    const shake = (x: Float32Array) => power(filtered(x, ['lowpass', 400], ['lowpass', 400]))
    expect(shake(fouled.mech)).toBeGreaterThan(shake(smooth.mech))
  }, renderTimeout * 3)
})

describe('malformed input', () => {
  it('keeps every bus finite and bounded through NaN, infinities, negatives and sudden jumps', () => {
    const Synth = aircraftSynth(controls)
    const synth = new Synth(48000)
    const block = 128
    const buffers = outputs.map(([, channels]) => Array.from({ length: channels }, () => new Float32Array(block)))
    const healthy = {
      rpm: 2700, combustion: 1, rough: 0.8, throttle: 1, airspeed: 45, load: 0.8, wheel: 20, gravel: 1, bumpy: 1,
      rain: 1, snow: 1, wind: 1, river: 1, shelter: 1, stall: 1, door: 1,
    } as Partial<Record<Control, number>>
    for (const bad of [NaN, Infinity, -Infinity, -50, 1e9, 0, 7]) {
      const values = Object.fromEntries(controls.map((c, i) => [c, i % 2 ? bad : (healthy[c] ?? bad)]))
      for (const set of [Object.fromEntries(controls.map((c) => [c, bad])), values, { ...healthy }]) {
        const all = Object.fromEntries(controls.map((c) => [c, set[c] ?? 0])) as Record<Control, number>
        for (let b = 0; b < 40; b++) {
          synth.render(buffers, block, all)
          for (const bus of buffers) for (const ch of bus) expect(peakOf(ch)).toBeLessThan(16)
        }
      }
    }
  }, renderTimeout)
})

describe('weather in the mix', () => {
  afterEach(() => vi.unstubAllGlobals())
  async function attached() {
    const audio = fakeAudio()
    for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
    const sound = new Sound()
    await sound.attach(audio.ctx)
    return { sound, audio, clock: audio.ctx as unknown as { currentTime: number } }
  }
  const weatherParams = ['rain', 'snow', 'wind', 'river', 'agl', 'shelter']
  it('leaves callers that never mention the weather exactly as they were, even walking outside', async () => {
    const { sound, audio, clock } = await attached()
    for (let frame = 0; frame < 20; frame++) {
      clock.currentTime += 1 / 30
      sound.update({
        power: 0.5,
        speed: 30,
        ground: false,
        inside: frame < 10,
        listener: { position: { x: frame * 0.4, y: 1.7, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } },
      })
    }
    const touched = audio.calls.filter((c) => c.node.startsWith('worklet') && weatherParams.includes(c.param))
    expect(touched).toEqual([])
  })
  it('reaches exact zero after a smooth weather fade, holds altitude through -Infinity, and keeps settle() finite', async () => {
    const { sound, audio, clock } = await attached()
    for (let frame = 0; frame <= 60; frame++) {
      clock.currentTime += 1 / 30
      const rain = Math.max(0, 1 - frame / 60) ** 3
      sound.update({ power: 0.3, speed: 20, rain, altitudeAgl: frame < 30 ? 400 : -Infinity })
    }
    const rainCalls = audio.calls.filter((c) => c.node.startsWith('worklet') && c.param === 'rain')
    expect(rainCalls.at(-1)?.args[0]).toBe(0)
    const aglCalls = audio.calls.filter((c) => c.node.startsWith('worklet') && c.param === 'agl')
    expect(aglCalls.at(-1)?.args[0]).toBe(400)
    for (const badSpeed of [NaN, Infinity, -Infinity]) {
      sound.settle({ power: 0.5, speed: badSpeed })
      clock.currentTime += 1 / 30
      sound.update({ power: 0.5, speed: 20 })
      expect(Number.isFinite(sound.engineState?.rpm)).toBe(true)
      expect(sound.engineState?.rpm).toBeGreaterThan(1000)
    }
  })
  it('clears pending rough-running coughs on recovery and engine shutdown', () => {
    const Synth = aircraftSynth(controls)
    const make = () => {
      const s = new Synth(48000)
      const bufs = outputs.map(([, ch]) => Array.from({ length: ch }, () => new Float32Array(128)))
      return { s, bufs }
    }
    const base = Object.fromEntries(controls.map((c) => [c, 0])) as Record<Control, number>
    const runBlocks = (s: InstanceType<typeof Synth>, bufs: Float32Array[][], n: number, overrides: Partial<Record<Control, number>>) => {
      const next = { ...base, ...overrides }
      for (let i = 0; i < n; i++) s.render(bufs, 128, next)
    }
    // Test both active cough-skip phase (block 280: cough > 0) and pending bang phase (block 300: bang === true).
    for (const [blocks, field] of [[280, 'cough'], [300, 'bang']] as const) {
      // Recovery path: recover at rough=0, then return to mild roughness (rough=0.01) without firing stale skips/bangs.
      const rec = make()
      runBlocks(rec.s, rec.bufs, blocks, { rpm: 2300, combustion: 0.9, throttle: 0.8, load: 0.6, rough: 0.6 })
      if (field === 'cough') expect((rec.s as any).cough).toBeGreaterThan(0)
      else expect((rec.s as any).bang).toBe(true)
      runBlocks(rec.s, rec.bufs, 10, { rpm: 2300, combustion: 0.9, throttle: 0.8, load: 0.6, rough: 0 })
      expect((rec.s as any).cough).toBe(0)
      expect((rec.s as any).bang).toBe(false)
      const popAfterRecover = (rec.s as any).pop
      runBlocks(rec.s, rec.bufs, 10, { rpm: 2300, combustion: 0.9, throttle: 0.8, load: 0.6, rough: 0.01 })
      expect((rec.s as any).cough).toBe(0)
      expect((rec.s as any).bang).toBe(false)
      expect((rec.s as any).pop).toBeLessThanOrEqual(popAfterRecover)
      // Shutdown path: stop combustion/rpm, then restart cleanly without firing stale skips/bangs.
      const stop = make()
      runBlocks(stop.s, stop.bufs, blocks, { rpm: 2300, combustion: 0.9, throttle: 0.8, load: 0.6, rough: 0.6 })
      if (field === 'cough') expect((stop.s as any).cough).toBeGreaterThan(0)
      else expect((stop.s as any).bang).toBe(true)
      runBlocks(stop.s, stop.bufs, 4, { rpm: 0, combustion: 0, throttle: 0, rough: 0.6 })
      expect((stop.s as any).cough).toBe(0)
      expect((stop.s as any).bang).toBe(false)
      const popAfterStop = (stop.s as any).pop
      runBlocks(stop.s, stop.bufs, 20, { rpm: 1200, combustion: 0.8, throttle: 0.2, load: 0.2, rough: 0 })
      expect((stop.s as any).cough).toBe(0)
      expect((stop.s as any).bang).toBe(false)
      expect((stop.s as any).pop).toBeLessThanOrEqual(popAfterStop)
    }
  }, renderTimeout)
  it('glides the weather in, holds the last good value through NaN, and never passes one on', async () => {
    const { sound, audio, clock } = await attached()
    for (let frame = 0; frame < 30; frame++) {
      clock.currentTime += 1 / 30
      const bad = frame % 3 === 2
      sound.update({
        power: bad ? NaN : 0.2,
        speed: bad ? NaN : 20,
        rain: bad ? NaN : 2,
        wind: bad ? Infinity : 0.4,
        river: bad ? -1 : 0.6,
        snow: 0.3,
        altitudeAgl: bad ? NaN : 40,
      })
    }
    const calls = audio.calls.filter((c) => c.node.startsWith('worklet'))
    for (const c of calls) for (const x of c.args) expect(Number.isFinite(x)).toBe(true)
    const last = (param: string) => calls.filter((c) => c.param === param).at(-1)!
    expect(last('rain').method).toBe('setTargetAtTime')
    expect(last('rain').args[0]).toBe(1)
    expect(last('agl').args[0]).toBe(40)
    expect(calls.filter((c) => weatherParams.includes(c.param)).every((c) => c.method === 'setTargetAtTime')).toBe(true)
  })
})
