import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, headwaters } from '../../land'
import { smooth } from '../../math'
import { cascadeGeometry, cascades, fallForm } from './cascades'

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

it('keeps gaps in the glacier sheets when distant noise averages to grey and fades both edges', () => {
  const scene = new T.Scene()
  cascades(scene, new T.Texture(), { value: 0 })
  const sheets = scene.children.filter((m): m is T.Mesh<T.BufferGeometry, T.ShaderMaterial> =>
    m instanceof T.Mesh && m.geometry.hasAttribute('curtain') && !m.material.uniforms.form.value.x)
  expect(sheets).toHaveLength(2)
  for (const { geometry, material } of sheets) {
    const profile = geometry.getAttribute('curtain')
    const middle = Array.from({ length: columns }, (_, i) => profile.getX(86 * columns + i))
    expect(middle.filter((v, i) => v < .1 && middle[i - 1] >= .1)).toHaveLength(3)
    expect(Math.max(...middle)).toBe(1)
    expect(profile.getY(64 * columns)).toBe(0)
    expect(profile.getY(108 * columns)).toBe(1)
    const body = material.fragmentShader.match(/float veilEdge\([^)]*\)\{([^}]+)\}/)![1]
    const edge = new Function('smoothstep', 'max', 'side', 'streak', 'grain', 'fall', body.replace('float ', 'const '))
    for (const noise of [0, .5, 1]) {
      expect(edge(smooth, Math.max, 1, noise, noise, 1)).toBe(0)
      expect(edge(smooth, Math.max, 0, noise, noise, 1)).toBe(1)
    }
    const feather = edge(smooth, Math.max, .75, .5, .5, .5)
    expect(feather).toBeGreaterThan(0)
    expect(feather).toBeLessThan(1)
    expect(edge(smooth, Math.max, .75, .7, .5, .5)).toBeLessThan(feather)
  }
})
