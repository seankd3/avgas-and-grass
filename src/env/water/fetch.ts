import type { Chart } from '../../worldsim'

// How far the wind has run over open water, for eight headings. The first
// heading blows toward +x and each next one turns 45 degrees toward +z.
const headings = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const
const runs = new WeakMap<Chart, Uint16Array[]>()

export const wet = (chart: Chart, i: number) => chart.lake[i] > 0 || chart.height[i] < 0

/** Water cells in a row upwind of each cell of the map, itself included. */
function upwind(chart: Chart, [dx, dz]: readonly [number, number]) {
  const { cols, rows } = chart
  const run = new Uint16Array(cols * rows)
  // Walk downwind, so the neighbour upwind is always done. The edge of the
  // map counts as a shore.
  for (let j = 0; j < rows; j++) {
    const z = dz < 0 ? rows - 1 - j : j
    for (let i = 0; i < cols; i++) {
      const x = dx < 0 ? cols - 1 - i : i, at = z * cols + x
      if (!wet(chart, at)) continue
      const u = x - dx, v = z - dz
      run[at] = 1 + (u < 0 || u >= cols || v < 0 || v >= rows ? 0 : run[v * cols + u])
    }
  }
  return run
}

/**
 * Open water behind each cell for one wind, in metres. Waves arrive from a
 * fan either side of the wind, so a narrow inlet stays sheltered even when
 * the wind blows along it.
 */
export function openWater(chart: Chart, angle: number, cell: number) {
  let all = runs.get(chart)
  // Walk all eight at once, while the world loads.
  if (!all) runs.set(chart, all = headings.map(h => upwind(chart, h)))
  const known = all
  const fan = headings.flatMap(([dx, dz], i) => {
    const along = Math.cos(angle - i * Math.PI / 4)
    // The squares of the cosines within reach always add up to two.
    return along > 1e-6 ? [{ run: known[i], weight: along * along * cell * Math.hypot(dx, dz) / 2 }] : []
  })
  return (i: number) => {
    let sum = 0
    for (const f of fan) sum += f.weight * f.run[i]
    return sum
  }
}
