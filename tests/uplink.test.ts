import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Uplink, type Chunk, type Store } from '../src/voice/uplink'

const chunk = (at: number): Chunk => ({ at, hidden: false, audio: new ArrayBuffer(4), headers: {} })
class Memory implements Store {
  held = new Map<number, Chunk>()
  load = async () => [...this.held.values()]
  put = (c: Chunk) => void this.held.set(c.at, c)
  drop = (at: number) => void this.held.delete(at)
}

describe('the microphone uplink', () => {
  let up = true
  let got: string[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    up = true
    got = []
    vi.stubGlobal('fetch', async (url: string) => {
      if (!up) throw new TypeError('refused')
      got.push(url.split('?')[1].split('&')[0])
      return { ok: true, status: 202 }
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('delivers what was said while the server was away, once and in order', async () => {
    const store = new Memory(), said: string[] = []
    const line = new Uplink('tab', store, (p) => said.push(p))
    line.send(chunk(1))
    await vi.advanceTimersByTimeAsync(10)
    up = false
    for (let at = 2; at <= 11; at++) {
      line.send(chunk(at))
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(store.held.size).toBe(10)
    up = true
    line.end()
    await vi.advanceTimersByTimeAsync(3000)
    expect(got).toEqual([...Array.from({ length: 11 }, (_, i) => 'at=' + (i + 1)), 'end=1'])
    expect(store.held.size).toBe(0)
    expect(said).toEqual(['Could not reach the dev server', ''])
  })

  it('sends what a reload left behind before anything new', async () => {
    const store = new Memory()
    up = false
    const before = new Uplink('tab', store, () => {})
    before.send(chunk(1))
    before.send(chunk(2))
    await vi.advanceTimersByTimeAsync(10)
    vi.clearAllTimers() // the page is gone
    up = true
    const after = new Uplink('tab', store, () => {})
    after.send(chunk(3))
    await vi.advanceTimersByTimeAsync(10)
    expect(got).toEqual(['at=1', 'at=2', 'at=3'])
    expect(store.held.size).toBe(0)
  })
})
