export function stats(arr) {
  if (!arr.length) return { n: 0, mean: 0, p10: 0, p50: 0, p90: 0, p95: 0, p99: 0, max: 0 }
  const s = [...arr].sort((a, b) => a - b)
  const at = (q) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]
  const sum = s.reduce((a, b) => a + b, 0)
  return {
    n: s.length,
    mean: round2(sum / s.length),
    p10: round2(at(0.1)),
    p50: round2(at(0.5)),
    p90: round2(at(0.9)),
    p95: round2(at(0.95)),
    p99: round2(at(0.99)),
    max: round2(s[s.length - 1]),
  }
}

export function round2(n) {
  return Math.round(n * 100) / 100
}

// Instantaneous FPS percentiles describe individual frame intervals.
// Throughput must include long stalls, even before the first submitted frame.
export function fpsStats({ frameIntervals, cpuMs, durationMs }) {
  const fps = stats(frameIntervals.filter(ms => ms > 0).map(ms => 1000 / ms))
  fps.mean = durationMs > 0 ? round2(cpuMs.length * 1000 / durationMs) : 0
  return fps
}
