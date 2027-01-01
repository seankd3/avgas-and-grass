import { plotCache } from '../../render/plots'
import { landAt, region } from '../../worldsim'

/**
 * Plots of `size` metres that wait for their land. Put down far from home, the
 * eye arrives before the detailed land does. A plot laid out by then holds no
 * plants, so lay it out again once other land is held, or once it is `stale`.
 */
export function landPlots<T>(size: number, radius: number, build: (x: number, z: number) => T, budget = Infinity, stale?: (value: T) => boolean) {
  const lay = (i: number, j: number) =>
    ({ i, j, value: build(i, j), without: landAt((i + .5) * size, (j + .5) * size) ? undefined : region })
  const plots = plotCache(radius, lay, budget)
  return (x: number, z: number, visit: (value: T, i: number, j: number) => void) => {
    let left = budget, whole = true
    const complete = plots(x, z, plot => {
      if (plot.without && plot.without !== region || stale?.(plot.value)) {
        if (left-- > 0) Object.assign(plot, lay(plot.i, plot.j))
        else whole = false
      }
      visit(plot.value, plot.i, plot.j)
    })
    return complete && whole
  }
}
