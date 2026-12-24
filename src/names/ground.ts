import survey from '../survey.json'
import type { Chart, Region } from '../worldsim'
import { coverWidth, surveyStep, surveyWidth } from '../worldsim'

/** The whole map on one lattice, with the water of the close survey laid into it. */
export interface Ground {
  cols: number
  rows: number
  cell: number
  west: number
  north: number
  /** Metres above the sea. */
  height: Float32Array
  /** 1 where the cell is mostly lake. */
  lake: Uint8Array
  /** 1 on a glacier. */
  ice: Uint8Array
  /** Forest, 0 to 255. */
  canopy: Uint8Array
}

/**
 * The map at 200 m has no lakes inside the close survey, and its rivers can stray from the ones
 * the player sees there. Take both from the survey: a cell with a channel sinks to its water.
 */
export function groundOf(chart: Chart, region?: Region): Ground {
  const { cols, rows } = chart, { cell, west, north } = survey.map
  const height = chart.height.slice()
  const lake = chart.lake.map(depth => +(depth > 0))
  const ice = chart.ice.map(cover => +(cover > 127))
  if (region) {
    const reach = (surveyWidth - 1) * surveyStep / 2, n = cell / surveyStep
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const left = (west + col * cell + reach) / surveyStep, up = (north + row * cell + reach) / surveyStep
      if (left < 0 || up < 0 || left + n >= surveyWidth || up + n >= surveyWidth) continue
      let still = 0, sea = 0, level = Infinity, most = 0
      for (let b = Math.ceil(up); b < up + n; b += 2) for (let a = Math.ceil(left); a < left + n; a += 2) {
        const i = b * surveyWidth + a, code = region.water[i]
        if (!code) continue
        if (code === 255) sea++
        else if (code <= 220) still++
        else {
          const area = region.flow[Math.min(coverWidth - 1, b + 1 >> 1) * coverWidth + Math.min(coverWidth - 1, a + 1 >> 1)] >> 3
          if (area < most) continue
          if (area > most) level = Infinity
          most = area
          level = Math.min(level, region.head[i] * 0.1)
        }
      }
      const i = row * cols + col, all = (n / 2) ** 2
      if (still > all / 4) lake[i] = 1
      if (level < Infinity && sea < all / 2) height[i] = Math.max(0.1, level)
    }
  }
  return { cols, rows, cell, west, north, height, lake, ice, canopy: chart.canopy }
}
