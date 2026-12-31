import { expect, it } from 'vitest'
import { bank, strips, surveyAltitude as height } from '../src/land'

it('leaves the mountains about a field whole, beyond the banks of its own cut', () => {
  const step = 60, reach = 35, side = 2 * reach + 1
  for (const s of strips.slice(0, 11)) {
    let steep = 0, ruled = 0, worst = 0, where = ''
    const flat = new Uint8Array(side * side)
    for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
      const x = s.x + (i - reach) * step, z = s.z + (j - reach) * step
      if (Math.hypot(x - s.x, z - s.z) < 700 || bank(x, z) < 40) continue
      const y = height(x, z), w = height(x - 80, z), e = height(x + 80, z), n = height(x, z - 80), t = height(x, z + 80)
      if (Math.hypot(e - w, t - n) / 160 < 0.2) continue
      steep++
      // No slope the rivers made runs dead straight both ways.
      if (Math.abs(e + w - 2 * y) < 0.4 && Math.abs(n + t - 2 * y) < 0.4) ruled++, flat[i * side + j] = 1
    }
    expect(ruled, `${s.name}: ${ruled} of ${steep} places`).toBeLessThan(5 + 0.02 * steep)
    // Nor does a single patch of one hide in a wide country.
    for (let i = 0; i + 5 <= side; i++) for (let j = 0; j + 5 <= side; j++) {
      let sum = 0
      for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) sum += flat[(i + a) * side + j + b]
      if (sum > worst) worst = sum, where = `${s.x + (i + 2 - reach) * step}, ${s.z + (j + 2 - reach) * step}`
    }
    expect(worst, `${s.name}: a ruled slope about ${where}`).toBeLessThan(10)
  }
})
