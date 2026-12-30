import { expect, it } from 'vitest'
import { region } from '../worldsim'
import { shorelines, trace } from './shorelines'

const n = 40
/** Water where `wet` says so, one step in or out. */
const land = (wet: (c: number, r: number) => boolean) => Float32Array.from({ length: n * n }, (_, i) => wet(i % n, Math.floor(i / n)) ? -1 : 1)
const area = (line: Float32Array) => {
  let sum = 0
  for (let i = 0; i < line.length; i += 2) {
    const j = (i + 2) % line.length
    sum += line[i] * line[j + 1] - line[j] * line[i + 1]
  }
  return sum / 2
}

it('keeps a creek one node wide in one piece as it runs across the lattice', () => {
  const lines = trace(land((c, r) => c === r && c > 4 && c < 35), n)
  expect(lines).toHaveLength(1)
  const xs = lines[0].filter((_, i) => !(i % 2))
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(28)
})

it('turns the other way round an island than round the water about it', () => {
  const lines = trace(land((c, r) => Math.hypot(c - 20, r - 20) < 14 && Math.hypot(c - 20, r - 20) > 5), n)
  const [island, lake] = lines.map(area).sort((a, b) => Math.abs(a) - Math.abs(b))
  expect(Math.sign(island)).toBe(-Math.sign(lake))
  expect(Math.abs(lake)).toBeGreaterThan(Math.PI * 12.5 ** 2)
})

it('draws the greater rivers alone from further off', () => {
  const length = (lines: Float32Array[]) => lines.reduce((sum, l) => sum + l.length, 0)
  const all = length(shorelines(region!, 1.2)), main = length(shorelines(region!, 18))
  expect(main).toBeGreaterThan(500)
  expect(all).toBeGreaterThan(main * 1.2)
  expect(all).toBeLessThan(600000)
}, 60000)
