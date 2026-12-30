import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import { listControls } from './tree'

type Fake = { text: string; label?: string; pressed?: string; selected?: boolean; hidden?: boolean; dialog?: boolean }
function page(list: Fake[], focus?: string) {
  const buttons = list.map((b) => ({
    textContent: b.text,
    disabled: false,
    getAttribute: (k: string) => (k === 'aria-label' ? b.label : k === 'aria-pressed' ? b.pressed : undefined) ?? null,
    classList: { contains: () => !!b.selected },
    closest: (s: string) => (s === '[hidden]' ? b.hidden : b.dialog) || null,
  }))
  return { querySelectorAll: () => buttons, activeElement: buttons.find((b) => b.textContent === focus) } as unknown as Document
}

describe('the test-only list of controls', () => {
  const home: Fake[] = [{ text: '', label: 'Toggle sound', pressed: 'true' }, { text: '\n  Start flight ' }, { text: 'Old', hidden: true }]
  it('names what is on show, its state and its focus', () => {
    expect(listControls(page(home, '\n  Start flight '))).toEqual([
      { name: 'Toggle sound', state: 'on', focused: false },
      { name: 'Start flight', state: '', focused: true },
    ])
  })
  it('lists only the dialog while one is open, and follows the controller’s choice', () => {
    const list = listControls(page([...home, { text: 'Text size   ·   Large', selected: true, dialog: true }, { text: 'Back', dialog: true }]),
      [{ name: 'Mixture', state: '1', focused: false }])
    expect(list).toEqual([
      { name: 'Text size', state: 'Large', focused: true },
      { name: 'Back', state: '', focused: false },
    ])
  })
  it('gives the cabin’s controls by name, with the one under the dot', () => {
    const controls = new CockpitControls(), camera = new T.PerspectiveCamera()
    for (const [i, key] of (['flaps', 'master'] as const).entries()) {
      const part = new T.Group()
      part.position.set(i * 0.4, 0, -1)
      controls.bind(key, part, [0, 0, 0], 0.02)
    }
    controls.look(camera)
    expect(listControls(page([]), controls.list())).toEqual([
      { name: 'Flap lever', state: '0', focused: true },
      { name: 'Battery master', state: 'true', focused: false },
    ])
  })
})
