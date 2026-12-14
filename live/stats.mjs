#!/usr/bin/env node
// Session stats from live-play telemetry: play time, flying, distance, landings, frame rate and more.
//   node live/stats.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs'
const dir = new URL('../.live/', import.meta.url).pathname
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const pct = (a, q) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)] : 0)
let flown = 0, airborne = 0, landings = 0, maxAlt = 0, maxKt = 0
for (const f of readdirSync(dir + 'tracks').filter((f) => /^\d{4}-.*\.jsonl$/.test(f))) {
  let prev
  for (const s of lines(dir + 'tracks/' + f)) {
    if (prev && s.t - prev.t > 0 && s.t - prev.t < 2000) {
      flown += Math.hypot(s.x - prev.x, s.z - prev.z)
      if (!s.ground) airborne += (s.t - prev.t) / 1000
      if (s.ground && !prev.ground) landings++
    }
    maxAlt = Math.max(maxAlt, s.y)
    maxKt = Math.max(maxKt, s.speed * 1.94384)
    prev = s
  }
}
const perf = lines(dir + 'tracks/perf.jsonl')
const notes = lines(dir + 'log.jsonl')
const playMs = perf.length > 1 ? perf.length * 2000 : 0
const fps = perf.map((s) => s.fps), cpu = perf.map((s) => s.cpuMs)
console.log(
  JSON.stringify(
    {
      playMinutes: Math.round(playMs / 60000),
      airborneMinutes: Math.round(airborne / 60),
      flownKm: Math.round(flown / 100) / 10,
      landings,
      maxAltitudeFt: Math.round(maxAlt * 3.28084),
      maxSpeedKt: Math.round(maxKt),
      fps: { p10: pct(fps, 0.1), p50: pct(fps, 0.5), p90: pct(fps, 0.9) },
      mainThreadMs: { p50: pct(cpu, 0.5), p95: pct(cpu, 0.95), max: pct(cpu, 1) },
      voiceNotes: notes.length,
      timeLapseFrames: readdirSync(dir + 'notes').filter((f) => f.startsWith('tl-')).length,
      cameraSnaps: lines(dir + 'tracks/camera-snaps.jsonl').length,
    },
    null,
    2,
  ),
)
