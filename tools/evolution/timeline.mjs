// Time helpers for montage.mjs: game ids, time-lapse timing, captions and clip matching.

/** `2026-12-14T03-17-21-275Z` (an id from the game) to epoch ms. */
export function idTime(id) {
  const m = /(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/.exec(id)
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : NaN
}
/** The video time at which real time `at` appears: the first frame taken at or after it. */
export function videoTime(frameTimes, at, rate) {
  let lo = 0,
    hi = frameTimes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (frameTimes[mid] < at) lo = mid + 1
    else hi = mid
  }
  return lo / rate
}

/**
 * Lays timed events onto one caption line: each shows from its moment in the video for a time
 * that suits its length, later events wait for the line to clear, and events that would fall
 * more than `lag` seconds behind the footage are dropped.
 */
export function schedule(events, { min = 1.6, max = 4, lag = 3, end = Infinity } = {}) {
  const out = []
  let free = 0
  for (const e of events) {
    const start = Math.max(e.v, free)
    if (start - e.v > lag || start >= end) continue
    const length = Math.min(max, Math.max(min, e.text.length / 16))
    out.push({ ...e, start, end: Math.min(end, start + length) })
    free = start + length
  }
  return out
}

/** A replay buffer's file name (`Replay_2026-12-13_21-38-29.mp4`, local time) is when it was saved. */
export function savedAt(name) {
  const m = /(\d{4})-(\d\d)-(\d\d)[_ T](\d\d)[-.:](\d\d)[-.:](\d\d)/.exec(name)
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN
}
/** The last commit that landed at or before `at`. */
export function landedBefore(list, at) {
  let found
  for (const c of list) if (c.at <= at) found = c
  return found
}
