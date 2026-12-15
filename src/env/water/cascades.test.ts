import { expect, it } from 'vitest'
import { altitude, headwaters } from '../../land'
import { cascadeGeometry, fallForm } from './cascades'

const falls = headwaters.filter((source) => source.rise > 0)
const columns = 19

it('gives the headwaters both a rope over a notch and a broad cataract', () => {
  const forms = falls.map(fallForm)
  expect(forms.some((f) => f.rope)).toBe(true)
  expect(forms.some((f) => !f.rope)).toBe(true)
})

it.each(falls.map((source) => [source.kind, source.x, source] as const))(
  'keeps the %s at x %d attached from feeder to pool',
  (_kind, _x, source) => {
    const form = fallForm(source)
    const geometry = cascadeGeometry(source)
    const position = geometry.getAttribute('position')
    const uv = geometry.getAttribute('uv')
    const span = geometry.getAttribute('span')
    // The same 18-column surface: 65 stream rows and 44 falling rows.
    expect(position.count).toBe(columns * 109)
    const rows = position.count / columns
    const at = (row: number) => row * columns + 9
    const crest = 64
    // The feeder meets the crest at the lip's width without a step.
    expect(span.getX(at(crest))).toBeCloseTo(form.lip, 5)
    expect(Math.abs(span.getX(at(crest + 1)) - span.getX(at(crest)))).toBeLessThan(0.5)
    if (form.rope) {
      // Quiet water gathers above the notch, pinches into it, then frays.
      expect(span.getX(at(crest - 8))).toBeGreaterThan(span.getX(at(crest)) * 1.5)
      expect(span.getX(at(rows - 1))).toBeGreaterThan(span.getX(at(crest)) * 3)
    } else {
      expect(form.lip).toBeGreaterThan(12)
      expect(span.getX(at(rows - 1))).toBeLessThan(form.lip * 1.5)
    }
    // Free fall: each step in time drops further than the one before.
    let step = 0
    for (let row = crest + 1; row < rows; row++) {
      const next = uv.getY(at(row)) - uv.getY(at(row - 1))
      expect(next).toBeGreaterThan(step)
      step = next
    }
    // Water never passes under the rock and ends at or below the pool.
    for (let i = crest * columns; i < position.count; i++) {
      const bed = altitude(position.getX(i), position.getZ(i))
      expect(position.getY(i)).toBeGreaterThanOrEqual(Math.min(bed + 0.6, form.height))
    }
    for (let j = 0; j < columns; j++) expect(position.getY((rows - 1) * columns + j)).toBeLessThanOrEqual(0)
    geometry.dispose()
  },
)
