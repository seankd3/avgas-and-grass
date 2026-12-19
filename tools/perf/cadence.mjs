// rAF timestamps mark opportunities to draw, not confirmed panel scan-outs.
// Count the elapsed refresh periods between draws, including long stalls.
export function cadence(intervals, hz) {
  if (!Number.isFinite(hz) || hz <= 0) throw new RangeError('Expected a positive refresh rate')
  const budgetMs = 1000 / hz
  let missed = 0, late = 0, longest = 0, elapsed = 0
  for (const ms of intervals) {
    const skips = Math.max(0, Math.round(ms / budgetMs) - 1)
    missed += skips
    if (skips) late++
    longest = Math.max(longest, skips)
    elapsed += ms
  }
  return {
    hz, budgetMs, intervals: intervals.length, missed, late, longest,
    fps: elapsed ? 1000 * intervals.length / elapsed : null,
  }
}
