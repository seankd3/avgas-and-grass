// The settings pages, reached from the pause menu and the title. Every page is a list of choices,
// so a controller works all of it: a choice steps its setting to the next value and stays selected.
import type { Xbox } from '../gamepad'
import { button } from '../gamepad'
import { printed, rows, type Bindings, type Device, type Place } from './bindings'
import { volumes, textSizes, vrScales, vrTurnModes, type createComfort, type TextSize } from './comfort'

export type Choice = [caption: string, act: () => void]
/** Shows one page. `back` is where B or Escape goes. `at` is the choice to select, or -1 for none. */
export type ShowPage = (title: string, copy: string, choices: Choice[], back: () => void, at?: number) => void

const steps = [1, 0.8, 0.6, 0.4, 0.2, 0]
const volumeNames = { engine: 'Engine', world: 'World' }
const line = (name: string, value: string) => name + '   ·   ' + value

export function createSettings(
  show: ShowPage,
  close: () => void,
  bindings: Bindings,
  comfort: ReturnType<typeof createComfort>,
) {
  // While waiting for a new button: takes the press, or undefined to keep what was there.
  let waiting: { device: Device; take: (code?: string) => void } | undefined

  function top(note = '', at = 0) {
    waiting = undefined
    const c = comfort.now
    const step = (index: number, change: () => void): (() => void) => () => {
      change()
      top('', index)
    }
    const sizes = Object.keys(textSizes) as TextSize[]
    const choices: Choice[] = [
      ['Xbox buttons, flying', () => buttons('pad', 'flight')],
      ['Xbox buttons, on foot', () => buttons('pad', 'foot')],
      ['Keyboard, flying', () => buttons('keys', 'flight')],
      ['Keyboard, on foot', () => buttons('keys', 'foot')],
      ['Restore default buttons', () => {
        bindings.restore()
        top('Every button and key is back to its default.', 4)
      }],
      [line('Text size', c.text), step(5, () => comfort.set({ text: sizes[(sizes.indexOf(c.text) + 1) % sizes.length] }))],
      [line('Head motion', c.reducedMotion ? 'Reduced' : 'Full'), step(6, () => comfort.set({ reducedMotion: !c.reducedMotion }))],
      [line('Flashing lights', c.reducedFlashing ? 'Reduced' : 'Full'), step(7, () => comfort.set({ reducedFlashing: !c.reducedFlashing }))],
    ]
    for (const [i, v] of volumes.entries())
      choices.push([
        line(volumeNames[v] + ' volume', c[v] ? Math.round(c[v] * 100) + '%' : 'Off'),
        step(8 + i, () => comfort.set({ [v]: steps.find((s) => s < c[v] - 0.01) ?? 1 })),
      ])
    const vrBase = 8 + volumes.length
    choices.push(
      [
        line('VR turn on foot', c.vrTurn),
        step(vrBase, () =>
          comfort.set({ vrTurn: vrTurnModes[(vrTurnModes.indexOf(c.vrTurn) + 1) % vrTurnModes.length] }),
        ),
      ],
      [
        line('VR resolution', Math.round(c.vrScale * 100) + '%'),
        step(vrBase + 1, () =>
          comfort.set({ vrScale: vrScales[(vrScales.indexOf(c.vrScale) + 1) % vrScales.length] }),
        ),
      ],
      [
        line('VR turn comfort', c.vrVignette ? 'Blink' : 'Off'),
        step(vrBase + 2, () => comfort.set({ vrVignette: !c.vrVignette })),
      ],
    )
    choices.push(['Back', close])
    show('Settings', note || 'Saved on this computer. The Menu button and Escape always pause.', choices, close, at)
  }

  function buttons(device: Device, place: Place, note = '', at = 0) {
    waiting = undefined
    const back = () => top('', (device === 'pad' ? 0 : 2) + (place === 'foot' ? 1 : 0))
    show(
      (device === 'pad' ? 'Xbox buttons' : 'Keyboard') + (place === 'flight' ? ', flying' : ', on foot'),
      note || 'Pick an action, then press the ' + (device === 'pad' ? 'button' : 'key') + ' you want for it.',
      [
        ...rows[device][place].map(([slot, action], i): Choice => [
          line(action, bindings.name(device, place, slot)),
          () => ask(device, place, slot, action, i),
        ]),
        ['Back', back],
      ],
      back,
      at,
    )
  }

  function ask(device: Device, place: Place, slot: string, action: string, at: number, note = '') {
    const keep = () => buttons(device, place, '', at)
    const now = bindings.name(device, place, slot)
    const how = device === 'pad' ? 'Press a button. Menu keeps ' + now + '.' : 'Press a key. Escape keeps ' + now + '.'
    show(action, [note, how].filter(Boolean).join('\n'), [['Keep ' + now, keep]], keep, -1)
    waiting = {
      device,
      take(code) {
        if (code === undefined) return keep()
        const said = bindings.choose(device, place, slot, code)
        if (said) buttons(device, place, said, at)
        else ask(device, place, slot, action, at, printed(device, code) + " can't be used here.")
      },
    }
  }

  return {
    open: () => top(),
    /** A real key, before the menu sees it. True when it was the answer to "press a key". */
    key(code: string) {
      if (!waiting) return false
      if (code === 'Escape') waiting.take()
      else if (waiting.device === 'keys') waiting.take(code)
      return true
    },
    /** The controller each frame, with menus' own layout. True while waiting for a button. */
    pad(x: Xbox) {
      if (!waiting) return false
      for (const [name, id] of Object.entries(button))
        if (x.pressed(id)) {
          if (waiting.device === 'pad' && name !== 'menu') waiting.take(name)
          else if (name === 'menu' || name === 'b') waiting.take()
          break
        }
      return true
    },
  }
}
