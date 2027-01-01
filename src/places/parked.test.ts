import { expect, it } from 'vitest'
import { planeOf } from './parked'

it('joins each tail wheel to its airplane', () => {
  for (const kind of ['yellow', 'white', 'wagon', 'bare'] as const) {
    // Every height the shell fills under the tail, a hand's width across, from the tyre up to the hull.
    const { shell } = planeOf(kind), p = shell.attributes.position, index = shell.index!, spans: [number, number][] = []
    for (let i = 0; i < index.count; i += 3) {
      const face = [0, 1, 2].map(k => index.getX(i + k))
      if (face.every(v => p.getX(v) < -4.4 && Math.abs(p.getZ(v)) < 0.2)) {
        const ys = face.map(v => p.getY(v))
        spans.push([Math.min(...ys), Math.max(...ys)])
      }
    }
    let top = Math.min(...spans.map(s => s[0]))
    expect(top, kind).toBeLessThan(0.05)
    for (const [low, high] of spans.sort((a, b) => a[0] - b[0])) {
      expect(low, kind).toBeLessThan(top + 0.02)
      top = Math.max(top, high)
    }
    expect(top, kind).toBeGreaterThan(1)
  }
})
