// The settings pages, reached from the pause menu and the title. Every page is a list of choices,
// so a controller works all of it: a choice steps its setting to the next value and stays selected.
import type { Xbox } from '../gamepad'
import { button } from '../gamepad'
import { printed, rows, type Bindings, type Device, type Place } from './bindings'
import { textSizes, volumes, type createComfort, type TextSize, type Volume } from './comfort'

/**
 * One row of a menu page. A row can show a value in the right-hand column, step it either way with
 * left and right (choosing the row goes to the next one and round again), or open another page.
 */
export type Choice = [caption: string, act: (by?: Step) => void, shows?: { value?: string; steps?: true; opens?: true }]
export type Step = -1 | 1
/** Shows one page. `back` is where B or Escape goes. `at` is the choice to select, or -1 for none. */
export type ShowPage = (title: string, copy: string, choices: Choice[], back: () => void, at?: number) => void
/** What the computer itself does. `fill` says whether the browser allowed it. */
export type Computer = { muted: boolean; readonly full: boolean; fill: (full: boolean) => Promise<boolean> }

const levels = [0, 0.2, 0.4, 0.6, 0.8, 1]
const volumeNames: Record<Volume, string> = { voices: 'Voices volume', engine: 'Engine volume', world: 'World volume' }

/** The value `by` places along, stopping at the ends. With no `by`, the next one `round` the list. */
function turn<V>(values: readonly V[], now: number, by: Step | undefined, round: Step = 1) {
  const n = values.length, next = now + (by ?? round)
  return values[by ? Math.min(n - 1, Math.max(0, next)) : (next + n) % n]
}

export function createSettings(
  show: ShowPage,
  close: () => void,
  bindings: Bindings,
  comfort: ReturnType<typeof createComfort>,
  computer: Computer,
) {
  // While waiting for a new button: takes the press, or undefined to keep what was there.
  let waiting: { device: Device; take: (code?: string) => void } | undefined
  let onTop = false
  let page = 0 // goes up with every page shown or left, so a late answer never pulls the player back

  function leave() {
    onTop = false
    page++
    close()
  }

  function top(at?: string, note = '') {
    waiting = undefined
    onTop = true
    page++
    const c = comfort.now
    const row = (name: string, value: string, change: (by?: Step) => void): Choice => [
      name,
      (by) => {
        change(by)
        top(name)
      },
      { value, steps: true },
    ]
    const sizes = Object.keys(textSizes) as TextSize[]
    const choices: Choice[] = [
      ['Xbox buttons, flying', () => buttons('pad', 'flight'), { opens: true }],
      ['Xbox buttons, on foot', () => buttons('pad', 'foot'), { opens: true }],
      ['Keyboard, flying', () => buttons('keys', 'flight'), { opens: true }],
      ['Keyboard, on foot', () => buttons('keys', 'foot'), { opens: true }],
      ['Restore default buttons', () => {
        bindings.restore()
        top('Restore default buttons', 'Every button and key is back to its default.')
      }],
      ['Full screen', async () => {
        const from = page, full = !computer.full
        const done = await computer.fill(full)
        if (page === from) top('Full screen', done ? '' : 'The browser wants a key or a click for this. Press Enter here, or F11.')
      }, { value: computer.full ? 'On' : 'Off', steps: true }],
      row('Text size', c.text, (by) => comfort.set({ text: turn(sizes, sizes.indexOf(c.text), by) })),
      row('Head motion', c.reducedMotion ? 'Reduced' : 'Full', () => comfort.set({ reducedMotion: !c.reducedMotion })),
      row('Flashing lights', c.reducedFlashing ? 'Reduced' : 'Full', () => comfort.set({ reducedFlashing: !c.reducedFlashing })),
      row('Sound', computer.muted ? 'Off' : 'On', () => (computer.muted = !computer.muted)),
      ...volumes.map((v) =>
        // Chosen, a volume goes down and round. Left is always quieter and right louder.
        row(volumeNames[v], c[v] ? Math.round(c[v] * 100) + '%' : 'Off', (by) =>
          comfort.set({ [v]: turn(levels, Math.round(c[v] * 5), by, -1) })),
      ),
      ['Back', leave],
    ]
    const index = choices.findIndex(([name]) => name === at)
    show('Settings', note || 'Saved on this computer. The Menu button and Escape always pause.', choices, leave, Math.max(0, index))
  }

  function buttons(device: Device, place: Place, note = '', at = 0) {
    waiting = undefined
    onTop = false
    page++
    const title = (device === 'pad' ? 'Xbox buttons' : 'Keyboard') + (place === 'flight' ? ', flying' : ', on foot')
    const back = () => top(title)
    show(
      title,
      note || 'Pick an action, then press the ' + (device === 'pad' ? 'button' : 'key') + ' you want for it.',
      [
        ...rows[device][place].map(([slot, action], i): Choice => [
          action,
          () => ask(device, place, slot, action, i),
          { value: bindings.name(device, place, slot) },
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
    /** The sound was turned on or off by its key: a page that shows it says so. */
    soundChanged: () => onTop && top('Sound'),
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
