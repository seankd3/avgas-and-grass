// Letter widths of the game's own typefaces, read from the font files it ships, for layout tests
// that run without a browser.
// @ts-ignore Node typings are omitted from the browser project.
import { readFileSync } from 'node:fs'
// @ts-ignore Node typings are omitted from the browser project.
import { inflateSync } from 'node:zlib'

/** The width of a line of text in ems. */
export function typeface(file: string) {
  const bytes: Uint8Array = readFileSync('node_modules/@fontsource/' + file)
  const woff = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tables = new Map<string, DataView>()
  for (let i = 0; i < woff.getUint16(12); i++) {
    const at = 44 + i * 20
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4))
    const [start, packed, size] = [4, 8, 12].map((o) => woff.getUint32(at + o))
    const raw = bytes.subarray(start, start + packed)
    const data: Uint8Array = packed < size ? inflateSync(raw) : raw
    tables.set(tag, new DataView(data.buffer, data.byteOffset, data.byteLength))
  }
  const em = tables.get('head')!.getUint16(18), metrics = tables.get('hhea')!.getUint16(34)
  const hmtx = tables.get('hmtx')!, cmap = tables.get('cmap')!
  const widths = new Map<number, number>()
  for (let i = 0; i < cmap.getUint16(2); i++) {
    const at = cmap.getUint32(8 + i * 8)
    if (cmap.getUint16(at) !== 4) continue
    const n = cmap.getUint16(at + 6), ends = at + 14, starts = ends + n + 2, deltas = starts + n, offsets = deltas + n
    for (let s = 0; s < n; s += 2)
      for (let c = cmap.getUint16(starts + s); c <= cmap.getUint16(ends + s) && c < 0xffff; c++) {
        const offset = cmap.getUint16(offsets + s)
        const g = offset ? cmap.getUint16(offsets + s + offset + 2 * (c - cmap.getUint16(starts + s))) : c
        const glyph = (g + cmap.getUint16(deltas + s)) & 0xffff
        widths.set(c, hmtx.getUint16(4 * Math.min(glyph, metrics - 1)) / em)
      }
  }
  // A letter from a fallback face, an arrow say, is taken as a full em.
  return (text: string) => [...text].reduce((sum, c) => sum + (widths.get(c.codePointAt(0)!) ?? 1), 0)
}
