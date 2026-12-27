import { expect, it } from 'vitest'
import { bank, ice, strips, surveyAltitude as height } from '../src/land'

it('leaves the mountains about a field whole, beyond the banks of its own cut', () => {
  for (const s of strips.slice(0, 11)) {
    let steep = 0, ruled = 0
    for (let x = s.x - 2100; x <= s.x + 2100; x += 60) for (let z = s.z - 2100; z <= s.z + 2100; z += 60) {
      if (Math.hypot(x - s.x, z - s.z) < 700 || bank(x, z) < 40 || ice(x, z) > 0) continue
      const y = height(x, z), w = height(x - 80, z), e = height(x + 80, z), n = height(x, z - 80), t = height(x, z + 80)
      if (Math.hypot(e - w, t - n) / 160 < 0.2) continue
      steep++
      // No slope the rivers made runs dead straight both ways.
      if (Math.abs(e + w - 2 * y) < 0.4 && Math.abs(n + t - 2 * y) < 0.4) ruled++
    }
    expect(ruled, `${s.name}: ${ruled} of ${steep} places`).toBeLessThan(5 + 0.02 * steep)
  }
})
