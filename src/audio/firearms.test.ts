import { describe, expect, it, vi } from 'vitest'
import { clipCurve, clipRange, firearms, firearmSounds, peak, rate, render, softClip, variants, type Clip, type FirearmSound } from './firearms'

const seconds = (c: Clip) => c.channels[0].length / c.rate
function rms(c: Clip, from: number, to: number) {
  let sum = 0,
    n = 0
  for (const x of c.channels)
    for (let i = Math.round(from * c.rate); i < Math.min(x.length, Math.round(to * c.rate)); i++) (sum += x[i] * x[i]), n++
  return Math.sqrt(sum / Math.max(1, n))
}
// How much of the signal is in the highs: energy of the first difference over energy.
function brightness(c: Clip, from: number, to: number) {
  let d = 0,
    e = 0
  const x = c.channels[0]
  for (let i = Math.round(from * c.rate) + 1; i < Math.round(to * c.rate); i++) (d += (x[i] - x[i - 1]) ** 2), (e += x[i] * x[i])
  return d / e
}
// Seconds until the level in 10 ms windows stays below `db` under the loudest window.
function decay(c: Clip, db: number) {
  const windows = Array.from({ length: Math.floor(seconds(c) / 0.01) }, (_, k) => rms(c, k * 0.01, k * 0.01 + 0.01))
  const limit = Math.max(...windows) * 10 ** (db / 20)
  let last = 0
  windows.forEach((w, k) => w > limit && (last = k))
  return (last + 1) * 0.01
}
// The gun bus: clips summed at 48 kHz (other rates resampled linearly), then the soft clipper.
function bus(length: number, events: [number, FirearmSound, number, number?][], clip = true) {
  const out = [new Float32Array(Math.round(length * rate)), new Float32Array(Math.round(length * rate))]
  for (const [at, name, v, gain = 1] of events) {
    const c = render(name, v),
      o = Math.round(at * rate),
      step = c.rate / rate
    for (let ch = 0; ch < 2; ch++)
      for (let i = 0; o + i < out[ch].length; i++) {
        const x = i * step,
          j = Math.floor(x),
          f = x - j
        if (j + 1 >= c.channels[ch].length) break
        out[ch][o + i] += (c.channels[ch][j] * (1 - f) + c.channels[ch][j + 1] * f) * gain
      }
  }
  if (clip) for (const x of out) for (let i = 0; i < x.length; i++) x[i] = softClip(x[i])
  return { rate, channels: out }
}

describe('gun sounds', () => {
  it('render every variant of every sound: stereo, finite, audible and below full scale', () => {
    for (const name of firearmSounds)
      for (let v = 0; v < variants(name); v++) {
        const c = render(name, v)
        expect(c.channels).toHaveLength(2)
        for (const x of c.channels) expect(x.every(Number.isFinite), `${name} ${v}`).toBe(true)
        const p = Math.max(...c.channels.map(peak))
        expect(p, `${name} ${v}`).toBeLessThan(1)
        expect(p, `${name} ${v}`).toBeGreaterThan(0.1)
      }
  })

  it('render the same variant the same way every time, and different variants differently', () => {
    for (const name of ['shotgun', 'revolverTail', 'pump'] as const) {
      expect(render(name, 1).channels[0]).toEqual(render(name, 1).channels[0])
      const a = render(name, 0).channels[0],
        b = render(name, 1).channels[0]
      const diff = Math.max(...Array.from({ length: Math.min(a.length, b.length) }, (_, i) => Math.abs(a[i] - b[i])))
      expect(diff, name).toBeGreaterThan(0.05)
    }
  })

  it('play a shot and its tail together loud, barely touching the clipper', () => {
    for (const gun of ['shotgun', 'revolver'] as const) {
      const raw = bus(3.4, [[0, gun, 0], [0, `${gun}Tail`, 0]], false)
      expect(Math.max(...raw.channels.map(peak)), gun).toBeLessThan(1.25)
      const heard = bus(3.4, [[0, gun, 0], [0, `${gun}Tail`, 0]])
      expect(Math.max(...heard.channels.map(peak)), gun).toBeGreaterThan(0.85)
      expect(Math.max(...heard.channels.map(peak)), gun).toBeLessThan(1)
    }
  })

  it('never clip, even with six quick revolver shots and their tails piling up', () => {
    const shots = [0, 0.27, 0.54, 0.81, 1.08, 1.35].flatMap((at, k): [number, FirearmSound, number][] => [
      [at, 'revolver', k % 4],
      [at, 'revolverTail', k % 2],
    ])
    expect(Math.max(...bus(4.5, shots).channels.map(peak))).toBeLessThan(1)
  })

  it('roll round the valley for seconds: several answers, dying away, ending in silence', () => {
    for (const gun of ['shotgun', 'revolver'] as const) {
      const tail = render(`${gun}Tail`, 0),
        shot = render(gun, 0)
      const loud = rms(shot, 0, 0.05)
      expect(seconds(tail), gun).toBeGreaterThanOrEqual(2.5)
      // The first walls answer clearly over the gaps before them.
      for (const [gap, answer] of [[0.25, 0.36], [0.5, 0.61], [0.8, 0.93]])
        expect(rms(tail, answer, answer + 0.08), `${gun} ${answer}`).toBeGreaterThan(rms(tail, gap, gap + 0.08) * 1.4)
      // Still audible two seconds on, well under the shot, quieter than the early echoes.
      expect(rms(tail, 1.8, 2.3), gun).toBeGreaterThan(loud * 10 ** (-50 / 20))
      expect(rms(tail, 0.3, 0.8), gun).toBeLessThan(loud * 10 ** (-10 / 20))
      expect(rms(tail, 1.8, 2.3), gun).toBeLessThan(rms(tail, 0.3, 0.8) * 0.5)
      expect(rms(tail, seconds(tail) - 0.02, seconds(tail)), gun).toBeLessThan(1e-4)
    }
  })

  it('make the shotgun and the revolver clearly different', () => {
    const shotgun = render('shotgun', 0),
      revolver = render('revolver', 0)
    // The revolver cracks brighter; the shotgun booms longer and rolls on further.
    expect(brightness(revolver, 0, 0.03)).toBeGreaterThan(brightness(shotgun, 0, 0.03) * 1.5)
    expect(decay(shotgun, -30)).toBeGreaterThan(decay(revolver, -30) * 1.3)
    expect(seconds(render('shotgunTail', 0))).toBeGreaterThan(seconds(render('revolverTail', 0)))
    expect(rms(render('shotgunTail', 0), 0.3, 2)).toBeGreaterThan(rms(render('revolverTail', 0), 0.3, 2))
  })

  it('keep each shot short and punchy before the tail', () => {
    for (const gun of ['shotgun', 'revolver'] as const) {
      const c = render(gun, 0)
      expect(decay(c, -20), gun).toBeGreaterThan(0.04)
      expect(decay(c, -20), gun).toBeLessThan(0.25)
    }
  })

  it('rack the pump with two hard impacts: the bolt at the rear, then locking forward', () => {
    const pump = render('pump', 0)
    const at = (t: number) => rms(pump, t - 0.02, t + 0.03)
    for (const hit of [0.185, 0.375]) {
      expect(at(hit), `${hit}`).toBeGreaterThan(at(0.06) * 3)
      expect(at(hit), `${hit}`).toBeGreaterThan(at(0.29) * 3)
    }
  })

  it('play the first variant before warming up, then never the same one twice running', () => {
    vi.useFakeTimers()
    const bank = firearms()
    expect(bank.pick('revolver')).toEqual(render('revolver', 0))
    bank.warm()
    vi.runAllTimers()
    vi.useRealTimers()
    let before = bank.pick('revolver')
    for (let k = 0; k < 20; k++) {
      const next = bank.pick('revolver')
      expect(next).not.toBe(before)
      before = next
    }
  })

  it('soft-clip the gun bus: straight below 0.8, never reaching full scale', () => {
    expect(softClip(0.5)).toBe(0.5)
    expect(softClip(-0.8)).toBe(-0.8)
    expect(softClip(1.2)).toBeLessThan(0.99)
    expect(softClip(100)).toBeLessThanOrEqual(0.99)
    const curve = clipCurve()
    expect(curve[0]).toBeCloseTo(-softClip(clipRange))
    expect(curve[(curve.length - 1) / 2]).toBe(0)
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1])
    expect(curve[1100]).toBeGreaterThan(curve[1099])
  })
})
