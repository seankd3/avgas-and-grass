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
