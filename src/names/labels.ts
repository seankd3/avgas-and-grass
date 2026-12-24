import type { Kind, Point } from './features'
import type { Name } from './names'

export type Style = 'water' | 'ice' | 'land' | 'range'
/** A run of type, or one letter of a bent name, about its middle. */
export interface Glyph { text: string; x: number; y: number; angle: number; halfWidth: number; halfHeight: number }
export interface Label {
  name: Name
  style: Style
  size: number
  glyphs: Glyph[]
  symbol?: { kind: 'peak' | 'pass'; x: number; y: number }
}
export interface Box { x: number; y: number; halfWidth: number; halfHeight: number }
export interface Sheet {
  project: (p: Point) => { x: number; y: number }
  /** Print units to the metre. */
  scale: number
  left: number
  right: number
  top: number
  bottom: number
  /** Symbols and type already on the sheet. */
  taken: readonly Box[]
  /** Names already on the sheet, for something in the same place. */
  printed: readonly string[]
  measure: (text: string, style: Style, size: number) => number
}

const styles: Record<Kind, Style> = {
  river: 'water', lake: 'water', bay: 'water', island: 'land', glacier: 'ice', pass: 'land', peak: 'land', range: 'range',
}
const grain = 4

/**
 * Set the names on the sheet the way a map maker does: rivers along their course, ranges spread
 * out over their hills, the rest beside their mark. The most important go first, a name that
 * finds no room is left off, and a sheet with less paper gets fewer.
 */
export function layLabels(names: readonly Name[], sheet: Sheet): Label[] {
  const { left, right, top, bottom, scale, measure } = sheet
  const cols = Math.ceil((right - left) / grain), rows = Math.ceil((bottom - top) / grain)
  const inked = new Uint8Array(cols * rows)
  function over(b: Box, visit: (i: number) => boolean | void) {
    const c0 = Math.floor((b.x - b.halfWidth - left) / grain), c1 = Math.floor((b.x + b.halfWidth - left) / grain)
    const r0 = Math.floor((b.y - b.halfHeight - top) / grain), r1 = Math.floor((b.y + b.halfHeight - top) / grain)
    for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(cols - 1, c1); c++)
      if (visit(r * cols + c)) return true
    return false
  }
  const ink = (b: Box) => { over(b, i => { inked[i] = 1 }) }
  const inside = (x: number, y: number, edge: number) => x - edge > left && x + edge < right && y - edge > top && y + edge < bottom
  const room = (b: Box) => b.x - b.halfWidth > left + 6 && b.x + b.halfWidth < right - 6 && b.y - b.halfHeight > top + 6 &&
    b.y + b.halfHeight < bottom - 6 && !over(b, i => inked[i] > 0)
  for (const b of sheet.taken) ink(b)

  /** Letter by letter along a path, `lift` to its left, or undefined where it would bend too hard. */
  function along(path: { x: number; y: number }[], text: string, style: Style, size: number, start: number, gap: number, lift: number) {
    const glyphs: Glyph[] = []
    let s = start, k = 0, walked = 0, last: number | undefined, bend = 0
    for (const letter of text) {
      const half = measure(letter, style, size) / 2
      s += half
      while (k < path.length - 2 && walked + Math.hypot(path[k + 1].x - path[k].x, path[k + 1].y - path[k].y) < s) {
        walked += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].y - path[k].y)
        k++
      }
      const a = path[k], b = path[k + 1], length = Math.hypot(b.x - a.x, b.y - a.y) || 1, t = (s - walked) / length
      if (t > 1.01) return
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const turn = last === undefined ? 0 : Math.abs(Math.atan2(Math.sin(angle - last), Math.cos(angle - last)))
      if (turn > 0.45 || Math.abs(angle) > 1.75) return
      last = angle
      bend += turn
      if (letter !== ' ') {
        const wide = Math.abs(Math.cos(angle)) * half + Math.abs(Math.sin(angle)) * size * 0.4
        const tall = Math.abs(Math.sin(angle)) * half + Math.abs(Math.cos(angle)) * size * 0.4
        glyphs.push({ text: letter, x: a.x + (b.x - a.x) * t + Math.sin(angle) * lift, y: a.y + (b.y - a.y) * t - Math.cos(angle) * lift, angle, halfWidth: wide, halfHeight: tall })
      }
      s += half + gap
    }
    return { glyphs, bend }
  }

  function river(name: Name, style: Style, size: number): Glyph[] | undefined {
    let path = name.shape.map(sheet.project)
    // A valley's course, without every bend in it.
    for (let pass = 0; pass < 28; pass++)
      path = path.map((p, i) => i && i < path.length - 1 ? { x: (path[i - 1].x + 2 * p.x + path[i + 1].x) / 4, y: (path[i - 1].y + 2 * p.y + path[i + 1].y) / 4 } : p)
    const long = path.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : 0, 0)
    const gap = size * 0.06, wide = measure(name.name, style, size) + gap * name.name.length
    let best: Glyph[] | undefined, cost = Infinity
    for (const course of [path, [...path].reverse()])
      for (let start = 0; start + wide < long; start += 14)
        for (const lift of [size * 0.75, -size * 0.75]) {
          const set = along(course, name.name, style, size, start, gap, lift)
          if (!set) continue
          const worth = set.bend + Math.abs(start + wide / 2 - long / 2) / long + (lift < 0 ? 0.1 : 0) + Math.abs(set.glyphs[0].angle) * 0.3
          if (worth < cost && set.glyphs.every(room)) [best, cost] = [set.glyphs, worth]
        }
    return best
  }

  function range(name: Name, style: Style, size: number): Glyph[] | undefined {
    let ends = [name.shape[0], name.shape.at(-1)!].map(sheet.project).sort((a, b) => a.x - b.x)
    const text = name.name.toUpperCase(), wide = measure(text, style, size)
    const middle = { x: (ends[0].x + ends[1].x) / 2, y: (ends[0].y + ends[1].y) / 2 }
    // Type that stands on end is hard to read, so a range that runs north is set on a slant.
    const lean = Math.max(-0.7, Math.min(0.7, Math.atan2(ends[1].y - ends[0].y, ends[1].x - ends[0].x)))
    for (const spread of [2, 1.6, 1.25]) for (const angle of [lean, lean / 2, 0]) for (const aside of [0, 40, -40, 80, -80, 130, -130]) {
      const half = wide * spread / 2 + size, mx = middle.x - Math.sin(angle) * aside, my = middle.y + Math.cos(angle) * aside
      if (!inside(mx, my, 0)) continue
      ends = [-1, 1].map(k => ({ x: mx + k * half * Math.cos(angle), y: my + k * half * Math.sin(angle) }))
      const set = along(ends, text, style, size, size, wide * (spread - 1) / text.length, 0)
      if (set?.glyphs.every(room)) return set.glyphs
    }
  }

  function beside(name: Name, style: Style, size: number): Label | undefined {
    const { x, y } = sheet.project(name), mark = name.kind === 'peak' || name.kind === 'pass' ? name.kind : undefined
    if (!inside(x, y, 12)) return
    const box = { x, y, halfWidth: 9, halfHeight: 9 }
    if (mark && !room(box)) return
    const halfWidth = measure(name.name, style, size) / 2 + 2, halfHeight = size * 0.5
    const reach = mark ? 14 : Math.min(50, Math.sqrt(name.size * 1e6) * scale * 0.5)
    const spots: [number, number][] = [
      [reach + halfWidth, 0], [-reach - halfWidth, 0], [0, -reach - halfHeight], [0, reach + halfHeight],
      [reach * 0.7 + halfWidth, -halfHeight - 5], [reach * 0.7 + halfWidth, halfHeight + 5],
      [-reach * 0.7 - halfWidth, -halfHeight - 5], [-reach * 0.7 - halfWidth, halfHeight + 5],
    ]
    // Water wide enough to hold its own name does.
    if (!mark) spots.unshift([0, 0])
    for (const [dx, dy] of spots) {
      const glyph = { text: name.name, x: x + dx, y: y + dy, angle: 0, halfWidth, halfHeight }
      if (!room(glyph) || (!dx && !dy && Math.sqrt(name.size * 1e6) * scale < halfWidth * 1.6)) continue
      return { name, style, size, glyphs: [glyph], symbol: mark && { kind: mark, x, y } }
    }
  }

  const most = (right - left) * (bottom - top) / 38000
  const out: Label[] = [], used = new Set(sheet.printed)
  // A name that must follow its course has the fewest places to go, so it is set before the rest.
  const turn = (n: Name) => n.kind === 'range' ? 0 : n.line ? 1 : 2
  const ordered = [...names].sort((a, b) => turn(a) - turn(b))
  for (const name of ordered) {
    if (out.length >= most) break
    if (used.has(name.name) || (name.line && out.length >= most / 2)) continue
    const style = styles[name.kind], size = Math.round(name.kind === 'range' ? 27 : 21 + 9 * name.rank)
    const glyphs = name.kind === 'range' ? range(name, style, size) : name.line ? river(name, style, size) : undefined
    const label = glyphs ? { name, style, size, glyphs } : name.line ? undefined : beside(name, style, size)
    if (!label) continue
    used.add(name.name)
    for (const g of label.glyphs) ink({ ...g, halfWidth: g.halfWidth + 3, halfHeight: g.halfHeight + 3 })
    if (label.symbol) ink({ ...label.symbol, halfWidth: 10, halfHeight: 10 })
    out.push(label)
  }
  return out
}
