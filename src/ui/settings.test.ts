import { describe, expect, it } from 'vitest'
import { Xbox, button } from '../gamepad'
import { fakeAudio } from '../../tests/fake-audio'
import { Mixer } from '../audio/mixer'
import { Bindings, rows } from './bindings'
import type { Store } from './store'
import { createComfort, softGlow } from './comfort'
import { createSettings, type Choice } from './settings'

// The settings worked as a player does, with nothing but a controller: move, press A, press B.
function desk() {
  const saved = new Map<string, string>()
  const store = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Store
  const bindings = new Bindings(store), comfort = createComfort(store)
  const computer = { muted: false, full: false, fill: async (full: boolean) => ((computer.full = full), true) }
  let page = { title: '', copy: '', choices: [] as Choice[], back: () => {}, at: 0 }
  let open = true
  const settings = createSettings((title, copy, choices, back, at = 0) => (page = { title, copy, choices, back, at }), () => (open = false), bindings, comfort, computer)
  const pad = new Xbox()
  const read = (id?: number) =>
    pad.read([{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === id, value: Number(i === id), touched: false })) }])
  // As main.ts does: the settings see the controller first, then the menu.
  function press(id: number) {
    read(id)
    if (!settings.pad(pad)) {
      const n = page.choices.length
      if (pad.pressed(button.a)) page.choices[page.at][1]()
      else if (pad.pressed(button.b)) page.back()
      else if (pad.navigate) page.at = (page.at + pad.navigate + n) % n
    }
    read()
    settings.pad(pad)
  }
  function choose(text: string) {
    for (let i = 0; i < page.choices.length && !page.choices[page.at][0].startsWith(text); i++) press(button.down)
    expect(page.choices[page.at][0]).toContain(text)
    press(button.a)
  }
  settings.open()
  return { bindings, comfort, computer, settings, press, choose, store, saved, get page() { return page }, get open() { return open } }
}

describe('settings with the controller alone', () => {
  it('gives an action a new button, swaps the one that had it, and stays on that row', () => {
    const d = desk()
    d.choose('Xbox buttons, flying')
    d.choose('Climb out')
    expect(d.page.copy).toBe('Press a button. Menu keeps X.')
    d.press(button.b)
    expect(d.page.copy).toBe('Climb out is now B.\nRaise / lower chart had it, so that moved to X.')
    expect(d.page.choices[d.page.at]).toMatchObject(['Climb out', expect.any(Function), { value: 'B' }])
    // A, B and the D-pad still work the menu itself.
    d.press(button.b)
    expect(d.page.title).toBe('Settings')
    d.choose('Restore default buttons')
    expect(d.bindings.changed).toBe(false)
    expect(d.page.choices[d.page.at][0]).toBe('Restore default buttons')
    d.press(button.b)
    expect(d.open).toBe(false)
  })
  it('can give A itself away, and Menu backs out without a change', () => {
    const d = desk()
    d.choose('Xbox buttons, on foot')
    d.choose('Crouch')
    d.press(button.menu)
    expect(d.bindings.changed).toBe(false)
    d.choose('Crouch')
    d.press(button.a)
    expect(d.bindings.name('pad', 'foot', 'b')).toBe('A')
    expect(d.bindings.name('pad', 'foot', 'a')).toBe('B')
  })
  it('steps every comfort setting round to where it began, and saves it', () => {
    const d = desk()
    const before = { ...d.comfort.now }
    for (const [name, times] of [['Text size', 3], ['Head motion', 2], ['Flashing lights', 2], ['Voices volume', 6], ['Engine volume', 6], ['World volume', 6]] as const) {
      d.choose(name)
      expect(d.comfort.now).not.toEqual(before)
      expect(createComfort(d.store).now).toEqual(d.comfort.now)
      for (let i = 1; i < times; i++) d.press(button.a)
      expect(d.comfort.now).toEqual(before)
    }
  })
})

describe('settings that step', () => {
  const row = (d: ReturnType<typeof desk>, name: string) => d.page.choices.find(([c]) => c === name)!
  it('go quieter to the left and louder to the right, and stop at the ends', () => {
    const d = desk(), at = () => row(d, 'Engine volume')[2]?.value
    row(d, 'Engine volume')[1](1)
    expect(at()).toBe('100%')
    row(d, 'Engine volume')[1](-1)
    expect(at()).toBe('80%')
    for (let i = 0; i < 9; i++) row(d, 'Engine volume')[1](-1)
    expect(at()).toBe('Off')
    row(d, 'Engine volume')[1](1)
    expect(at()).toBe('20%')
    expect(d.page.choices[d.page.at][0]).toBe('Engine volume')
  })
  it('turn all sound off and fill the screen', async () => {
    const d = desk()
    row(d, 'Sound')[1]()
    expect([d.computer.muted, row(d, 'Sound')[2]?.value]).toEqual([true, 'Off'])
    row(d, 'Full screen')[1]()
    await Promise.resolve().then(() => {})
    expect([d.computer.full, row(d, 'Full screen')[2]?.value]).toEqual([true, 'On'])
  })
  it('say so when the browser keeps its window, unless the player has moved on', async () => {
    const d = desk()
    d.computer.fill = async () => false
    await row(d, 'Full screen')[1]()
    expect(d.page.copy).toContain('Press Enter')
    const answer = row(d, 'Full screen')[1]()
    d.choose('Keyboard, flying')
    await answer
    expect(d.page.title).toBe('Keyboard, flying')
  })
  it('stay closed when the browser answers after the player has left', async () => {
    for (const out of ['Back', 'B']) {
      const d = desk(), left = d.page
      const answer = row(d, 'Full screen')[1]()
      if (out === 'B') d.press(button.b)
      else row(d, 'Back')[1]()
      await answer
      expect([d.open, d.page]).toEqual([false, left])
    }
  })
})

describe('settings with the keyboard', () => {
  it('takes the next key, refuses the browser’s, and Escape keeps the old one', () => {
    const d = desk()
    expect(d.settings.key('KeyT')).toBe(false)
    d.page.choices.find(([c]) => c === 'Keyboard, flying')![1]()
    d.page.choices.find(([c]) => c.startsWith('Throttle up'))![1]()
    expect(d.settings.key('F5')).toBe(true)
    expect(d.page.copy).toContain("F5 can't be used here.")
    d.settings.key('KeyT')
    expect(d.page.copy).toBe('Throttle up is now T.')
    d.page.choices.find(([c]) => c.startsWith('Throttle down'))![1]()
    d.settings.key('Escape')
    expect(d.bindings.name('keys', 'flight', 'KeyS')).toBe('S')
    expect(d.settings.key('Escape')).toBe(false)
  })
  it('lists every action once', () => {
    for (const device of ['pad', 'keys'] as const) for (const place of ['flight', 'foot'] as const) {
      const names = rows[device][place].map(([, action]) => action)
      expect(new Set(names).size).toBe(names.length)
    }
  })
})

describe('comfort', () => {
  it('ignores damaged saves and holds volumes in range', () => {
    const read = (text: string) => createComfort({ getItem: () => text, setItem() {}, removeItem() {} }).now
    expect(read('oops')).toEqual(read('{}'))
    expect(read('{"text":"Huge","voices":9,"engine":null,"reducedFlashing":true}')).toMatchObject({ text: 'Normal', voices: 1, engine: 1, reducedFlashing: true })
  })
  it('starts with a steady head on a computer that asks for less motion', () => {
    expect(createComfort(undefined, true).now.reducedMotion).toBe(true)
  })
  it('softens a flash to one slow, dim swell that ends before the strike does', () => {
    const light = Array.from({ length: 241 }, (_, i) => softGlow(i / 100))
    const steps = light.slice(1).map((v, i) => v - light[i])
    expect(Math.max(...light)).toBeCloseTo(0.3, 3)
    // Up once and down once, never by more than half of full brightness a second.
    expect(steps.filter((v, i) => i && v > 0 && steps[i - 1] <= 0)).toHaveLength(0)
    expect(Math.max(...steps.map(Math.abs))).toBeLessThan(0.005)
    expect([light[0], light.at(-1)]).toEqual([0, 0])
  })
  it('sets voices, engine and world apart in the mix', () => {
    const { ctx, calls } = fakeAudio()
    const mix = new Mixer(ctx)
    calls.length = 0
    mix.balance({ voices: 0.2, engine: 0.4, world: 0.6 })
    const level = (n: AudioNode) => calls.filter((c) => c.node === (n as unknown as { id: string }).id).at(-1)?.args[0]
    expect([mix.bus.radio, mix.bus.people, mix.voices].map(level)).toEqual([0.2, 0.2, 0.2])
    expect(level(mix.bus.engine)).toBe(0.4)
    expect([mix.bus.environment, mix.bus.effects].map(level)).toEqual([0.6, 0.6])
    expect(level(mix.input)).toBeUndefined()
  })
})
