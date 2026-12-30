import { layers, plot, stride } from '../env/flora/scrubPlots'

/**
 * Whether a shrub as high as the dog stands at a place: birch, alder or devil's club, from the same
 * lists that are drawn. Only the closest layer has its plants one by one.
 */
export function thickets() {
  const [near] = layers, { pitch } = near, known = new Map<string, number[]>()
  // Middle and reach of the stems of each. The leaves about them only brush its sides.
  function stand(i: number, j: number) {
    const key = i + ',' + j
    let tall = known.get(key)
    if (!tall) {
      const { plants } = plot(i, j, near)
      tall = []
      for (let k = 0; k < plants.length; k += stride) if (plants[k + 4] > 0.55) tall.push(plants[k], plants[k + 2], 0.36 * plants[k + 3] + 0.15)
      if (known.size > 24) known.clear()
      known.set(key, tall)
    }
    return tall
  }
  return (x: number, z: number) => {
    // One of a plot's own shrubs can lean over its edge.
    for (let u = Math.floor((x - 0.6) / pitch); u <= Math.floor((x + 0.6) / pitch); u++) for (let v = Math.floor((z - 0.6) / pitch); v <= Math.floor((z + 0.6) / pitch); v++) {
      const tall = stand(u, v)
      for (let k = 0; k < tall.length; k += 3) if (Math.hypot(x - tall[k], z - tall[k + 1]) < tall[k + 2]) return true
    }
    return false
  }
}
