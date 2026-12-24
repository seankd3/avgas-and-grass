// Reads a flight track recorded by src/record/recorder.ts and samples it at any time.
// Samples are JSON lines with `t` in epoch milliseconds plus the airplane and view fields.

const smoothFields = ['x', 'y', 'z', 'heading', 'pitch', 'bank', 'speed', 'vy', 'throttle', 'trim', 'orbit', 'tilt', 'lens']
const velocity = { x: 'vx', y: 'vy', z: 'vz' }
const stepFields = ['ground', 'cockpit', 'binoculars']

/** Parses JSON lines into samples sorted by time, dropping malformed lines and repeated times. */
export function parseTrack(text) {
  const samples = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const s = JSON.parse(line)
      if (typeof s?.t === 'number' && ['x', 'y', 'z'].every((k) => Number.isFinite(s[k]))) samples.push(s)
    } catch {
      /* A partial line from an interrupted upload. */
    }
  }
  samples.sort((a, b) => a.t - b.t)
  return samples.filter((s, i) => i === 0 || s.t > samples[i - 1].t)
}

/**
 * Splits samples into continuous flights and gives each sample `time` in seconds from the start
 * of its flight. Pauses, menus and hidden-tab gaps longer than `gap` seconds shrink to one sample
 * interval. A jump of more than `jump` meters between samples (a restart) starts a new flight.
 */
export function flights(samples, { gap = 0.25, jump = 40 } = {}) {
  const out = []
  let flight = [],
    time = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i],
      prev = samples[i - 1]
    if (prev && Math.hypot(s.x - prev.x, s.y - prev.y, s.z - prev.z) > jump) {
      if (flight.length > 1) out.push(flight)
      flight = []
    }
    if (!flight.length) time = 0
    else {
      const dt = (s.t - prev.t) / 1000
      time += dt > gap ? 1 / 30 : dt
    }
    flight.push({ ...s, time })
  }
  if (flight.length > 1) out.push(flight)
  for (const f of out) unwrap(f)
  return out
}

/** Makes heading continuous so it interpolates without spinning through 2π. */
function unwrap(flight) {
  for (let i = 1; i < flight.length; i++) {
    const a = flight[i - 1].heading,
      b = flight[i].heading
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    flight[i].heading = b - 2 * Math.PI * Math.round((b - a) / (2 * Math.PI))
  }
}

/** Picks one flight: an index, or 'longest' (the default). */
export function pickFlight(all, which = 'longest') {
  if (!all.length) throw new Error('The track has no flight samples.')
  if (which === 'longest') return all.reduce((a, b) => (duration(b) > duration(a) ? b : a))
  const f = all[Number(which)]
  if (!f) throw new Error(`The track has ${all.length} flights; there is no flight ${which}.`)
  return f
}

export const duration = (flight) => flight[flight.length - 1].time - flight[0].time

/**
 * Returns the state at `time` seconds. Continuous fields use cubic Hermite interpolation with
 * tangents from the neighbouring samples; on/off fields hold the earlier sample's value.
 */
export function at(flight, time) {
  const n = flight.length
  if (time <= flight[0].time) return pick(flight[0])
  if (time >= flight[n - 1].time) return pick(flight[n - 1])
  let lo = 0,
    hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (flight[mid].time <= time) lo = mid
    else hi = mid
  }
  const a = flight[lo],
    b = flight[hi],
    h = b.time - a.time,
    u = (time - a.time) / h
  const before = flight[lo - 1] ?? a,
    after = flight[hi + 1] ?? b
  const u2 = u * u,
    u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1,
    h10 = u3 - 2 * u2 + u,
    h01 = -2 * u3 + 3 * u2,
    h11 = u3 - u2
  const tangent = (p, q, k) => (q.time > p.time ? (q[k] - p[k]) / (q.time - p.time) : 0)
  const state = {}
  for (const k of smoothFields) {
    if (!Number.isFinite(a[k]) || !Number.isFinite(b[k])) {
      if (a[k] !== undefined) state[k] = a[k]
      continue
    }
    // The recorded velocity is the true slope; older tracks have only their neighbours to go by.
    const v = velocity[k]
    if (v && Number.isFinite(a[v]) && Number.isFinite(b[v])) {
      state[k] = h00 * a[k] + h10 * h * a[v] + h01 * b[k] + h11 * h * b[v]
      continue
    }
    const ma = Number.isFinite(before[k]) ? tangent(before, b, k) : tangent(a, b, k)
    const mb = Number.isFinite(after[k]) ? tangent(a, after, k) : tangent(a, b, k)
    state[k] = h00 * a[k] + h10 * h * ma + h01 * b[k] + h11 * h * mb
  }
  for (const k of stepFields) if (a[k] !== undefined) state[k] = a[k]
  return state
}

function pick(s) {
  const state = {}
  for (const k of [...smoothFields, ...stepFields]) if (s[k] !== undefined) state[k] = s[k]
  return state
}

/**
 * Splits a video of `frames` frames into one segment per version. Each segment lists its first
 * frame and frame count; all but the last also render `overlap` extra frames for a crossfade.
 */
export function segments(count, frames, overlap = 0) {
  const out = []
  for (let i = 0; i < count; i++) {
    const first = Math.round((i * frames) / count),
      end = Math.round(((i + 1) * frames) / count)
    out.push({ index: i, first, frames: end - first, extra: i < count - 1 ? overlap : 0 })
  }
  return out
}

/** Picks `n` items spread evenly across a list, always keeping the first and last. */
export function spread(list, n) {
  if (!n || n >= list.length) return list.slice()
  if (n === 1) return [list[list.length - 1]]
  return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))])
}
