import { afterEach, expect, it } from 'vitest'
import { screen, worthDrawing } from './detail'

afterEach(() => void (screen.pixelsPerMetre = 743))

it('drops a thing at about a pixel, later on a finer screen or through the binoculars', () => {
  const limit = () => {
    let d = 1
    while (worthDrawing(true, 0.36, d)) d++
    return d
  }
  const plain = limit()
  expect(plain).toBeGreaterThan(270)
  expect(plain).toBeLessThan(330)
  screen.pixelsPerMetre *= 2
  expect(limit()).toBeGreaterThan(1.9 * plain)
})

it('does not flicker for someone walking back and forth over the line', () => {
  let shown = true, changes = 0
  for (let i = 0; i < 2000; i++) {
    const next = worthDrawing(shown, 0.36, 267 + 25 * Math.sin(i / 20))
    if (next !== shown) changes++
    shown = next
  }
  expect(changes).toBeLessThanOrEqual(1)
})
