import { describe, expect, it } from 'vitest'
import { currentVersion, load, migrate, save, saveKey } from '../save'
import { Career, freshState } from '../model'
import { flat, places } from './fixtures'

class Memory {
  data = new Map<string, string>()
  get length() {
    return this.data.size
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

describe('saves', () => {
  it('round-trips a career mid-job', () => {
    const store = new Memory()
    const c = new Career(places, freshState(3), { altitude: flat })
    c.advance(120)
    c.accept(c.state.board[0].id)
    c.load(c.state.board.length ? c.state.active[0].job.cargo[0].id : '')
    expect(save(store, c.state)).toBe(true)
    const back = load(store, 99)
    expect(back.note).toBe('loaded')
    expect(back.state).toEqual(JSON.parse(JSON.stringify(c.state)))
    expect(back.state.version).toBe(currentVersion)
  })
  it('keeps what the pilot has killed, and loads careers from before that was remembered', () => {
    const store = new Memory(), state = freshState(3)
    save(store, state)
    expect(load(store, 99).state.kills).toBeUndefined()
    const kill = { i: 4, j: -7, k: 0, species: 'moose' as const, x: 512, z: -800, yaw: 1, scale: 1, nerve: 0.4, day: 2 }
    state.kills = [kill, { ...kill, x: NaN }]
    save(store, state)
    expect(load(store, 99).state.kills).toEqual([kill])
  })
  it('imports the pre-career best times into the logbook', () => {
    const store = new Memory()
    store.setItem('gg-time-0-false', '83.4')
    store.setItem('gg-time-1-true', '61')
    const { state, note } = load(store, 5)
    expect(note).toBe('imported best times')
    expect(state.log).toHaveLength(2)
    expect(state.log[0]).toMatchObject({ from: 'Spruce Creek', to: 'Otter Bar' })
    expect(state.log[0].remarks).toMatch(/1:23/)
    expect(state.log[1].remarks).toMatch(/practice/)
  })
  it('fills fields a save is missing from a fresh career', () => {
    const old = JSON.parse(JSON.stringify(freshState(4)))
    delete old.memory
    delete old.plane.prop
    const s = migrate(old, 4)
    expect(s.memory).toEqual([])
    expect(s.plane.prop).toBeGreaterThan(0)
  })
  it('survives having no storage at all', () => {
    expect(load(undefined, 2).state.seed).toBe(2)
    expect(save(undefined, freshState(2))).toBe(false)
  })
})

it('retires old missions and passengers without changing voluntary freight, cash or the airplane', () => {
  const store = new Memory()
  const c = new Career(places, freshState(7), { altitude: flat })
  c.advance(1)
  const [job, next] = c.state.board
  expect(c.accept(job.id)).toBe(true)
  expect(c.load(job.cargo[0].id)).toBe(true)
  c.state.plane.gear = 0.7
  c.state.upgrades = ['skis']
  c.state.discoveries = ['island']
  c.state.parked = { x: 42, z: 27 }
  const old = JSON.parse(JSON.stringify(c.state))
  old.version = 3
  old.story = { flags: { opening: true } }
  old.pending = { at: old.minutes + 1, id: 'freeze-up' }
  old.calls = { 'first-mail': 1 }
  old.frontCue = { cue: 'storm', start: old.minutes, until: old.minutes + 90 }
  old.memory.push({ text: 'Rescue', saved: true }, { kind: 'story' },
    { at: 1, kind: 'freight', text: 'Received', scenario: job.id, place: job.to, saved: false })
  old.active[0].fired = ['loaded']
  for (const [id, passenger] of [['mission', false], ['customer', true]] as const) {
    const spec = { ...job.cargo[0], id, job: id, passenger }
    const retired = { ...next, id, cargo: [spec], scenario: passenger ? undefined : 'first-mail' }
    old.board.push(retired)
    old.active.push({ job: retired })
    old.cargo[id] = { at: 'aboard', spec }
  }
  store.setItem(saveKey, JSON.stringify(old))
  const { state } = load(store, 42)
  expect(state).toEqual({ ...c.state, memory: [{ at: 1, text: 'Received', job: job.id, place: job.to }], stamp: expect.any(String) })
  expect(save(store, state)).toBe(true)
  expect(load(store, 42).state).toEqual(JSON.parse(JSON.stringify(state)))
})
