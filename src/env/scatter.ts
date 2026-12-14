import { noise, random } from '../land'

// Two shears preserve area but bend the jittered rows independently. Evaluate
// the guard cells too, then assign each displaced root to one half-open plot.
// A neighbouring plot gets the same roots even when streamed in reverse order.
export function scatter(
  left: number,
  top: number,
  right: number,
  bottom: number,
  step: number,
  visit: (x: number, z: number) => void,
) {
  for (let i = Math.floor(left / step) - 1; i <= Math.ceil(right / step); i++) {
    for (let j = Math.floor(top / step) - 1; j <= Math.ceil(bottom / step); j++) {
      const rng = random(Math.imul(i, 174337) ^ Math.imul(j, 751813) ^ 92)
      const v = j + 0.14 + rng() * 0.72
      const u = i + 0.14 + rng() * 0.72 + (noise(v / 3, 77) - 0.5) * 2
      const x = u * step
      if (x < left || x >= right) continue
      const z = (v + (noise(u / 3, 34) - 0.5) * 2) * step
      if (z >= top && z < bottom) visit(x, z)
    }
  }
}
