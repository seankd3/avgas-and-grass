// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { replay, TapeRecorder, type Tape } from '../src/record/tape'
import * as Damage from '../src/sim/damage'
import { Atmosphere } from '../src/weather/atmosphere'

/** Two seconds of a gusty approach, taped as the game's loop does it. */
function record(): Tape {
  const p = new Plane(), air = new Atmosphere()
  air.set({ wx: 5, wz: 2, gust: 2.5 }, 0)
  p.reset(0, true)
  p.y += 400
  for (let i = 0; i < 40; i++) p.tick({ ...neutral, rpm: 2200 })
  const recorder = new TapeRecorder(p)
  for (let i = 0; i < 240; i++) {
    air.advance(step, p)
    p.weather.wind = air.wind
    if (i === 60) p.setLoad({ passenger: 80 })
    if (i === 100) p.yawRate += 0.3 // a branch
    const input: Controls = { ...neutral, rpm: 2200, pitch: 0.2 * Math.sin(i / 20), roll: 0.1 }
    recorder.before(p, input)
    p.tick(input)
    recorder.after(p)
  }
  return JSON.parse(JSON.stringify(recorder.tape))
}
const tape = record()
const changed = (edit: (t: Tape) => void) => {
  const t = structuredClone(tape)
  edit(t)
  return replay(t)
}

it('flies a taped flight again to the last digit', () => expect(replay(tape)).toBeUndefined())
// Tapes `p` for `steps` steps; `met` does what the game does to it after each.
function taped(p: Plane, steps: number, input: Controls, met: (i: number) => void = () => {}): Tape {
  const recorder = new TapeRecorder(p)
  for (let i = 0; i < steps; i++) {
    recorder.before(p, input)
    p.tick(input)
    recorder.after(p)
    met(i)
  }
  return JSON.parse(JSON.stringify(recorder.tape))
}
it('flies into a tree again, and pays for it again', () => {
  for (const what of ['cabin', 'left', 'right'] as const)
    // Struck in the middle of the tape, and before its first step.
    for (const at of [60, -1]) {
      const p = new Plane()
      p.reset(0, true)
      p.y += 100
      const strike = () => {
        const lost = Damage.obstacle(p, what, p.groundSpeed, p.mass)
        p.vx *= 1 - lost
        p.vy *= 1 - lost
        p.vz *= 1 - lost
      }
      for (let i = 0; i < 10; i++) p.tick(neutral)
      if (at < 0) strike()
      const tape = taped(p, 400, neutral, (i) => i === at && strike())
      if (at > 0) expect(Damage.damaged(p.damage)).toBe(true)
      expect(replay(tape), `${what} at ${at}`).toBeUndefined()
    }
})
it('holds the brakes again as they were held when the tape started', () => {
  const p = new Plane()
  for (let i = 0; i < 400; i++) p.tick({ ...neutral, power: 1 })
  const brake: Controls = { ...neutral, power: -1, brake: true }
  for (let i = 0; i < 40; i++) p.tick(brake)
  expect(replay(taped(p, 400, brake))).toBeUndefined()
})
it('names the step an input was changed at, not a later symptom', () => {
  expect(changed((t) => void (t.steps[30].input.pitch += 0.4))).toMatchObject({ step: 30, seenAt: 30, field: 'elevator' })
})
it('names a gust and a missed knock', () => {
  expect(changed((t) => void ((t.steps[50].set!['weather.wind.y'] as number) += 3))!.step).toBe(50)
  expect(changed((t) => void delete t.steps[100].set!.yawRate)).toMatchObject({ step: 100, field: 'pedal' }) // the feet feel it first
})
it('names a field outside the core at the next full state', () => {
  const d = changed((t) => void (t.steps[10].set = { ...t.steps[10].set, 'damage.hull': 1 }))!
  expect(d).toMatchObject({ step: 10, seenAt: 120, field: 'damage.hull', actual: 1 })
})

// Replays a tape from the game: __gg.tape.start(), fly, then save __gg.tape.stop() as JSON.
declare const process: { env: Record<string, string | undefined> }
const file = process.env.GG_TAPE
it.runIf(file)('replays GG_TAPE', async () => {
  expect(replay(JSON.parse(await readFile(file, 'utf8')))).toBeUndefined()
})
