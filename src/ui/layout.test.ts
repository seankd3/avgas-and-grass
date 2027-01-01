// No menu text is cut off at any text size. The sizes come from the real style sheet and the letter
// widths from the real fonts, so a change to either is checked without a browser.
// @ts-ignore Node typings are omitted from the browser project.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { typeface } from '../../tests/type'
import { Bindings, rows } from './bindings'
import { createComfort, textSizes } from './comfort'
import { FlightAxes } from './flightAxes'
import { createSettings, type Choice } from './settings'

const css: string = readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const html: string = readFileSync('index.html', 'utf8')
const main: string = readFileSync('src/main.ts', 'utf8')
const book = css.slice(0, css.indexOf('@media')) // the rules for a normal landscape screen
const sans = typeface('ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff'),
  mono = typeface('ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff')

/** The last value of a property under a selector. */
function rule(selector: string, property: string, from = css) {
  let found: string | undefined
  for (const [, selectors, body] of from.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (selectors.split(',').some((s) => s.trim() === selector))
      for (const [, name, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) if (name === property) found = value.trim()
  if (!found) throw Error(`no ${property} for ${selector}`)
  return found
}
type Screen = { w: number; h: number; text: number; rem: number }
/** A CSS length in pixels. */
function px(value: string, s: Screen, em = s.rem): number {
  const unit = { px: 1, rem: s.rem, em, vw: s.w / 100, vh: s.h / 100, dvh: s.h / 100, vmin: Math.min(s.w, s.h) / 100 }
  const js = value
    .replaceAll('var(--text)', String(s.text))
    .replace(/([\d.]+)(rem|em|px|dvh|vmin|vw|vh)\b/g, (_, n, u: keyof typeof unit) => String(Number(n) * unit[u]))
    .replace(/\bcalc\b/g, '')
  return new Function('min', 'max', 'clamp', `return ${js}`)(Math.min, Math.max, (a: number, b: number, c: number) => Math.max(a, Math.min(b, c)))
}
const size = (font: string) => /^(?:italic )?\d+ (.+?)(?:\/([\d.]+))? var\(--(?:sans|mono|technical|book)\)$/.exec(font)!

const screens = [[1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160]].flatMap(([w, h]) =>
  Object.entries(textSizes).map(([name, text]) => {
    const s = { w, h, text, rem: 16 }
    s.rem = px(rule('html', 'font-size'), s)
    return [`${w} by ${h}, ${name}`, s] as const
  }),
)
const words = (text: string) => text.split(/\s+/).filter(Boolean)

/** Every settings page, walked as the menu would. */
function pages() {
  const seen = new Map<string, { title: string; copy: string; choices: string[] }>()
  let last: Choice[] = []
  const b = new Bindings()
  const settings = createSettings((title, copy, choices) => {
    seen.set(title + '\n' + copy, { title, copy, choices: choices.map(([c]) => c) })
    last = choices
  }, () => {}, b, createComfort(), new FlightAxes())
  settings.open()
  const root = last
  // Test every action, even when two bindings use identical instructions.
  for (const [i, [device, place]] of ([
    ['pad', 'flight'], ['pad', 'foot'], ['keys', 'flight'], ['keys', 'foot'],
  ] as const).entries()) {
    root[i][1]()
    const actions = last.slice(0, -1)
    expect(actions).toHaveLength(rows[device][place].length)
    for (const [j, row] of actions.entries()) {
      row[1]()
      expect(last[0][0]).toContain('Keep ')
      expect(row[0]).toContain(rows[device][place][j][1])
    }
  }
  root.find(([name]) => name === 'Flight hardware')![1]()
  const axes = last.slice(0, -1)
  expect(axes).toHaveLength(6)
  for (const row of axes) {
    row[1]()
    expect(last[0][0]).toBe('Set start position')
  }
  // The longest thing it ever says: a swap between the two longest actions.
  for (const device of ['pad', 'keys'] as const) for (const place of ['flight', 'foot'] as const) {
    const list = [...rows[device][place]].sort((x, y) => y[1].length - x[1].length)
    seen.set(device + place, { title: '', copy: b.choose(device, place, list[0][0], list[1][0])!, choices: [] })
  }
  return seen
}

describe.each(screens)('menus on %s', (_, s) => {
  it('fit every word of every settings page and dialog on its line, and scroll for the rest', () => {
    const padding = 2 * px(rule('article', 'padding', book).split(' ')[1], s) + 2
    const row = size(rule('#options button', 'font', book)), detail = size(rule('#detail', 'font', book)), heading = size(rule('h2', 'font', book))
    const said = pages()
    const dialogs = [...main.matchAll(/^\s+\['([^'\\]+)', (?:help|resume|home|openSettings|startWalk|workOrders|\(\) =>)/gm)].map((m) => m[1])
    expect(dialogs).toContain('Settings')
    for (const [width, lists] of [
      [rule('#overlay.orders article', 'width'), [...said.values()]],
      [rule('article', 'width'), [{ title: 'Paused', copy: '', choices: dialogs }]],
    ] as const) {
      const room = px(width, s) - padding
      expect(room).toBeGreaterThan(0)
      for (const p of lists) {
        const f = px(row[1], s)
        // Padding each side, and the arrow or the A badge at the end.
        for (const c of p.choices) for (const w of words(c)) expect(sans(w) * f, w).toBeLessThan(room - 3.6 * f)
        for (const w of words(p.copy)) expect(sans(w) * px(detail[1], s), w).toBeLessThan(room)
        for (const w of words(p.title)) expect(sans(w) * px(heading[1], s) * 1.05, w).toBeLessThan(room)
      }
    }
    expect(px(rule('article', 'max-height'), s)).toBeLessThan(s.h)
  })
  it('fit the controls page in its three columns', () => {
    const room = px(rule('#overlay.manual article', 'width'), s) - 2 * px(rule('article', 'padding', book).split(' ')[1], s) - 2 - 2 * s.rem
    const f = px(rule('.manual #detail', 'font-size', book), s)
    const table = main.slice(main.indexOf("['Action', 'Keyboard', 'Xbox']"), main.indexOf('.map(([action, key, xbox])'))
    for (const [, action] of table.matchAll(/^\s+\['([^']+)'/gm)) for (const w of words(action)) expect(sans(w) * f, w).toBeLessThan((room * 1.25) / 3.25)
    for (const w of ['Backspace', 'multimeter', 'Caps', 'workshop']) expect(mono(w) * f * 0.87, w).toBeLessThan(room / 3.25)
  })
  it('fit the title menu on the screen, each choice on one line', () => {
    const nav = html.slice(html.indexOf('<nav class="actions"'), html.indexOf('</nav>'))
    const labels = [...nav.matchAll(/>([^<>]*\w[^<>]*)<\/button/g)].map((m) => m[1].trim())
    expect(labels).toContain('Settings')
    const font = size(rule('.actions button', 'font', book)), f = px(font[1], s)
    const height = px(rule('.actions button', 'height', book), s)
    expect(f * Number(font[2])).toBeLessThan(height)
    // Icon, gap, padding and the selected choice's badge.
    for (const l of labels) expect(sans(l) * f + (1.06 + 1 + 0.25 + 2.3) * f, l).toBeLessThan(px(rule('.actions', 'width', book), s))
    const title = px(size(rule('h1', 'font', book))[1], s)
    const kicker = px(/^500 (.+) var/.exec(rule('.kicker', 'font', book))![1], s)
    const tall = kicker * 2.1 + title * (2 * 0.95 + 0.32 + 0.46) + px(rule('.actions', 'padding-top', book), s) + labels.length * height
    const footer = px(/^500 (.+) var/.exec(rule('footer', 'font', book))![1], s)
    expect(0.47 * s.h - tall / 2).toBeGreaterThan(0)
    expect(0.47 * s.h + tall / 2).toBeLessThan(s.h * (1 - 0.046) - footer * 1.4)
  })
})

it('no menu rule clips its text or keeps it from wrapping', () => {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/#overlay|article|#options|#detail|h2|\.manual|\.orders|#eyebrow/.test(selectors))
      expect(body, selectors).not.toMatch(/nowrap|overflow:\s*hidden|text-overflow|line-clamp/)
  }
  expect(rule('article', 'overflow')).toBe('auto')
  expect(rule('article', 'overflow-wrap')).toBe('anywhere')
  // The words under the dot wrap too.
  const hint = main.slice(main.indexOf('hint.style.cssText'), main.indexOf('// A subtle dark vignette'))
  expect(hint).toContain('var(--text, 1)')
  expect(hint).not.toContain('nowrap')
})
