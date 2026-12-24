/**
 * Hands out stretches of one long buffer. Free stretches stay sorted and never
 * touch: giving one back joins it to its neighbours. The tightest fit wins,
 * which keeps the long stretches whole for large chunks.
 */
export function offsetAllocator(capacity: number) {
  const starts = capacity > 0 ? [0] : [], sizes = capacity > 0 ? [capacity] : []
  let free = capacity
  return {
    capacity,
    get free() { return free },
    /** Where `size` elements now live, or -1 when no stretch is long enough. */
    take(size: number) {
      let best = -1
      for (let i = 0; i < sizes.length; i++)
        if (sizes[i] >= size && (best < 0 || sizes[i] < sizes[best])) best = i
      if (best < 0) return -1
      const at = starts[best]
      free -= size
      starts[best] += size
      sizes[best] -= size
      if (!sizes[best]) {
        starts.splice(best, 1)
        sizes.splice(best, 1)
      }
      return at
    },
    give(at: number, size: number) {
      let lo = 0, hi = starts.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (starts[mid] < at) lo = mid + 1
        else hi = mid
      }
      if (at < 0 || at + size > capacity || (lo && starts[lo - 1] + sizes[lo - 1] > at) || (lo < starts.length && at + size > starts[lo]))
        throw Error(`${at}+${size} is already free`)
      free += size
      const before = lo > 0 && starts[lo - 1] + sizes[lo - 1] === at
      const after = lo < starts.length && at + size === starts[lo]
      if (before && after) {
        sizes[lo - 1] += size + sizes[lo]
        starts.splice(lo, 1)
        sizes.splice(lo, 1)
      } else if (before) sizes[lo - 1] += size
      else if (after) {
        starts[lo] = at
        sizes[lo] += size
      } else {
        starts.splice(lo, 0, at)
        sizes.splice(lo, 0, size)
      }
    },
  }
}
