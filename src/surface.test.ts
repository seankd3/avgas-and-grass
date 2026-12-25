import { afterEach, expect, it, vi } from 'vitest'
import { fakeAudio } from '../tests/fake-audio'
import { Sound } from './audio'
import { aircraftSynth, controls, outputs, wheelSuffixes, type Control } from './audio/synth'
import { Xbox } from './gamepad'
import { Plane, neutral, step } from './flight'
import { altitude, approach, apron, bank, ice, localPoint, strips, type Strip } from './land'
import { nearest } from '../tests/spots'
import { inland, wayGap } from './worldsim'
import { displacement, sampleSurface } from './surface'

const [spruce, , , , loon, split, blue, , , last] = strips

function sample(s: Strip, across = 0, wet = 0) {
  const { x, z } = localPoint(s, across, 0)
  return sampleSurface(x, z, wet)
}

// Bare high ground, clear of ice.
const scree = () => {
  const { x, z } = nearest((x, z) => altitude(x, z) > 640 && ice(x, z) === 0 && bank(x, z) > 60, 100)
  return sampleSurface(x, z)
}

const moss = () => {
  const { x, z } = nearest((x, z) => altitude(x, z) > 5 && altitude(x, z) < 300 && !inland(x, z) && bank(x, z) > 60 &&
    apron(x, z) > 60 && wayGap(x, z) > 20 && !approach(x, z))
  return sampleSurface(x, z)
}

it('distinguishes graded strips, worn tracks, the apron and surrounding terrain', () => {
  for (const strip of strips) expect(sample(strip).kind).toBe(strip.surface)
  const track = sample(spruce, 1.07), edge = sample(spruce, 16.5)
  expect(track.roll).toBe(1)
  expect(track.compaction).toBeGreaterThan(sample(spruce).compaction)
  expect(track.compaction).toBeGreaterThan(edge.compaction + 0.8)
  expect(track.bump).toBeLessThan(edge.bump)
  expect(track.roll).toBeLessThan(edge.roll)
  expect(sampleSurface(-44, -5)).toMatchObject({ kind: 'gravel', compaction: 0.9 })
  const beach = nearest((x, z) => bank(x, z) > 0.5 && bank(x, z) < 6 && altitude(x, z) < 2)
  const shore = sampleSurface(beach.x, beach.z)
  expect(shore.moisture).toBeGreaterThan(0.4)
  expect(moss().kind).toBe('tundra')
  expect(scree().kind).toBe('rock')
  expect(sample(blue, 30).kind).toBe('ice')
  expect(sample(split, 1, 1).roll).toBeLessThan(sample(split, 1).roll)
  for (const s of [loon, last]) {
    const dry = sample(s), wet = sample(s, 0, 1)
    expect(wet.moisture).toBe(1)
    expect(wet.grip).toBeLessThan(dry.grip * 0.4)
    expect(wet.brake).toBeLessThan(dry.brake * 0.4)
  }
})

function landing(strip: Strip, wet = 0) {
  const p = new Plane()
  const start = localPoint(strip, 0, 140)
  p.place(start.x, start.z, strip.heading)
  p.surfaceWetness = wet
  p.y += 0.18
  p.vy = -0.8
  p.ground = false
  p.vx = strip.sin * 14
  p.vz = -strip.cos * 14
  let peak = 0, travel = 0
  for (let i = 0; i < 45 / step && p.groundSpeed > 0.1; i++) {
    p.tick({ ...neutral, pitch: 1, brake: true, engine: 0, rpm: 0 })
    peak = Math.max(peak, p.gearCompression[0])
    if (i > 1 / step && i < 3 / step) travel = Math.max(travel, p.gearCompression[0])
  }
  expect(p.crash).toBe('')
  expect(p.groundSpeed).toBeLessThanOrEqual(0.1)
  return { distance: Math.hypot(p.x - start.x, p.z - start.z), peak, travel, p }
}

it('stops sooner on sand and later on ice or wet grass at the same touchdown speed', () => {
  const [sand, gravel, ice, grass, wet] = [landing(split), landing(spruce), landing(blue), landing(loon), landing(loon, 1)]
  for (const result of [sand, gravel, ice, grass, wet]) {
    expect(result.peak).toBeGreaterThan(0.12)
    expect(result.peak).toBeLessThan(result.p.gear.travel)
    for (const wheel of result.p.wheelContacts) expect(wheel.impacts).toBeGreaterThan(0)
  }
  expect(sand.distance).toBeLessThan(gravel.distance)
  expect(ice.distance).toBeGreaterThan(gravel.distance * 2)
  expect(wet.distance).toBeGreaterThan(grass.distance * 1.25)
  expect(sand.travel).toBeGreaterThan(gravel.travel * 1.03)
  expect(gravel.travel).toBeGreaterThan(ice.travel * 1.1)
})

it('pulls toward the loose wheel on either shoulder', () => {
  for (const side of [-1, 0, 1]) {
    const p = new Plane()
    p.place(side * 15, spruce.z, 0)
    p.vz = -12
    for (let i = 0; i < 1.5 / step; i++) p.tick({ ...neutral, engine: 0, rpm: 0 })
    const [left, right] = p.wheelContacts
    if (!side) expect(Math.abs(p.heading)).toBeLessThan(0.001)
    else {
      expect(side * (right.surface!.roll - left.surface!.roll)).toBeGreaterThan(0.2)
      expect(side * p.heading).toBeGreaterThan(0.002)
    }
  }
})

afterEach(() => vi.unstubAllGlobals())

it('carries individual wet grass impacts and rolling loads into separate bounded worklet channels', async () => {
  const audio = fakeAudio()
  for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
  const sound = new Sound()
  await sound.attach(audio.ctx)
  const p = new Plane()
  p.place(loon.x, loon.z, loon.heading)
  p.surfaceWetness = 0.8
  p.y += 0.25
  p.ground = false
  p.bank = 0.04
  p.vy = -1.3
  p.vz = -10
  const state = { power: 0, speed: 10, wheels: p.wheelContacts }
  sound.update(state)
  const arrivals = [0, 0, 0]
  for (let frame = 1; frame <= 45; frame++) {
    for (let j = 0; j < 4; j++) {
      p.tick({ ...neutral, engine: 0, rpm: 0 })
      p.wheelContacts.forEach((w, i) => {
        if (w.impacts) arrivals[i] ||= frame * 4 + j
      })
    }
    sound.update(state)
    if (p.wheelContacts.every(w => w.load > 0)) break
  }
  expect(arrivals.every(Boolean)).toBe(true)
  expect(arrivals[0]).not.toBe(arrivals[1])
  const values = Object.fromEntries(controls.map(name => [name, 0])) as Record<Control, number>
  for (const call of audio.calls)
    if (call.node.startsWith('worklet')) values[call.param as Control] = call.args[0]
  for (const [i, side] of wheelSuffixes.entries()) {
    const wheel = p.wheelContacts[i]
    expect(values[`impact${side}`]).toBe(wheel.impacts)
    expect(values[`impactLevel${side}`]).toBe(wheel.touchdown)
    expect(values[`gravel${side}`]).toBe(0)
    expect(values[`textureHz${side}`]).toBe(480)
    expect(values[`moisture${side}`]).toBeCloseTo(0.8)
    expect(values[`pressure${side}`]).toBeGreaterThan(0)
    expect(values[`wheel${side}`]).toBeGreaterThan(5)
  }
  const Synth = aircraftSynth(controls)
  const synth = new Synth(48000)
  const out = outputs.map(([, count]) => Array.from({ length: count }, () => new Float32Array(128)))
  synth.render(out, 128, values)
  for (const channel of out[4]) {
    const peak = Math.max(...channel.map(Math.abs))
    expect(peak).toBeGreaterThan(0.01)
    expect(peak).toBeLessThan(1)
  }
  // After lifting the left main, a fresh render should only roll the other two tyres.
  values.wheel = 0
  values.impact = values.impactRight = values.impactTail = 0
  new Synth(48000).render(out, 128, values)
  expect(out[4][0].every(x => x === 0)).toBe(true)
  expect(out[4][1].some(x => x !== 0)).toBe(true)
})

it('keeps rough ground quiet when parked and limits controller pulses to the selected pad', () => {
  const p = new Plane()
  p.place(45, spruce.z, 0)
  const pad = new Xbox()
  const playEffect = vi.fn(async () => 'complete' as const)
  const device = { connected: true, mapping: 'standard' as const, index: 0, axes: [1], buttons: [] }
  pad.read([device])
  pad.feedback(p.wheelContacts, 0)
  pad.read([{ ...device, vibrationActuator: { playEffect } }])
  for (let i = 0; i < 120; i++) p.tick({ ...neutral, engine: 0, rpm: 0 })
  expect(p.groundSpeed).toBe(0)
  pad.feedback(p.wheelContacts, 1000)
  expect(playEffect).not.toHaveBeenCalled()
  p.vz = -12
  p.tick(neutral)
  pad.feedback(p.wheelContacts, 1100)
  pad.feedback(p.wheelContacts, 1116)
  expect(playEffect).toHaveBeenCalledTimes(1)
  p.wheelContacts[0].impacts++
  p.wheelContacts[0].touchdown = 4
  pad.feedback(p.wheelContacts, 1132)
  expect(playEffect).toHaveBeenLastCalledWith('dual-rumble', expect.objectContaining({ strongMagnitude: 0.36 }))
  pad.read([])
  pad.feedback(p.wheelContacts, 1400)
  expect(playEffect).toHaveBeenCalledTimes(2)
})

it('retains lateral slide on ice and sheds it on gravel', () => {
  function drift(s: Strip) {
    const p = new Plane()
    p.place(s.x, s.z, s.heading)
    p.vx = s.sin * 10 + s.cos * 2
    p.vz = -s.cos * 10 + s.sin * 2
    for (let i = 0; i < 0.5 / step; i++) p.tick({ ...neutral, engine: 0, rpm: 0 })
    return Math.abs(p.vx * s.cos + p.vz * s.sin)
  }
  expect(drift(blue)).toBeGreaterThan(drift(spruce) + 1)
})

it('reports submerged wet riverbed contact and water depth instead of dry tundra', () => {
  // Elevated inland stream bed (above 2.5 m coastal height) with 0.35 m of water coverage.
  const dry = sampleSurface(3420, -60, 0, 42, 0)
  const submerged = sampleSurface(3420, -60, 0, 42, 0.35)
  expect(dry.kind).toBe('tundra')
  expect(submerged.kind).toBe('sand')
  expect(submerged.moisture).toBe(1)
  expect(submerged.roll).toBeGreaterThan(1.5)
})

it('does not replay historical touchdowns into fresh consumers after landing, yet fires the next genuine landing', async () => {
  const p = new Plane()
  p.place(spruce.x, spruce.z, spruce.heading)
  p.y += 0.35
  p.ground = false
  p.vy = -1.6
  p.vz = -10
  for (let i = 0; i < 6 / step; i++) p.tick({ ...neutral, engine: 0, rpm: 0, brakeLeft: 1, brakeRight: 1 })
  expect(p.groundSpeed).toBe(0)
  expect(p.wheelContacts.some((w) => w.impacts > 0)).toBe(true)

  // Fresh gamepad and audio consumers attached to the parked post-landing plane stay silent.
  const pad = new Xbox()
  const playEffect = vi.fn(async () => 'complete' as const)
  pad.read([{ connected: true, mapping: 'standard', index: 0, axes: [1], buttons: [], vibrationActuator: { playEffect } }])
  pad.feedback(p.wheelContacts, 1000)
  expect(playEffect).not.toHaveBeenCalled()

  const audio = fakeAudio()
  for (const [name, value] of Object.entries(audio.globals)) vi.stubGlobal(name, value)
  const sound = new Sound()
  await sound.attach(audio.ctx)
  sound.update({ power: 0, speed: 0, wheels: p.wheelContacts })
  const values = Object.fromEntries(controls.map((name) => [name, 0])) as Record<Control, number>
  for (const call of audio.calls)
    if (call.node.startsWith('worklet')) values[call.param as Control] = call.args[0]
  for (const side of wheelSuffixes) expect(values[`impact${side}`]).toBe(0)
  const Synth = aircraftSynth(controls)
  const synth = new Synth(48000)
  const out = outputs.map(([, count]) => Array.from({ length: count }, () => new Float32Array(128)))
  synth.render(out, 128, values)
  for (const channel of out[4]) expect(Math.max(...channel.map(Math.abs))).toBe(0)

  // The next genuine landing fires both controller rumble and audio impact.
  p.y += 0.35
  p.ground = false
  p.vy = -1.6
  for (let i = 0; i < 40; i++) p.tick({ ...neutral, engine: 0, rpm: 0 })
  pad.feedback(p.wheelContacts, 2000)
  expect(playEffect).toHaveBeenCalledTimes(1)
  sound.update({ power: 0, speed: 0, wheels: p.wheelContacts })
  for (const call of audio.calls)
    if (call.node.startsWith('worklet')) values[call.param as Control] = call.args[0]
  expect(wheelSuffixes.some((side) => values[`impact${side}`] > 0)).toBe(true)
  synth.render(out, 128, values)
  expect(Math.max(...out[4].flatMap((ch) => [...ch].map(Math.abs)))).toBeGreaterThan(0.05)
})

it('shapes micro-terrain displacement per surface, keeps rock zero-mean, blends strip borders, and stays zero when parked or non-finite', () => {
  const gravelTrack = sample(spruce, 1.07)
  const gravelLoose = sample(spruce, 14.5)
  const grass = sample(loon, 0)
  const tundra = moss()
  const rock = scree()
  const drySand = sample(split, 0, 0)
  const wetSand = sample(split, 0, 1)
  const ice = sample(blue, 30)

  // Parked or non-finite inputs always return 0 across all six surface kinds.
  for (const s of [gravelTrack, grass, tundra, rock, drySand, ice]) {
    expect(displacement(s, 12, -34, 0)).toBe(0)
    expect(displacement(s, 12, -34, 0.05)).toBe(0)
    expect(displacement(s, NaN, 0, 10)).toBe(0)
    expect(displacement(s, 0, Infinity, 10)).toBe(0)
    expect(displacement(s, 0, 0, NaN)).toBe(0)
  }

  // Amplitude stays bounded within +/- 0.5 * s.bump across all six surfaces.
  const stats = (s: ReturnType<typeof sampleSurface>) => {
    let sum = 0, sumSq = 0, prev = displacement(s, 0, 0, 12), diffSq = 0
    for (let i = 1; i <= 400; i++) {
      const y = displacement(s, i * 0.2, i * 0.07, 12)
      expect(Math.abs(y)).toBeLessThanOrEqual(0.5 * s.bump + 1e-12)
      sum += y
      sumSq += y * y
      diffSq += (y - prev) ** 2
      prev = y
    }
    const rms = Math.sqrt(sumSq / 400), stepRms = Math.sqrt(diffSq / 400)
    return { mean: sum / 400, rms, stepRms, ratio: stepRms / rms }
  }

  const mTrack = stats(gravelTrack)
  const mLoose = stats(gravelLoose)
  const mGrass = stats(grass)
  const mTundra = stats(tundra)
  const mRock = stats(rock)
  const mDrySand = stats(drySand)
  const mWetSand = stats(wetSand)
  const mIce = stats(ice)

  // Normalized frequency sharpness (independent of bump amplitude): loose gravel chatters
  // sharper than compacted track, rock is sharpest, tundra hummocks are broadest, grass sits in between.
  expect(mLoose.ratio).toBeGreaterThan(mTrack.ratio * 1.35)
  expect(mRock.ratio).toBeGreaterThan(mTundra.ratio * 2.5)
  expect(mGrass.ratio).toBeGreaterThan(mTundra.ratio * 1.3)
  expect(mWetSand.rms).toBeLessThan(mDrySand.rms * 0.7)
  expect(mIce.rms).toBeLessThan(mTrack.rms * 0.5)

  // Rock ridge transform stays zero-mean (no persistent positive height bias).
  let rockSum = 0
  for (let i = 0; i < 4000; i++) rockSum += displacement(rock, (i % 80) * 0.37, Math.floor(i / 80) * 0.41, 12)
  expect(Math.abs(rockSum / 4000)).toBeLessThan(0.015 * rock.bump)

  // Crossing both Otter Bar's side edge and runway end on Standard tires at 4 m/s stays continuous and never unloads a main wheel.
  const otter = strips[1]
  const sideCross = new Plane()
  sideCross.wheels = 'Standard'
  sideCross.place(otter.x + 15.5, otter.z + 84.65, Math.PI / 2)
  sideCross.vx = 4
  let minSideLoad = Infinity
  for (let i = 0; i < 160; i++) {
    sideCross.tick({ ...neutral, engine: 0, rpm: 0 })
    if (sideCross.x >= otter.x + 16.5 && sideCross.x <= otter.x + 19.5) minSideLoad = Math.min(minSideLoad, sideCross.wheelContacts[0].load)
  }
  expect(sideCross.x).toBeGreaterThan(otter.x + 19.5)
  expect(minSideLoad).toBeGreaterThan(1500)

  const endCross = new Plane()
  endCross.wheels = 'Standard'
  endCross.place(otter.x + 1.936, otter.z + 202.5, Math.PI)
  endCross.vz = 4
  let minEndLoad = Infinity
  for (let i = 0; i < 140; i++) {
    endCross.tick({ ...neutral, engine: 0, rpm: 0 })
    if (endCross.z >= otter.z + 203.5 && endCross.z <= otter.z + 206.5) minEndLoad = Math.min(minEndLoad, endCross.wheelContacts[0].load)
  }
  expect(endCross.z).toBeGreaterThan(otter.z + 206.5)
  expect(minEndLoad).toBeGreaterThan(900)

  // Wet sand stays continuous across Split Tail's border (no sandDamp discontinuity).
  const pIn = localPoint(split, 14.99, 143.46)
  const pOut = localPoint(split, 15.01, 143.46)
  const splitJump = Math.abs(
    displacement(sampleSurface(pOut.x, pOut.z, 1), pOut.x, pOut.z, 12) -
    displacement(sampleSurface(pIn.x, pIn.z, 1), pIn.x, pIn.z, 12),
  )
  expect(splitJump).toBeLessThan(0.003)
})
