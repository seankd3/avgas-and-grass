import { expect, it } from 'vitest'
import { strips } from '../land'
import { bottom, margin, projection, runwayHeadings, top, width } from './course'
import { labelBox, placeFields } from './fieldLabels'

it('prints every strip on the chart without covering a mark or another name', () => {
  const { project } = projection(strips)
  const marks = strips.map(s => ({ ...project(s), span: Math.min(450, Math.max(s.name.length * 32, (runwayHeadings(s).length + 6) * 21)) }))
  const labels = placeFields(marks, [], { left: margin, right: width - margin, top, bottom }).map(labelBox)
  const apart = (a: typeof labels[0], b: typeof labels[0]) => Math.abs(a.x - b.x) >= a.halfWidth + b.halfWidth || Math.abs(a.y - b.y) >= a.halfHeight + b.halfHeight
  labels.forEach((a, i) => {
    expect(a.x - a.halfWidth, strips[i].name).toBeGreaterThan(margin)
    expect(a.x + a.halfWidth, strips[i].name).toBeLessThan(width - margin)
    for (const [k, m] of marks.entries()) expect(apart(a, { x: m.x, y: m.y, halfWidth: 29, halfHeight: 29 }), `${strips[i].name} over ${strips[k].name}'s mark`).toBe(true)
    labels.slice(i + 1).forEach((b, k) => expect(apart(a, b), `${strips[i].name}, ${strips[i + 1 + k].name}`).toBe(true))
  })
})
