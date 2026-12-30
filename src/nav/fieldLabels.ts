import type { Box } from '../names/labels'

export interface FieldLabel { x: number; y: number; size: number; align: 'left' | 'right' | 'center'; span: number; away: boolean }
/** Half the height of a name with its elevation and headings under it, at full size. */
const tall = 44

/** The room a name takes on the sheet. */
export const labelBox = (l: FieldLabel): Box => ({
  x: l.x + (l.align === 'left' ? 0.5 : l.align === 'right' ? -0.5 : 0) * l.span * l.size, y: l.y,
  halfWidth: l.span * l.size / 2, halfHeight: tall * l.size,
})

/**
 * Where to print each field's name beside its mark, so that no name covers a mark or another name.
 * It tries both sides, above and below and further off, then smaller type.
 */
export function placeFields(marks: readonly { x: number; y: number; span: number }[], taken: readonly Box[],
  frame: { left: number; right: number; top: number; bottom: number }): FieldLabel[] {
  const symbols = [...marks.map(m => ({ x: m.x, y: m.y, halfWidth: 37, halfHeight: 38 })), ...taken]
  const shared = (a: Box, b: Box) => Math.max(0, a.halfWidth + b.halfWidth + 7 - Math.abs(a.x - b.x)) *
    Math.max(0, a.halfHeight + b.halfHeight + 3 - Math.abs(a.y - b.y))
  const placed: (FieldLabel | undefined)[] = marks.map(() => undefined)
  function best(i: number) {
    const { x, y, span } = marks[i], inward = x < (frame.left + frame.right) / 2 ? 1 : -1
    let least = Infinity, found: FieldLabel | undefined
    for (const size of [1, 0.88, 0.76, 0.66]) for (const way of [inward, -inward, 0]) {
      for (const off of way ? [0, -28, 28, -56, 56, -84, 84, -112, 112, -140, 140] : [-1, 1].map(k => k * (44 + tall * size)))  {
        const label: FieldLabel = {
          x: x + 45 * way, y: y + off, size, span, align: way > 0 ? 'left' : way ? 'right' : 'center', away: !!way && Math.abs(off) > 60,
        }
        const b = labelBox(label)
        const outside = Math.max(0, frame.left + 8 - b.x + b.halfWidth) + Math.max(0, b.x + b.halfWidth - frame.right + 8) +
          Math.max(0, frame.top + 8 - b.y + b.halfHeight) + Math.max(0, b.y + b.halfHeight - frame.bottom + 8)
        let cost = outside * 4000 + (1 - size) * 260 + Math.abs(way ? off : 60) * 0.6 + (way === -inward ? 8 : 0)
        for (const s of symbols) cost += shared(b, s) * 20
        for (const [k, other] of placed.entries()) if (other && k !== i) cost += shared(b, labelBox(other)) * 20
        if (cost < least) [least, found] = [cost, label]
      }
    }
    return found!
  }
  // A name set early may have taken the only room a later one had, so go round again.
  for (let pass = 0; pass < 5; pass++) marks.forEach((_, i) => { placed[i] = best(i) })
  return placed as FieldLabel[]
}
