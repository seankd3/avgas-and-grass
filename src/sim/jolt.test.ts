import { describe, expect, it } from 'vitest'
import { falloff, Jolts } from './jolt'

const at = (x: number) => ({ x, y: 0, z: 0 })

describe('a jolt', () => {
  it('is half as strong at half its reach and gone at the end of it', () => {
    expect(falloff(0, 8)).toBe(1)
    expect(falloff(4, 8)).toBe(0.5)
    expect(falloff(8, 8)).toBe(0)
    expect(falloff(20, 8)).toBe(0)
  })
  it('reaches the view, the hand and the ear together, when the sound gets there', () => {
    const j = new Jolts()
    let heard = 0,
      arrived = 0
    j.emit(at(343), 1, 1000, () => (heard = t))
    let t = 0
    while (t < 2) {
      t += 1 / 60
      const f = j.update(1 / 60, at(0))
      if (f.hit > 0) arrived = t
      if (t < 0.98) expect(Math.abs(f.pitch) + Math.abs(f.yaw) + Math.abs(f.roll)).toBe(0)
    }
    expect(arrived).toBeCloseTo(1, 1)
    expect(heard).toBe(arrived)
  })
  it('hits once, however fast the screen runs, and leaves the view exactly where it was', () => {
    for (const hz of [30, 144]) {
      const j = new Jolts()
      j.emit(at(4), 0.8, 8)
      let hits = 0,
        most = 0
      for (let i = 0; i < hz; i++) {
        const f = j.update(1 / hz, at(0))
        if (f.hit) hits++
        most = Math.max(most, Math.abs(f.pitch))
      }
      expect(hits).toBe(1)
      expect(most).toBeGreaterThan(0.001)
      expect(most).toBeLessThan(0.006)
      expect(j.felt).toEqual({ hit: 0, pitch: 0, yaw: 0, roll: 0 })
    }
  })
  it('is heard further than it is felt', () => {
    const j = new Jolts()
    let gain = 0
    j.emit(at(30), 1, 10, (g) => (gain = g))
    for (let i = 0; i < 20; i++) expect(j.update(1 / 60, at(0)).hit).toBe(0)
    expect(gain).toBeCloseTo(0.5, 6)
  })
})
