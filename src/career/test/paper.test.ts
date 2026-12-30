// Nothing written on paper runs off it. The pages are drawn onto a recording canvas, with the
// letter widths of the real typefaces, for every job, rescue and memory the game can print.
import { forSale } from '../economy'
import { describe, expect, it } from 'vitest'
import { strips as worldStrips } from '../../land'
import { healthy } from '../../systems'
import { tapes } from '../../audio/tape'
import { startMinutes } from '../clock'
import { stock } from '../loadsheet'
import { generateBoard, type Context, type Job } from '../missions'
import { Career, freshState } from '../model'
import * as print from '../paper'
import { placesFrom } from '../places'
import { rng } from '../rng'
import { instantiate, scenarios, type World } from '../scenarios'
import { chapters } from '../story'
import { flat, places } from './fixtures'

// Courier New is 0.6 em a letter. The handwriting faces average a little under that.
const wide = (s: string, font: string) => [...s].length * 0.6 * Number(/([\d.]+)px/.exec(font)?.[1] ?? 10)

function page(width: number, height: number) {
  const off: string[] = [], squeezed: string[] = [], said: string[] = []
  let x0 = 0, y0 = 0
  const stack: [number, number][] = []
  const gradient = { addColorStop() {} }
  const own = {
    canvas: { width, height },
    font: '10px x',
    textAlign: 'left',
    save: () => void stack.push([x0, y0]),
    restore: () => void ([x0, y0] = stack.pop()!),
    translate: (x: number, y: number) => void ((x0 += x), (y0 += y)),
    measureText: (s: string) => ({ width: wide(s, own.font) }),
    createRadialGradient: () => gradient,
    fillText(s: string, x: number, y: number, max = Infinity) {
      const size = Number(/([\d.]+)px/.exec(own.font)![1])
      const full = wide(s, own.font), w = Math.min(full, max)
      const left = x0 + x - (own.textAlign === 'center' ? w / 2 : 0), base = y0 + y
      said.push(s)
      if (left < 0 || left + w > width || base - size * 0.75 < 0 || base + size * 0.22 > height)
        off.push(`"${s}" ${Math.round(left)}..${Math.round(left + w)} of ${width}, line ${Math.round(base)} of ${height}`)
      // Letters pressed to under three fifths of their width can't be read.
      if (w < full * 0.6) squeezed.push(`"${s}" ${Math.round((100 * w) / full)}%`)
    },
  }
  const c = new Proxy(own as Record<string, unknown>, { get: (t, k: string) => t[k] ?? (() => {}) }) as unknown as CanvasRenderingContext2D
  return { c, off, squeezed, said }
}
const world = placesFrom(worldStrips)
const ctx: Context = { seed: 1997, serial: 100, standing: 90, reputation: () => 90, kit: stock, weather: 1 }
const careers = [places, world].map((p) => new Career(p, freshState(7), { altitude: flat, story: false }))

function everyJob(career: Career) {
  const list = career.places
  const jobs: Job[] = Array.from({ length: 45 }, (_, d) => generateBoard(list, d + 1, ctx)).flat()
  for (const s of [...scenarios, ...chapters])
    for (let seed = 1; seed < 7; seed++) {
      const w: World = { places: list, base: list.find((p) => p.home)!, now: startMinutes + seed * 700, altitude: flat }
      const built = s.build(rng(seed * 77), w)
      if (built) jobs.push(instantiate(s, built, w, 9000 + seed))
    }
  return jobs
}
const uniq = (list: string[]) => [...new Set(list)].slice(0, 12)

describe('paper', () => {
  it('splits a word too long for its line', () => {
    const { c } = page(512, 100)
    c.font = '20px x'
    const lines = print.wrap(c, 'to Llanfairpwllgwyngyllgogerychwyrndrobwll strip', 200)
    for (const l of lines) expect(wide(l, c.font)).toBeLessThanOrEqual(200)
    expect(lines.join('').replaceAll(' ', '')).toBe('toLlanfairpwllgwyngyllgogerychwyrndrobwllstrip')
  })
  it('keeps every work order on its slip, with every load and note on it', { timeout: 120_000 }, () => {
    const off: string[] = [], squeezed: string[] = [], lost: string[] = []
    let count = 0
    for (const career of careers)
      for (const job of everyJob(career)) {
        const p = page(512, 680)
        print.slip(p.c, job, career, 'Spruce Creek')
        off.push(...p.off)
        squeezed.push(...p.squeezed)
        const all = p.said.join(' ')
        for (const item of job.cargo) if (!all.includes(item.passenger ? item.name! : item.label)) lost.push(job.title + ': ' + item.label)
        for (const note of job.notes) if (!note.split(' ').every((w) => all.includes(w))) lost.push(job.title + ': ' + note)
        count++
      }
    expect(count).toBeGreaterThan(300)
    expect({ off: uniq(off), squeezed: uniq(squeezed), lost: uniq(lost) }).toEqual({ off: [], squeezed: [], lost: [] })
  })
  it('keeps every load tag, card, lap sheet, log line and shop sheet on its page', { timeout: 120_000 }, () => {
    const off: string[] = [], squeezed: string[] = [], lost: string[] = []
    const draw = (w: number, h: number, fn: (c: CanvasRenderingContext2D) => void, words = '') => {
      const p = page(w, h)
      fn(p.c)
      off.push(...p.off)
      squeezed.push(...p.squeezed)
      const all = p.said.join(' ')
      if (!words.split(' ').every((x) => all.includes(x))) lost.push(words)
    }
    for (const career of careers) {
      const jobs = everyJob(career)
      const name = (id: string) => career.place(id)?.name ?? id
      const longest = career.places.map((p) => p.name).sort((a, b) => b.length - a.length)[0]
      for (const [i, job] of jobs.entries()) {
        for (const item of job.cargo) draw(256, 128, (c) => print.tag(c, item.label, item.kg, name(job.to), 12345))
        if (i % 3) continue
        career.state.active = jobs.slice(i, i + 3).map((j) => ({ job: j, found: false }) as (typeof career.state.active)[number])
        career.state.cargo = Object.fromEntries(jobs.slice(i, i + 3).flatMap((j) => j.cargo.map((spec) => [spec.id, { spec, at: 'pad', x: 0, z: 0 }]))) as never
        draw(512, 736, (c) => print.kneeboard(c, career, 189))
      }
      career.state.active = []
      career.state.cargo = {}
      for (const s of [...scenarios, ...chapters])
        for (const text of Object.values(s.remember)) {
          const told = text.replace(/\{\w+\}/g, longest)
          draw(384, 256, (c) => print.note(c, { at: startMinutes, scenario: s.id, saved: true, text: told, place: longest }), told)
        }
      career.state.log = Array.from({ length: 14 }, () => ({ out: startMinutes, from: longest, to: longest, air: 1234, landings: 12, remarks: 'ACCIDENT: ' + longest + ', hard landing' }))
      career.state.ledger = Array.from({ length: 16 }, () => ({ at: startMinutes, amount: -12345.67, memo: 'alternator belt replaced and tensioned' }))
      career.state.plane = { ...career.state.plane, airframe: 0.2, gear: 0.2, tires: 0.1, prop: 0.2, smoh: 2103.4, sinceInspection: 143.2,
        wear: { ...healthy(), plugs: { left: { carbon: 0.3, lead: 0.2 }, right: { carbon: 0.25, lead: 0 } }, belt: 0.6, battery: 0.5, water: 0.04, filter: 0.3, hours: 812 } }
      draw(1024, 640, (c) => print.logbook(c, career))
      draw(512, 640, (c) => print.ledger(c, career))
      draw(512, 704, (c) => print.squawkSheet(c, career))
      for (let m = 0; m < 12; m++) draw(384, 448, (c) => print.calendar(c, startMinutes + m * 30 * 1440))
      const kit = ['pod', 'gross', 'longRange', 'vgs'] as const
      for (let n = 0; n <= kit.length; n++)
        for (const u of forSale(kit.slice(0, n))) draw(512, 640, (c) => print.catalog(c, kit.slice(0, n), 1e6, u))
    }
    expect({ off: uniq(off), squeezed: uniq(squeezed), lost: uniq(lost) }).toEqual({ off: [], squeezed: [], lost: [] })
  })
  it('keeps the tapes’ hand-written labels on the label', () => {
    for (const t of tapes) {
      expect(wide(t.title, '32px')).toBeLessThan(228)
      expect(wide(t.kind, '22px')).toBeLessThan(228)
    }
  })
})
