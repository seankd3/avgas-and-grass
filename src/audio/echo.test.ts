// @ts-ignore Node typings are omitted from the browser project.
import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { offlineAudio, wav } from '../../tests/offline-audio'
import { localPoint, strips } from '../land'
import { hangarBay, hangarRoof } from '../places/hangar'
import { country, echoDelay, Echoes, echoLevel, maxTaps, reach, reflectivity, snowHush, Survey, type Ear, type Land } from './echo'
import { render as gunshot } from './firearms'
import { Lightning, type Strike } from '../weather/lightning'
import { thunder } from '../weather/thunder'
import type { Mixer } from './mixer'
import { decayTimes, hangarRoom, depthInside, roomResponse, Surroundings, within, type Room } from './rooms'
import { sends } from './space'

vi.setConfig({ testTimeout: 120000 }) // renders are quick alone, slow on a crowded machine
const rate = 48000
const report = (name: string, what: unknown) => {
  mkdirSync('artifacts/echo', { recursive: true })
  writeFileSync(`artifacts/echo/${name}.json`, JSON.stringify(what, null, 1))
}
const wallTop = 60
const flat: Land = { height: () => 0, reflect: () => 0.9 }
/** Sheer walls on flat ground: each stands where x·east + z·south passes `at`. */
const walled = (walls: [east: number, south: number, at: number][], bright = 0.9): Land => ({
  height: (x, z) => (walls.some(([e, s, at]) => x * e + z * s > at) ? wallTop : 0),
  reflect: () => bright,
})
const turned = (degrees: number, at: number): [number, number, number] =>
  [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), at]
const ear = (x = 0, z = 0): Ear => ({ x, y: 1.7, z })
function look(land: Land, from: Ear) {
  const s = new Survey()
  s.begin(from)
  let steps = 0
  while (!s.step(land)) if (!s.busy || ++steps > 40) throw Error('never finished')
  return s.found
}
const distance = (r: Ear, e: Ear) => Math.hypot(r.x - e.x, r.y - e.y, r.z - e.z)

const level = (x: ArrayLike<number>[], from: number, to: number) => {
  let sum = 0, n = 0
  for (const c of x) for (let i = Math.round(from * rate); i < Math.min(c.length, to * rate); i++) (sum += c[i] ** 2), n++
  return Math.sqrt(sum / Math.max(1, n))
}
/** Reverberation time from the backward energy integral, -5 to -25 dB, as rooms are measured. */
function t60(x: ArrayLike<number>[]) {
  const n = x[0].length, left = new Float64Array(n + 1)
  for (let i = n - 1; i >= 0; i--) left[i] = left[i + 1] + x[0][i] ** 2 + x[1][i] ** 2
  const when = (db: number) => left.findIndex((e) => e <= left[0] * 10 ** (db / 10)) / rate
  return 3 * (when(-25) - when(-5))
}

/** The game's surroundings on an offline context, with the buses that feed and take them. */
function stage(land: Land) {
  const audio = offlineAudio(rate), { ctx } = audio
  const engine = ctx.createGain(), environment = ctx.createGain(), ground = ctx.createBiquadFilter()
  environment.connect(audio.destination)
  const around = new Surroundings(ctx, { bus: { engine, environment }, ground } as unknown as Mixer, land)
  const heard = { ear: ear(), right: { x: 1, z: 0 }, room: undefined as Room | undefined, inside: 0, hush: 0 }
  return {
    ...audio, around, heard, engine,
    /** Frames at 60 Hz up to a time. */
    run(until: number, each?: (t: number) => void) {
      for (; ctx.currentTime < until; ctx.currentTime += 1 / 60) {
        each?.(ctx.currentTime)
        around.update(heard)
      }
    },
    play(channels: Float32Array<ArrayBuffer>[], to: AudioNode, at = 0) {
      const source = ctx.createBufferSource(), buffer = ctx.createBuffer(channels.length, channels[0].length, rate)
      channels.forEach((c, i) => buffer.copyToChannel(c, i))
      source.buffer = buffer
      source.connect(to)
      source.start(at)
    },
  }
}
const click = () => {
  const x = new Float32Array(480)
  for (let i = 0; i < 48; i++) x[i] = Math.sin((2 * Math.PI * i) / 48)
  return [x]
}
/** Seconds after `at` that the sound first rises to a share of its peak. */
const onset = (x: ArrayLike<number>[], at: number) => {
  let peak = 0
  for (let i = 0; i < x[0].length; i++) peak = Math.max(peak, Math.abs(x[0][i] + x[1][i]))
  for (let i = Math.round(at * rate); i < x[0].length; i++) if (Math.abs(x[0][i] + x[1][i]) > peak * 0.25) return i / rate - at
  return NaN
}

describe('finding the slopes that answer', () => {
  it('measures walls at any bearing to within 5 ms of 2d / 343', () => {
    for (const degrees of [0, 7, 11, 40, 133, 250])
      for (const d of [25, 90, 171, 343, 600]) {
        const [r] = look(walled([turned(degrees, d)]), ear())
        expect(r, `${degrees}° ${d} m`).toBeDefined()
        expect(Math.abs(echoDelay(distance(r, ear())) - (2 * d) / 343), `${degrees}° ${d} m`).toBeLessThan(0.005)
        const [e, s] = turned(degrees, d)
        expect((r.x * e + r.z * s) / Math.hypot(r.x, r.z)).toBeGreaterThan(0.98)
      }
  })
  it('hears both sides of a valley at their own distances', () => {
    const found = look(walled([turned(20, 120), turned(200, 310)]), ear())
    expect(found.map((r) => Math.round(distance(r, ear()) / 5) * 5)).toEqual([120, 310])
  })
  it('hears nothing back from open flat country, rolling tundra or straight below the airplane', () => {
    expect(look(flat, ear())).toEqual([])
    expect(look({ height: (x, z) => 3 * Math.sin(x / 90) * Math.cos(z / 70), reflect: () => 0.6 }, ear())).toEqual([])
    expect(look(flat, { x: 0, y: 400, z: 0 })).toEqual([])
  })
  it('does not hear a wall hidden behind a nearer, higher one', () => {
    const land: Land = { height: (x) => (x > 400 ? 40 : x > 100 && x < 130 ? 80 : 0), reflect: () => 0.9 }
    expect(look(land, ear()).map((r) => Math.round(r.x))).toEqual([100])
  })
  it('gets quieter with distance, and softer off forest and snow than off bare rock', () => {
    expect(echoLevel(1, 80)).toBeGreaterThan(echoLevel(1, 160))
    expect(echoLevel(1, 160)).toBeGreaterThan(echoLevel(1, 500))
    const rock = reflectivity(0, 0, 0)
    expect(reflectivity(0, 1, 0)).toBeLessThan(rock)
    expect(reflectivity(1, 1, 0)).toBeLessThan(rock / 2)
    expect(reflectivity(0, 0, 1)).toBeLessThan(rock / 2)
    expect(snowHush(0)).toBe(0)
    expect(snowHush(300)).toBeGreaterThan(0.8)
  })
  it('walks rays over the real land quickly enough for one a frame', () => {
    const land = country(() => 0), s = new Survey(), from = { x: strips[0].x, y: strips[0].y + 1.7, z: strips[0].z }
    let steps = 0
    const run = () => {
      s.begin(from)
      while (s.busy) (s.step(land), steps++)
    }
    run()
    steps = 0
    const started = performance.now()
    for (let k = 0; k < 10; k++) run()
    const each = (performance.now() - started) / steps
    report('land', { msPerRay: each, spruceCreek: s.found.map((r) => ({ metres: Math.round(distance(r, from)), level: echoLevel(r.strength, distance(r, from)) })) })
    expect(each).toBeLessThan(2)
  })
})

describe('the echo bus', () => {
  it('answers a click after the time the sound takes to the wall and back', () => {
    for (const d of [60, 200, 420]) {
      const s = stage(walled([turned(0, d)]))
      s.run(1)
      s.play(click(), sends(s.ctx).shot, 1)
      s.run(4)
      const out = s.render(4)
      expect(s.around.activeEchoes).toBe(1)
      expect(Math.abs(onset(out, 1) - (2 * d) / 343), `${d} m`).toBeLessThan(0.005)
      expect(level(out, 1, 1 + (2 * d) / 343 - 0.01)).toBeLessThan(1e-9)
      // The wall is on the right.
      expect(level([out[1]], 1, 4)).toBeGreaterThan(2 * level([out[0]], 1, 4))
    }
  })
  it('keeps silence silent, and leaves open country unplugged', () => {
    const s = stage(walled([turned(0, 80)]))
    s.run(2)
    expect(s.around.activeEchoes).toBe(1)
    expect(s.render(2).every((c) => c.every((v) => v === 0))).toBe(true)
    const open = stage(flat)
    open.play(click(), sends(open.ctx).shot, 0.5)
    open.run(2)
    expect(open.around.activeEchoes).toBe(0)
    expect(open.render(2).every((c) => c.every((v) => v === 0))).toBe(true)
    // Nothing leads from the sends into the delay lines at all.
    expect(open.nodes.filter((n) => n.kind === 'delay').every((n) => n.feeds.every((f) => f.from.feeds.every((g) => g.from.feeds.length === 0)))).toBe(true)
  })
  it('never builds more nodes, whatever the country and however far the walk', () => {
    const jagged: Land = { height: (x, z) => 90 * Math.max(0, Math.sin(x / 37) * Math.sin(z / 41)), reflect: () => 0.9 }
    const s = stage(jagged), before = s.nodes.length
    s.run(20, (t) => (s.heard.ear = { x: 9 * t, y: 1.7 + jagged.height(9 * t, 0), z: 0 }))
    expect(s.nodes.length).toBe(before)
    expect(s.nodes.filter((n) => n.kind === 'delay')).toHaveLength(maxTaps)
    expect(before).toBeLessThan(45)
    expect(s.around.activeEchoes).toBeLessThanOrEqual(maxTaps)
  })
  it('stays smooth while walking: a steady tone never clicks', () => {
    // Toward one wall and past the end of another, 1.6 m/s, then at a run.
    const land: Land = { height: (x, z) => (x > 90 || (z < -50 && x < 20) ? 50 : 0), reflect: () => 0.9 }
    const s = stage(land)
    const tone = new Float32Array(12 * rate)
    for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 300 * i) / rate) * Math.min(1, i / 4800)
    s.play([tone], sends(s.ctx).shot, 0)
    s.run(12, (t) => (s.heard.ear = ear(t < 6 ? 1.6 * t : 9.6 + 5 * (t - 6), 0)))
    const out = s.render(12)
    // A click shows as a step far steeper than the tone's own slope.
    for (const c of out) {
      let peak = 0, steepest = 0
      for (let i = rate; i < c.length; i++) (peak = Math.max(peak, Math.abs(c[i]))), (steepest = Math.max(steepest, Math.abs(c[i] - 2 * c[i - 1] + c[i - 2])))
      expect(peak).toBeGreaterThan(0.03)
      expect(steepest).toBeLessThan(peak * ((2 * Math.PI * 300) / rate) ** 2 * 3)
    }
  })
})

describe('rooms', () => {
  const hut: Room = { width: 3, depth: 3, height: 2.2, walls: 'plywood', roof: 'steel', floor: 'earth' }
  const cabin: Room = { width: 5, depth: 7, height: 2.9, walls: 'logs', roof: 'boards', floor: 'boards' }
  const tent: Room = { width: 3, depth: 4, height: 2, walls: 'canvas', roof: 'canvas', floor: 'earth' }
  it('ring for as long as their size and walls allow, longest in the hangar and hardly at all in a tent', () => {
    const measured = [hangarRoom, cabin, hut, tent].map((r) => t60(roomResponse(r, rate)))
    report('rooms', { hangar: measured[0], cabin: measured[1], hut: measured[2], tent: measured[3] })
    for (let k = 1; k < 4; k++) expect(measured[k]).toBeLessThan(measured[k - 1])
    expect(measured[0]).toBeGreaterThan(1.8)
    expect(measured[0]).toBeLessThan(3.5)
    expect(measured[3]).toBeLessThan(0.2)
    const [low, high] = decayTimes(hangarRoom)
    expect(measured[0]).toBeGreaterThan(0.75 * Math.min(low, high))
    expect(measured[0]).toBeLessThan(1.25 * Math.max(low, high))
  })
  it('send the first reflection back sooner in a small room', () => {
    const first = (r: Room) => roomResponse(r, rate)[0].findIndex((v) => Math.abs(v) > 0.02) / rate
    expect(first(tent)).toBeLessThan(0.02)
    expect(roomResponse(hangarRoom, rate).every((c) => c.every(Number.isFinite))).toBe(true)
  })
  it('come up gradually through the hangar door, and hold right up to the back wall', () => {
    const strip = strips[0], roof = hangarRoof(strip), at = (across: number, along: number) => ({
      ...localPoint(strip, hangarBay.x + across, hangarBay.z + along), y: strip.y + 1.7,
    })
    expect(depthInside(roof, at(12, 0))).toBe(0)
    let last = 0
    for (let x = 9.6; x > -9.4; x -= 0.05) {
      const inside = depthInside(roof, at(x, 0))
      expect(inside - last).toBeGreaterThanOrEqual(0)
      expect(inside - last).toBeLessThan(0.03)
      last = inside
    }
    expect(last).toBe(1)
    expect(within(-1)).toBe(0)
  })
  it('take over from the mountains indoors, and let go without a jump outside', () => {
    const s = stage(walled([turned(0, 80)])), noise = new Float32Array(6 * rate)
    for (let i = 0; i < noise.length; i++) noise[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / rate)
    s.play([noise], sends(s.ctx).near, 0)
    s.run(6, (t) => ((s.heard.room = t > 1 && t < 4 ? hut : undefined), (s.heard.inside = Math.min(1, Math.max(0, Math.min(t - 1, 4 - t))))))
    const out = s.render(6)
    expect(level(out, 0, 0.9)).toBe(0) // footsteps outdoors never come back off a mountain
    expect(level(out, 2, 3)).toBeGreaterThan(0.02)
    expect(level(out, 5, 6)).toBeLessThan(1e-6)
  })
})

describe('offline listening', () => {
  it('renders a shot at a cliff, on open tundra, in the hangar and in fresh snow', () => {
    const cliff = walled([turned(-60, 85), turned(40, 260)], reflectivity(0, 0, 0)), snowed = walled([turned(-60, 85), turned(40, 260)], reflectivity(0, 0, 1))
    const shot = gunshot('shotgun', 0).channels, tailClip = gunshot('shotgunTail', 0)
    // The tail is kept at half rate; a buffer source would resample it.
    const tail = tailClip.channels.map((x) => Float32Array.from({ length: x.length * 2 }, (_, i) => (i & 1 ? (x[i >> 1] + (x[(i >> 1) + 1] ?? 0)) / 2 : x[i >> 1])))
    const places: Record<string, [Land, Room | undefined, number]> = {
      cliff: [cliff, undefined, 0], tundra: [flat, undefined, 0], hangar: [flat, hangarRoom, 0], snow: [snowed, undefined, 0.95],
    }
    mkdirSync('artifacts/echo', { recursive: true })
    const after: Record<string, number> = {}, dies: Record<string, number> = {}
    let hangarDecay = 0
    for (const [name, [land, room, hush]] of Object.entries(places)) {
      const s = stage(land)
      Object.assign(s.heard, { room, inside: room ? 1 : 0, hush })
      s.run(1)
      s.play(shot, sends(s.ctx).shot, 1)
      s.play(tail, sends(s.ctx).near, 1)
      s.run(5)
      const wet = s.render(5)
      const heard = wet.map((c, k) => c.map((v, i) => v + (i >= rate ? ((shot[k][i - rate] ?? 0) + (tail[k][i - rate] ?? 0)) * 0.9 : 0)).slice(rate - 4800))
      writeFileSync(`artifacts/echo/shot-${name}.wav`, wav(heard))
      after[name] = level(wet, 1, 5)
      if (name === 'hangar') hangarDecay = t60(wet)
      const loudest = level(heard, 0.1, 0.13)
      let last = 0
      for (let t = 0.1; t < 4; t += 0.02) if (level(heard, t, t + 0.02) > loudest * 10 ** (-40 / 20)) last = t - 0.1
      dies[name] = last
    }
    report('places', { secondsTo40dBUnderShot: dies, answerLevel: after, hangarDecayS: hangarDecay })
    expect(after.tundra).toBe(0)
    expect(after.snow).toBeLessThan(after.cliff * 0.3)
    expect(dies.cliff).toBeGreaterThan(1.5) // the far wall, 260 m off, is still heard
    expect(dies.hangar).toBeGreaterThan(2 * dies.tundra)
    expect(hangarDecay).toBeGreaterThan(1.8)
    expect(dies.tundra).toBeLessThan(0.7)
    expect(dies.snow).toBeLessThan(dies.cliff)
  })
  it('sends the storm\'s own thunder back off the wall', () => {
    const s = stage(walled([turned(0, 200)])), storm = new Lightning(), play = thunder(storm), quiet = s.ctx.createGain()
    s.run(0.6)
    storm.onThunder!({ distance: 1500, power: 1 } as Strike)
    play(quiet, 'open') // its own bus goes nowhere here, so only the echo is heard
    s.run(5)
    const wet = s.render(5)
    expect(level(wet, 0.6, 1.7)).toBeLessThan(1e-9)
    expect(level(wet, 1.8, 3)).toBeGreaterThan(0.002)
  })
  it('answers an engine, a bark and thunder through the same lines', () => {
    const wall = walled([turned(0, 70)])
    for (const kind of ['engine', 'bark', 'thunder']) {
      const s = stage(wall), x = new Float32Array(2 * rate)
      for (let i = 0, seed = 5; i < x.length; i++) {
        const t = i / rate, noise = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
        x[i] = kind === 'engine' ? 0.4 * Math.sin(2 * Math.PI * 80 * t) ** 9 : kind === 'bark' ? 0.6 * Math.sin(2 * Math.PI * 400 * t) * Math.exp(-t / 0.08) : 0.5 * noise * Math.exp(-t / 0.7)
      }
      s.run(0.6)
      s.play([x], kind === 'engine' ? s.engine : sends(s.ctx)[kind === 'bark' ? 'call' : 'shot'], 0.6)
      s.run(4)
      const wet = s.render(4)
      expect(level(wet, 0.6, 0.99), kind).toBeLessThan(1e-9)
      expect(level(wet, 1, 1.4), kind).toBeGreaterThan(0.002)
      mkdirSync('artifacts/echo', { recursive: true })
      writeFileSync(`artifacts/echo/cliff-${kind}.wav`, wav(wet.map((c) => c.map((v, i) => v + (x[i - Math.round(0.6 * rate)] ?? 0) * 0.7))))
    }
  })
})
