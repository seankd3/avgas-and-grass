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
  it('keeps an unreadable or future save aside and starts fresh', () => {
    for (const bad of ['{not json', JSON.stringify({ ...freshState(1), version: 99 }), JSON.stringify({ version: 1, minutes: 'x' })]) {
      const store = new Memory()
      store.setItem(saveKey, bad)
      const { state, note } = load(store, 8)
      expect(note).toMatch(/unreadable/)
      expect(state.seed).toBe(8)
      expect([...store.data.keys()].some((k) => k.startsWith(saveKey + '-unreadable-'))).toBe(true)
      expect(store.getItem(saveKey)).toBe(bad)
    }
  })
  it('survives having no storage at all', () => {
    expect(load(undefined, 2).state.seed).toBe(2)
    expect(save(undefined, freshState(2))).toBe(false)
  })
})
