import { beforeAll, describe, expect, it } from 'vitest'
import { firstNames, lastNames } from '../career/missions'
import { strips } from '../land'
import { projection, width, margin, top, bottom } from '../nav/course'
import { chart, region } from '../worldsim'
import { drain, findFeatures, type Feature, type Kind } from './features'
import { groundOf, type Ground } from './ground'
import { layLabels, type Box, type Label, type Sheet } from './labels'
import { whereabouts } from './lookup'
import { away, nameLand, type Name } from './names'
import { words } from './words'

const slow = 120000
let ground: Ground, found: Feature[], names: Name[]
beforeAll(() => {
  ground = groundOf(chart!, region)
  found = findFeatures(ground)
  names = nameLand(found, strips)
}, slow)
const of = (kind: Kind) => names.filter(n => n.kind === kind)
const plain = (list: readonly Name[]) => list.map(n => ({ ...n, of: n.of?.name }))

/** Two ranges, a valley with a lake between them, a gap and the sea to the south. */
function island(): Ground {
  const cols = 120, rows = 120, cell = 200, n = cols * rows
  const g: Ground = { cols, rows, cell, west: -12000, north: -12000, height: new Float32Array(n), lake: new Uint8Array(n), ice: new Uint8Array(n), canopy: new Uint8Array(n).fill(120) }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c, edge = Math.min(r, c, cols - 1 - c, rows - 1 - r)
    const ridge = (x: number) => Math.exp(-(((c - x) / 9) ** 2))
    g.height[i] = edge < 10 ? -20 : 8 + (100 - r) * 2 + 700 * (ridge(35) + ridge(85)) * (1 - 0.6 * Math.exp(-(((r - 55) / 6) ** 2)))
    if (Math.hypot(r - 40, c - 60) < 5) {
      g.height[i] = 124
      g.lake[i] = 1
    }
  }
  return g
}

describe('finding the features', () => {
  it('runs all water downhill to the sea or off the map', () => {
    const g = island(), { receiver, area } = drain(g)
    let land = 0, out = 0
    for (let i = 0; i < receiver.length; i++) {
      if (g.height[i] <= 0) {
        out += area[i] - 1
        continue
      }
      land++
      let at = i
      for (let k = 0; g.height[at] > 0; k++) {
        at = receiver[at]
        if (k > 2000 || at < 0) throw Error('Water that never reaches the sea')
      }
    }
    expect(out).toBe(land)
  })

  it('finds the river, its lake, and the gap in each ridge', () => {
    const found = findFeatures(island()), kinds = (k: Kind) => found.filter(f => f.kind === k)
    expect(kinds('lake')).toHaveLength(1)
    expect(kinds('lake')[0].of?.kind).toBe('river')
    const gaps = kinds('pass')
    for (const side of [-5000, 5000]) expect(gaps.some(p => Math.hypot(p.x - side, p.z + 1000) < 2000), `gap at ${side}`).toBe(true)
    for (const river of kinds('river')) expect(river.shape.length).toBeGreaterThan(3)
  })

  it('finds each kind around home, most important first', () => {
    for (const kind of ['river', 'lake', 'glacier', 'pass', 'peak', 'bay', 'island', 'range'] as const) expect(of(kind).length, kind).toBeGreaterThan(0)
    for (let i = 1; i < names.length; i++) expect(names[i].rank).toBeLessThanOrEqual(names[i - 1].rank)
  })
})

describe('naming them', () => {
  it('gives the same land the same names, in whatever order the features come', () => {
    expect(plain(nameLand(findFeatures(ground), strips))).toEqual(plain(names))
    expect(plain(nameLand([...found].reverse(), strips)).map(n => n.name)).toEqual(names.map(n => n.name))
  }, slow)

  it('keeps nearly every name when the ground shifts by a hand', () => {
    const shaken = { ...ground, height: ground.height.map((h, i) => h > 1 ? h + 0.25 * Math.sin(i * 12.9898) : h) }
    const after = nameLand(findFeatures(shaken), strips)
    const kept = names.filter(a => after.some(b => b.name === a.name && Math.hypot(a.x - b.x, a.z - b.z) < 4000))
    // Small streams and hills near the cut-off come and go, on some lands more than others.
    expect(kept.length / names.length).toBeGreaterThan(0.75)
  }, slow)

  it('never uses a name twice, or one word for strangers', () => {
    expect(new Set(names.map(n => n.name)).size).toBe(names.length)
    expect(new Set(words.map(w => w.text)).size).toBe(words.length)
    for (const n of names) for (const m of names) if (n !== m && n.word === m.word)
      expect(Math.hypot(n.x - m.x, n.z - m.z), `${n.name}, ${m.name}`).toBeLessThan(130000)
  })

  it('lets relatives share a name', () => {
    const shared = names.filter(n => names.some(m => m !== n && m.word === n.word))
    expect(shared.length / names.length).toBeGreaterThan(0.2)
    for (const f of names.filter(n => / Fork /.test(n.name))) {
      expect(f.name).toBe(`${f.fork} Fork ${f.of!.name}`)
      expect(f.said).toBe(`the ${f.fork!.toLowerCase()} fork of ${f.of!.name}`)
    }
  })

  it('takes the names of the fields people already know, wherever those fields are', () => {
    const lodge = strips.find(s => s.name === 'Loon Lake')!
    const lake = names.find(n => n.name === 'Loon Lake')!
    expect(lake.kind).toBe('lake')
    expect(away(lake, lodge.x, lodge.z)).toBeLessThan(4000)
    // Move the lodge and the name goes with it.
    const far = of('lake').filter(l => l.word !== 'Loon').sort((a, b) => Math.hypot(b.x - lake.x, b.z - lake.z) - Math.hypot(a.x - lake.x, a.z - lake.z))[0]
    const moved = nameLand(found, strips.map(s => s === lodge ? { ...s, x: far.x, z: far.z } : s))
    const now = moved.find(n => n.name === 'Loon Lake')!
    expect(Math.hypot(now.x - far.x, now.z - far.z)).toBeLessThan(4000)
  })

  it('claims no Native name, and none of the people in the story', () => {
    for (const n of names) expect(n.consulted).toBeUndefined()
    const people = new Set([...firstNames, ...lastNames])
    for (const w of words) for (const part of w.text.split(' ')) expect(people.has(part), w.text).toBe(false)
  })
})

describe('saying where something is', () => {
  it('names the water underneath, and gives bearing and distance from anywhere else', () => {
    const lake = names.find(n => n.name === 'Loon Lake')!
    const near = [lake]
    expect(whereabouts(near, lake.x, lake.z)?.text).toBe('Loon Lake')
    const north = Math.min(...lake.shape.map(p => p.z)), top = lake.shape.find(p => p.z === north)!
    const up = whereabouts(near, top.x, top.z - 3400)!
    expect(up.text).toBe('2 miles north of Loon Lake')
    expect(up.note).toBe('2 mi N of Loon Lake')
    const fork = names.find(n => / Fork /.test(n.name))!
    const middle = fork.shape[Math.floor(fork.shape.length / 2)]
    expect(whereabouts([fork], middle.x, middle.z)?.text).toBe(fork.said.slice(4))
    expect(whereabouts([], 0, 0)).toBeUndefined()
  })
})

describe('the names on the chart', () => {
  const { project, scale } = projection(strips)
  const taken: Box[] = strips.map(s => ({ ...project(s), halfWidth: 37, halfHeight: 38 }))
  const sheet: Sheet = {
    project, scale, taken, printed: strips.map(s => s.name), left: margin, right: width - margin, top, bottom,
    measure: (text, _, size) => text.length * size * 0.52,
  }
  let labels: Label[]
  beforeAll(() => { labels = layLabels(names, sheet) })
  const boxes = (l: Label): Box[] => [...l.glyphs, ...(l.symbol ? [{ ...l.symbol, halfWidth: 8, halfHeight: 8 }] : [])]
  const hit = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.halfWidth + b.halfWidth && Math.abs(a.y - b.y) < a.halfHeight + b.halfHeight

  it('prints rivers, a range, water and high ground', () => {
    const kinds = new Set(labels.map(l => l.name.kind))
    for (const kind of ['river', 'range', 'peak', 'pass', 'glacier', 'bay'] as const) expect(kinds.has(kind), kind).toBe(true)
    expect(labels.length).toBeGreaterThan(20)
  })

  it('never lets two names touch, cover a field or leave the frame', () => {
    for (const [i, a] of labels.entries()) for (const p of boxes(a)) {
      expect(p.x - p.halfWidth, a.name.name).toBeGreaterThan(margin)
      expect(p.x + p.halfWidth, a.name.name).toBeLessThan(width - margin)
      expect(p.y - p.halfHeight, a.name.name).toBeGreaterThan(top)
      expect(p.y + p.halfHeight, a.name.name).toBeLessThan(bottom)
      for (const t of taken) expect(hit(p, t), a.name.name).toBe(false)
      for (const b of labels.slice(i + 1)) for (const q of boxes(b)) expect(hit(p, q), `${a.name.name}, ${b.name.name}`).toBe(false)
    }
  })

  it('sets a river along its own course, reading left to right', () => {
    for (const l of labels.filter(l => l.name.kind === 'river')) {
      expect(l.glyphs.map(g => g.text).join('')).toBe(l.name.name.replaceAll(' ', ''))
      expect(l.glyphs.at(-1)!.x - l.glyphs[0].x, l.name.name).toBeGreaterThan(-l.size * 4)
      for (const g of l.glyphs) {
        const at = { x: g.x / scale - project({ x: 0, z: 0 }).x / scale, z: g.y / scale - project({ x: 0, z: 0 }).y / scale }
        expect(away(l.name, at.x, at.z) * scale, l.name.name).toBeLessThan(l.size * 2.5)
      }
    }
  })

  it('prints fewer names, and the greater ones, on a sheet folded small', () => {
    const small = 0.4
    const folded = layLabels(names, {
      ...sheet, scale: scale * small, taken: [],
      project: p => ({ x: project(p).x * small, y: project(p).y * small }),
      left: margin * small, right: (width - margin) * small, top: top * small, bottom: bottom * small,
    })
    expect(folded.length).toBeGreaterThan(0)
    expect(folded.length).toBeLessThan(labels.length / 2)
  })
})
