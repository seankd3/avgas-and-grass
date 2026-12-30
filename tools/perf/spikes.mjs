// Names what made each slow frame slow. A frame from instrument.mjs has the time in each scope
// (work it could time by itself), the game's own coarse parts, and where on the route it was.
const round = (n) => Math.round(n * 10) / 10
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? 0

/** Garbage collection inside each frame, from trace events timed on the page's clock. */
function collected(frame, gc) {
  let ms = 0
  for (const e of gc)
    ms += Math.max(0, Math.min(e.at + e.durMs, frame.at + frame.interval) - Math.max(e.at, frame.at))
  return ms
}

/**
 * The slowest frames, worst first. A cause has to explain at least `share` of the time over a
 * usual frame. Scopes are tried first, being exact; then the game's coarse parts; a frame whose
 * script was no longer than usual waited on the GPU or the system.
 */
export function nameSpikes(frames, gc = [], { over = 21, worst = 10, share = 0.4 } = {}) {
  const names = (key) => [...new Set(frames.flatMap((f) => Object.keys(f[key] ?? {})))]
  const usual = (key) => Object.fromEntries(names(key).map((k) => [k, median(frames.map((f) => f[key]?.[k] ?? 0))]))
  const typical = median(frames.map((f) => f.interval)), cpu = median(frames.map((f) => f.cpu))
  const scopes = usual('scopes'), parts = usual('parts')
  const biggest = (now, base) =>
    Object.entries(now).map(([name, ms]) => ({ name, ms: ms - (base[name] ?? 0) })).sort((a, b) => b.ms - a.ms)[0]
  const slow = frames.filter((f) => f.interval > over).sort((a, b) => b.interval - a.interval)
  const named = slow.map((f) => {
    const need = share * (f.interval - Math.min(typical, over))
    const exact = biggest({ ...f.scopes, 'garbage collection': collected(f, gc) }, scopes)
    const coarse = biggest(f.parts ?? {}, parts)
    const cause = exact?.ms >= need ? exact
      : coarse?.ms >= need ? coarse
        : f.cpu - cpu >= need ? { name: 'other script', ms: f.cpu - cpu }
          : { name: 'GPU or system', ms: f.interval - Math.max(f.cpu, typical) }
    return { ms: round(f.interval), cause: cause.name, causeMs: round(cause.ms), cpuMs: round(f.cpu), ...(f.where && { where: f.where }) }
  })
  const causes = {}
  for (const s of named) causes[s.cause] = (causes[s.cause] ?? 0) + 1
  return { count: named.length, causes, worst: named.slice(0, worst) }
}
