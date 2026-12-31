import { nursery } from '../env/flora/nursery'
import { layers, plot, shapes, stride, type Plot } from '../env/flora/scrubPlots'

/**
 * Whether a shrub as high as the dog stands at a place: birch, alder or devil's club, from the same
 * lists that are drawn. Only the closest layer has its plants one by one. They are laid out by the
 * worker that grows them, and until its answer comes the ground counts as open.
 */
export function thickets() {
  const [{ pitch, reach }] = layers, known = new Map<string, { plot: Plot; from?: Float32Array; tall: number[] }>()
  let beds: ReturnType<typeof nursery<Plot>> | undefined
  // Middle and reach of the stems of each. The leaves about them only brush its sides.
  function stand(i: number, j: number) {
    beds ??= nursery<Plot>('scrub', (i, j) => plot(i, j, layers[0]), () => ({ plants: new Float32Array(), ends: new Uint32Array(shapes.length + 1), low: 0, high: 0 }), {
      pitch: () => pitch, reach: () => reach, lost: () => known.clear(),
    })
    const key = i + ',' + j
    let here = known.get(key)
    if (!here || beds.stale(here.plot)) {
      if (known.size > 24) known.clear()
      known.set(key, (here = { plot: beds.lay(i, j, 0), tall: [] }))
    }
    const { plants } = here.plot
    if (here.from !== plants) {
      here.from = plants
      here.tall = []
      for (let k = 0; k < plants.length; k += stride) if (plants[k + 4] > 0.55) here.tall.push(plants[k], plants[k + 2], 0.36 * plants[k + 3] + 0.15)
    }
    return here.tall
  }
  return {
    at(x: number, z: number) {
      // One of a plot's own shrubs can lean over its edge.
      for (let u = Math.floor((x - 0.6) / pitch); u <= Math.floor((x + 0.6) / pitch); u++) for (let v = Math.floor((z - 0.6) / pitch); v <= Math.floor((z + 0.6) / pitch); v++) {
        const tall = stand(u, v)
        for (let k = 0; k < tall.length; k += 3) if (Math.hypot(x - tall[k], z - tall[k + 1]) < tall[k + 2]) return true
      }
      return false
    },
    close: () => beds?.close(),
  }
}
