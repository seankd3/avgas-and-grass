import * as T from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { worldId } from '../../build/extent'
import { createCareer, type CareerApi } from '../index'
import { freshState } from '../model'
import { currentVersion, load, save, saveKey, superseded } from '../save'
import { flat, strips } from './fixtures'

/** Browser storage two tabs share, with an optional size limit in characters. */
class Shared implements Storage {
  data = new Map<string, string>()
  limit = Infinity
  get length() {
    return this.data.size
  }
  clear() {
    this.data.clear()
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    let size = v.length
    for (const [key, text] of this.data) if (key !== k) size += text.length
    if (size > this.limit) throw new DOMException('full', 'QuotaExceededError')
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

describe('a career has one owner', () => {
  it('refuses a stale copy once another has been written', () => {
    const store = new Shared()
    save(store, freshState(7))
    const a = load(store, 1).state, b = load(store, 1).state
    b.minutes += 600
    expect(save(store, b)).toBe(true)
    expect(save(store, a)).toBe(false)
    expect(superseded(store, a)).toBe(true)
    expect(load(store, 1).state.minutes).toBe(b.minutes)
    expect(save(store, b)).toBe(true) // the owner writes on
  })
  it('guards a save from before stamps the same way', () => {
    const store = new Shared()
    store.setItem(saveKey, JSON.stringify(freshState(7)))
    const a = load(store, 1).state, b = load(store, 1).state
    expect(save(store, b)).toBe(true)
    expect(save(store, a)).toBe(false)
  })
})

describe('a save that cannot be read', () => {
  const future = JSON.stringify({ ...freshState(1), version: currentVersion + 1, precious: true })
  it.each([['damaged', '{not json'], ['from a newer game', future]])('is left alone when it is %s', (_, bad) => {
    const store = new Shared()
    store.setItem(saveKey, bad)
    const first = load(store, 8)
    expect(first.unread).toBeTruthy()
    first.state.minutes += 90
    expect(save(store, first.state, first.slot)).toBe(true)
    expect(store.getItem(saveKey)).toBe(bad)
    // The separate career is found again.
    const again = load(store, 8)
    expect(again.state.minutes).toBe(first.state.minutes)
    expect(save(store, again.state, again.slot)).toBe(true)
    expect(store.getItem(saveKey)).toBe(bad)
  })
  it('survives autosave with storage full', () => {
    const store = new Shared()
    store.setItem(saveKey, future)
    store.limit = future.length + 10
    const { state, slot } = load(store, 8)
    expect(save(store, state, slot)).toBe(false)
    expect(superseded(store, state, slot)).toBe(false)
    expect([...store.data.entries()]).toEqual([[saveKey, future]])
  })
  it('comes back when the game can read it again', () => {
    const store = new Shared()
    store.setItem(saveKey, future)
    const { state, slot } = load(store, 8)
    save(store, state, slot)
    store.setItem(saveKey, JSON.stringify({ ...freshState(1), minutes: 9000 }))
    expect(load(store, 8)).toMatchObject({ slot: saveKey, state: { minutes: 9000 } })
  })
})

describe('tabs', () => {
  const tabs: CareerApi[] = []
  let store: Shared
  // Web Locks as the browser has them: taking one by force rejects the holder's request.
  let lose: (() => void) | undefined
  const locks = {
    request: (_: string, __: object, run: () => Promise<void>) =>
      new Promise<void>((done, fail) => {
        lose?.()
        lose = () => fail(new DOMException('stolen', 'AbortError'))
        void run().then(done)
      }),
  }
  beforeEach(() => {
    store = new Shared()
    const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'getImageData' || k === 'createImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => ctx), set: () => true })
    vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, getContext: () => ctx }) })
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    vi.stubGlobal('navigator', { locks })
    lose = undefined
  })
  afterEach(() => {
    for (const t of tabs.splice(0)) t.dispose()
    vi.unstubAllGlobals()
  })
  const open = (parked?: () => unknown) => {
    const tab = createCareer(new T.Scene(), { strips, altitude: flat, storage: store, parked })
    tabs.push(tab)
    return tab
  }
  const stored = () => load(store, 1).state

  it('keeps training crashes, hot reloads and rewinds out of the active save and leaves the owner in control', async () => {
    const owner = open(() => ({ x: 10 })), trainer = open()
    owner.play()
    owner.save()
    const before = store.getItem(saveKey)
    trainer.practice()
    trainer.damage.parts.engine = 1
    trainer.model().state.minutes += 240
    expect(trainer.save()).toBe(false)
    expect(trainer.snapshot().state.parked).toEqual({ x: 10 })
    expect(store.getItem(saveKey)).toBe(before)
    await Promise.resolve()
    await Promise.resolve()
    expect(owner.trouble()).toBeUndefined()
    owner.model().state.minutes += 50
    expect(owner.save()).toBe(true)
    trainer.leave()
    trainer.catchUp()
    expect(trainer.damage.parts.engine).toBe(0)
    expect(trainer.time().minutes).toBe(stored().minutes)
    expect(stored().parked).toEqual({ x: 10 })
  }, 30000)

  it('an idle tab writes nothing, even when its code is swapped', () => {
    const idle = open(), player = open()
    player.play()
    player.model().state.minutes += 300
    player.save()
    const latest = stored().minutes
    idle.save()
    idle.snapshot()
    idle.dispose()
    expect(stored().minutes).toBe(latest)
  }, 30000)

  it('starting to play picks up the latest career and tells the old tab', async () => {
    const old = open(), next = open()
    old.play()
    old.model().state.minutes += 300
    old.save()
    const reached = old.model().state.minutes
    next.play()
    expect(next.model().state.minutes).toBe(reached)
    next.model().state.minutes += 60
    next.save()
    await Promise.resolve()
    await Promise.resolve()
    old.model().state.minutes += 5
    expect(old.save()).toBe(false)
    expect(old.trouble()).toBe('superseded')
    expect(stored().minutes).toBe(reached + 60)
    // Back at the title, the old tab opens what is stored.
    old.leave()
    old.catchUp()
    expect(old.model().state.minutes).toBe(reached + 60)
    expect(old.trouble()).toBeUndefined()
  }, 30000)

  it('drops queued campaign calls even on Flight Service when swapping from the old game', () => {
    const tab = open()
    const carried = JSON.parse(JSON.stringify(tab.snapshot()))
    carried.state.version = 3
    carried.radio = [{ speaker: 'fss', text: 'Scripted rescue', from: 'sky', urgent: true, queued: 0 }]
    tab.restore(carried)
    expect(tab.snapshot()).not.toHaveProperty('radio')
    expect(tab.model().state.version).toBe(currentVersion)
  })

  it('a stale flight stays stale over a code swap', () => {
    const old = open(), next = open()
    old.play()
    old.save()
    next.play()
    next.model().state.minutes += 60
    next.save()
    const carried = old.snapshot()
    old.dispose()
    const swapped = open()
    swapped.restore(carried)
    swapped.play(true)
    expect(swapped.trouble()).toBe('superseded')
    expect(swapped.save()).toBe(false)
  }, 30000)

  it('carries the owner over a code swap, with where the airplane was', () => {
    const flying = open(() => ({ x: 5, nested: { drop: () => 1, keep: 2 } }))
    flying.play()
    const carried = flying.snapshot()
    flying.dispose()
    const swapped = open(() => ({ x: 6 }))
    swapped.restore(carried)
    expect(swapped.model().state.parked).toEqual({ x: 5, nested: { keep: 2 } })
    swapped.play(true)
    expect(swapped.trouble()).toBeUndefined()
    expect(swapped.save()).toBe(true)
    expect(stored()).toMatchObject({ parked: { x: 6 }, world: worldId })
  }, 30000)

  it('says when nothing can be saved, and keeps the last save', () => {
    const tab = open()
    tab.play()
    tab.save()
    const last = store.getItem(saveKey)
    store.limit = 10
    expect(tab.save()).toBe(false)
    expect(tab.trouble()).toBe('unsaved')
    expect(store.getItem(saveKey)).toBe(last)
    store.limit = Infinity
    expect(tab.save()).toBe(true)
    expect(tab.trouble()).toBeUndefined()
  }, 30000)
})
