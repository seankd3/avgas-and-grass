import { afterEach, describe, expect, it } from 'vitest'
import { Xbox, button } from '../gamepad'
import { Bindings, bindings, prompt, rows } from './bindings'
import type { Store } from './store'

function store(text?: string) {
  const kept = new Map(text === undefined ? [] : [['gg-buttons', text]])
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    kept,
  }
}
function controller() {
  const pad = new Xbox()
  const hold = (values: Record<number, number> = {}) =>
    pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (values[i] ?? 0) > 0.5, value: values[i] ?? 0, touched: false })) }])
  return { pad, hold }
}
const all = (b: Bindings, device: 'pad' | 'keys', place: 'flight' | 'foot') => rows[device][place].map(([s]) => b.at(device, place, s))
const everywhere = [['pad', 'flight'], ['pad', 'foot'], ['keys', 'flight'], ['keys', 'foot']] as const

describe('choosing buttons', () => {
  it('swaps a taken button and says so, so nothing is left without one', () => {
    const b = new Bindings()
    expect(b.choose('pad', 'flight', 'a', 'x')).toBe(
      'Brakes, use what the dot is on is now X.\nClimb out had it, so that moved to A.')
    expect([b.at('pad', 'flight', 'a'), b.at('pad', 'flight', 'x')]).toEqual(['x', 'a'])
    // Walking keeps its own layout.
    expect(b.at('pad', 'foot', 'a')).toBe('a')
    // A key nobody uses is simply taken, and the old one does nothing.
    expect(b.choose('keys', 'flight', 'KeyW', 'KeyT')).toBe('Throttle up is now T.')
    expect([b.key('flight', 'KeyT'), b.key('flight', 'KeyW'), b.key('foot', 'KeyW')]).toEqual(['KeyW', '', 'KeyW'])
  })
  it('keeps one button per action through any run of choices', () => {
    const b = new Bindings()
    let seed = 7
    const pick = (n: number) => (seed = (seed * 16807) % 2147483647) % n
    for (const [device, place] of everywhere) {
      const slots = rows[device][place].map(([s]) => s)
      for (let i = 0; i < 300; i++) b.choose(device, place, slots[pick(slots.length)], slots[pick(slots.length)])
      expect(new Set(all(b, device, place))).toEqual(new Set(slots))
      if (device === 'keys') for (const s of slots) expect(b.key(place, b.at(device, place, s))).toBe(s)
      else expect(new Set(b.layout(place)).size).toBe(16)
    }
  })
  it('never gives away Menu or Escape', () => {
    const b = new Bindings()
    expect(b.choose('pad', 'flight', 'a', 'menu')).toBeUndefined()
    expect(b.choose('keys', 'foot', 'KeyE', 'Escape')).toBeUndefined()
    expect(b.choose('keys', 'foot', 'KeyE', 'F5')).toBeUndefined()
    for (const p of ['flight', 'foot'] as const) expect(b.layout(p)[button.menu]).toBe(button.menu)
    for (const [d, p] of everywhere) expect(rows[d][p].some(([s]) => s === 'menu' || s === 'Escape')).toBe(false)
  })
  it('is saved, comes back, and one call restores every default', () => {
    const s = store()
    const b = new Bindings(s as Store)
    b.choose('pad', 'foot', 'b', 'lb')
    b.choose('keys', 'flight', 'KeyQ', 'KeyA')
    const again = new Bindings(s as Store)
    for (const [d, p] of everywhere) expect(all(again, d, p)).toEqual(all(b, d, p))
    again.restore()
    expect(s.kept.size).toBe(0)
    for (const [d, p] of everywhere) expect(all(new Bindings(s as Store), d, p)).toEqual(rows[d][p].map(([x]) => x))
  })
  it.each(['nonsense', 'null', '[]', '{"pad":{"flight":{"a":"x"}}}', '{"pad":{"flight":{"a":"menu","menu":"a","zz":"b"}}}', '{"keys":{"foot":{"KeyE":7}}}'])(
    'falls back to the defaults for a damaged save: %s', (text) => {
      const b = new Bindings(store(text) as Store)
      for (const [d, p] of everywhere) expect(all(b, d, p)).toEqual(rows[d][p].map(([x]) => x))
    })
})

describe('the controller with a layout', () => {
  const swapped = () => {
    const b = new Bindings()
    b.choose('pad', 'flight', 'a', 'x')
    b.choose('pad', 'flight', 'rt', 'rb')
    return b
  }
  it('works each action from its new button, triggers included', () => {
    const { pad, hold } = controller()
    pad.layout = swapped().layout('flight')
    hold({ [button.x]: 1 })
    expect([pad.pressed(button.a), pad.brake, pad.pressed(button.x)]).toEqual([true, true, false])
    hold({ [button.rb]: 1 })
    expect([pad.throttle, pad.down(button.rb)]).toEqual([1, false])
    hold({ [button.rt]: 0.6 })
    expect([pad.throttle, pad.down(button.rb)]).toEqual([0, true])
    hold({ [button.menu]: 1 })
    expect(pad.pressed(button.menu)).toBe(true)
  })
  it('ignores a button held from a menu into the game until it is let go', () => {
    const { pad, hold } = controller()
    hold({ [button.a]: 1 })
    expect(pad.pressed(button.a)).toBe(true)
    pad.layout = swapped().layout('flight')
    hold({ [button.a]: 1 })
    expect([pad.down(button.x), pad.pressed(button.x), pad.released(button.a)]).toEqual([false, false, false])
    hold()
    expect(pad.released(button.x)).toBe(false)
    hold({ [button.a]: 1 })
    expect(pad.pressed(button.x)).toBe(true)
  })
  it('leaves held buttons alone when the layout is the same', () => {
    const { pad, hold } = controller()
    hold({ [button.a]: 1 })
    pad.layout = new Bindings().layout('foot')
    hold({ [button.a]: 1 })
    expect([pad.down(button.a), pad.pressed(button.a)]).toEqual([true, false])
  })
})

describe('hints', () => {
  afterEach(() => bindings.restore())
  it('name the button the player chose', () => {
    expect(prompt('foot', true, 'a', 'KeyE')).toBe('A')
    bindings.choose('pad', 'foot', 'a', 'rb')
    bindings.choose('keys', 'foot', 'KeyE', 'KeyT')
    expect([prompt('foot', true, 'a', 'KeyE'), prompt('foot', false, 'a', 'KeyE')]).toEqual(['RB', 'T'])
  })
})
