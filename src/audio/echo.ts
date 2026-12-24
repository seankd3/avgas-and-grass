// Echoes from the land that is really there. A few rays are walked out over the ground from the
// listener, one a frame, and each slope that faces back becomes a reflector at a place in the
// world. Every echo is then one delay line whose length follows the distance as the listener moves.
import { altitude, ecology } from '../land'
import { farCanopy } from '../worldsim'
import { absorptionCutoff, speedOfSound } from './space'

export const reach = 800 // m: the farthest slope that answers
export const maxTaps = 6 // delay lines, however rough the country

const rays = 16
const nearest = 12 // m: anything closer blends into the sound itself
const sector = (2 * Math.PI) / rays
const loudness = 0.42 // of a full, bare wall at `reference`, set by ear against the shot
const reference = 60 // m
const quietest = 0.012 // an echo below this is lost behind the wind
const fade = 0.06 // s, time constant of an echo coming and going

export type Ear = { x: number; y: number; z: number }
export type Land = {
  height(x: number, z: number): number
  /** How much sound a slope sends back, 0..1. */
  reflect(x: number, y: number, z: number): number
}
/** A slope that answers: where on it the sound turns round, and how strongly, before distance. */
export type Reflector = Ear & { strength: number; bright: number }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** How much snow deadens the ground it lies on, 0..1, from its weight in Pa: ten centimetres of powder does most of it. */
export const snowHush = (loadPa: number) => 1 - Math.exp(-Math.max(0, loadPa) / 150)

/** Rock throws sound back. Trees and open tundra scatter and soak it up, and snow swallows it. */
export function reflectivity(canopy: number, tundra: number, hush: number) {
  const ground = 0.95 - 0.3 * clamp(tundra, 0, 1)
  const wooded = ground + (0.35 - ground) * clamp(canopy, 0, 1)
  return wooded + (0.18 - wooded) * clamp(hush, 0, 1)
}

/** The land the game stands on. `hushAt` is how much snow deadens a slope at a height above the sea. */
export const country = (hushAt: (y: number) => number): Land => ({
  height: altitude,
  reflect(x, y, z) {
    const cover = ecology(x, z)
    return reflectivity(cover ? cover.canopy : farCanopy(x, z), cover ? 1 - cover.scree : 0.5, hushAt(y))
  },
})

const span = (r: Reflector, ear: Ear) => Math.hypot(r.x - ear.x, r.y - ear.y, r.z - ear.z)
export const echoDelay = (distance: number) => (2 * distance) / speedOfSound
/** Falls away gently next to the inverse law, as a loud sound does once it is squeezed into a pair of headphones. */
export const echoLevel = (strength: number, distance: number) =>
  loudness * strength * (reference / Math.max(reference, distance)) ** 0.9

// Radii along a ray, growing so a far ridge costs as few samples as a near one.
const radii: number[] = [nearest]
while (radii[radii.length - 1] < reach) radii.push(Math.min(reach, radii[radii.length - 1] + Math.max(6, radii[radii.length - 1] * 0.08)))

type Hit = { distance: number; y: number; strength: number }

/** Looks for the strongest slope facing back along one bearing. Writes it into `out`; strength 0 is open country. */
export function probe(land: Land, ear: Ear, angle: number, out: Hit) {
  const ax = Math.sin(angle), az = -Math.cos(angle)
  const at = (d: number) => land.height(ear.x + ax * d, ear.z + az * d)
  out.strength = 0
  let from = radii[0], low = at(from)
  let horizon = Math.atan2(low - ear.y, from)
  // The slope being walked over: where it starts, the skyline before it, and how much it shows.
  let start = 0, base = 0, seen = 0
  let best = 0, bestStart = 0, bestEnd = 0, bestLow = 0, bestHigh = 0
  for (let i = 1; i <= radii.length; i++) {
    const to = radii[i] ?? from
    const high = i < radii.length ? at(to) : low
    const slope = i < radii.length ? (high - low) / (to - from) : 0
    const up = Math.atan2(high - ear.y, to)
    const steep = smooth(0.12, 0.45, slope)
    const rise = up - horizon
    if (steep > 0 && rise > 0) {
      if (!seen) (start = from), (base = horizon)
      seen += steep * rise * Math.max(0, Math.sin(Math.atan(slope) - (up + horizon) / 2))
    } else if (seen) {
      const heard = Math.sqrt(Math.min(1, seen)) * echoLevel(1, start)
      if (heard > best) (best = heard), (bestStart = start), (bestEnd = from), (bestLow = base), (bestHigh = horizon), (out.strength = Math.sqrt(Math.min(1, seen)))
      seen = 0
    }
    horizon = Math.max(horizon, up)
    ;(from = to), (low = high)
  }
  if (!best) return
  // The sound turns round where a quarter of the face is showing: at the wall for a cliff, a
  // little way up for a hillside. Bisecting for it moves smoothly as the listener does.
  const quarter = bestLow + (bestHigh - bestLow) / 4
  const shows = (d: number) => Math.atan2(at(d) - ear.y, d) >= quarter
  let a = bestStart, b = bestEnd
  for (const r of radii) if (r > bestStart && r < bestEnd && shows(r)) { b = r; break } else if (r > a && r < bestEnd) a = r
  for (let k = 0; k < 10; k++) {
    const m = (a + b) / 2
    if (shows(m)) b = m
    else a = m
  }
  out.distance = b
  // A cliff answers from level with the ear; a hillside from where it was met.
  const foot = at(Math.max(0, b - 1)), top = at(b + 1)
  out.y = clamp(ear.y, Math.min(foot, top), Math.max(foot, top))
  // A face turned aside throws the sound past the listener. The ground around the spot says which way it faces.
  const x = ear.x + ax * b, z = ear.z + az * b, wide = Math.max(4, 0.03 * b)
  let ux = 0, uz = 0
  for (let k = 0; k < 24; k++) {
    const e = Math.sin((k * Math.PI) / 12), s = Math.cos((k * Math.PI) / 12), h = land.height(x + e * wide, z + s * wide)
    ux += e * h
    uz += s * h
  }
  out.strength *= smooth(0.62, 0.9, (ux * ax + uz * az) / (Math.hypot(ux, uz) || 1))
}

/** Surveys the reflectors round a point, one bearing per `step`, so no frame pays for the whole circle. */
export class Survey {
  private hits: Hit[] = Array.from({ length: rays }, () => ({ distance: 0, y: 0, strength: 0 }))
  private spare: Hit = { distance: 0, y: 0, strength: 0 }
  private ear = { x: 0, y: 0, z: 0 }
  private ray = 2 * rays
  private next: Reflector[] = []
  /** The last complete survey, loudest first. */
  found: Reflector[] = []

  get busy() {
    return this.ray < 2 * rays
  }
  begin(ear: Ear) {
    this.ear.x = ear.x
    this.ear.y = ear.y
    this.ear.z = ear.z
    this.ray = 0
    this.next = []
  }
  /** Walks one ray. True when that finished the circle. */
  step(land: Land) {
    if (!this.busy) return false
    if (this.ray < rays) {
      probe(land, this.ear, this.ray * sector, this.hits[this.ray])
      this.ray++
      return false
    }
    // Second round: square up to each wall. Skipping bearings with nothing to refine is free.
    while (this.ray < 2 * rays) if (this.refine(land, this.ray++ - rays)) break
    if (this.busy) return false
    const { ear } = this
    this.next.sort((p, q) => echoLevel(q.strength, span(q, ear)) - echoLevel(p.strength, span(p, ear)))
    this.found = this.next
    return true
  }
  private refine(land: Land, i: number) {
    const { ear, hits, spare } = this
    const hit = hits[i], before = hits[(i + rays - 1) % rays], after = hits[(i + 1) % rays]
    if (!hit.strength) return false
    // Neighbouring bearings on the same wall: keep the one nearest to square on.
    const same = (h: Hit) => h.strength > 0 && Math.max(h.distance, hit.distance) < 1.5 * Math.min(h.distance, hit.distance)
    if ((same(before) && before.distance <= hit.distance) || (same(after) && after.distance < hit.distance)) return false
    let angle = i * sector, use = hit
    const side = same(before) && (!same(after) || before.distance < after.distance) ? before : same(after) ? after : undefined
    if (side) {
      // Along a straight wall 1/distance is a cosine of the bearing, so two bearings give the square one.
      const turn = side === before ? -sector : sector
      const u = 1 / hit.distance, v = (1 / side.distance - u * Math.cos(turn)) / Math.sin(turn)
      const square = clamp(Math.atan2(v, u), -sector / 2, sector / 2)
      probe(land, ear, angle + square, spare)
      if (spare.strength && spare.distance < hit.distance * 1.05) (angle += square), (use = spare)
    }
    const x = ear.x + Math.sin(angle) * use.distance, z = ear.z - Math.cos(angle) * use.distance
    const bright = land.reflect(x, use.y, z)
    this.next.push({ x, y: use.y, z, strength: use.strength * bright, bright })
    return !!side
  }
}

type Tap = {
  delay: DelayNode
  tone: BiquadFilterNode
  gain: GainNode
  pan: StereoPannerNode
  to?: Reflector
  free: number // when the last echo has faded and the line can move
  heard: boolean
  length: number
  level: number
  side: number
  cutoff: number
}

/**
 * The echo bus: whatever is connected to `input` comes back off the land. Six delay lines at most,
 * all built at the start. In open flat country the input is unplugged and the lines fall idle.
 */
export class Echoes {
  readonly input: GainNode
  private low: BiquadFilterNode
  private scatter: ConvolverNode
  private taps: Tap[]
  private plugged = false
  private survey = new Survey()
  private from = { x: NaN, y: NaN, z: NaN }
  private fromHush = 0

  constructor(private ctx: BaseAudioContext, out: AudioNode) {
    const input = (this.input = ctx.createGain())
    input.channelCount = 1
    input.channelCountMode = 'explicit'
    // The deepest lows never make it back off a slope.
    const low = (this.low = ctx.createBiquadFilter())
    low.type = 'highpass'
    low.frequency.value = 130
    // Rough ground answers from many places at once: the first return, then a scatter behind it.
    const scatter = (this.scatter = ctx.createConvolver())
    scatter.normalize = false
    scatter.buffer = scattering(ctx)
    low.connect(scatter)
    this.taps = Array.from({ length: maxTaps }, () => {
      const delay = ctx.createDelay(echoDelay(reach * 1.3)), tone = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createStereoPanner()
      tone.type = 'lowpass'
      tone.Q.value = 0.5
      gain.gain.value = 0
      scatter.connect(delay).connect(tone).connect(gain).connect(pan).connect(out)
      return { delay, tone, gain, pan, free: 0, heard: false, length: 0, level: 0, side: 0, cutoff: 0 }
    })
  }

  /** Echoes sounding now. */
  get active() {
    return this.taps.filter((t) => t.to).length
  }

  /**
   * Once a frame. `right` is the listener's right hand on the level; `hush` is how much the snow
   * underfoot deadens, 0..1; `probing` is false where the land cannot be heard.
   */
  update(land: Land, ear: Ear, right: { x: number; z: number }, hush: number, probing = true) {
    const { survey, from, ctx } = this, now = ctx.currentTime
    if (probing) {
      // Look again after moving a few steps, sooner up against a wall than out in a wide valley.
      const near = survey.found.length ? span(survey.found[0], ear) : 200
      const moved = Math.hypot(ear.x - from.x, ear.y - from.y, ear.z - from.z)
      if (!survey.busy && !(moved < clamp(near * 0.03, 2, 8) && Math.abs(hush - this.fromHush) < 0.05)) {
        survey.begin(ear)
        from.x = ear.x
        from.y = ear.y
        from.z = ear.z
        this.fromHush = hush
      }
      if (survey.step(land)) this.assign(ear)
    }
    for (const t of this.taps) if (t.to) this.place(t, ear, right, hush, now)
    const wanted = this.taps.some((t) => t.to)
    if (wanted !== this.plugged) {
      this.plugged = wanted
      // Only the input is unplugged, so what is already in the lines runs out instead of waiting there.
      if (wanted) this.input.connect(this.low)
      else this.input.disconnect(this.low)
    }
  }

  // Match the new survey to the echoes already sounding. The same wall carries on in the same
  // line; a line only takes up another wall after it has faded to nothing.
  private assign(ear: Ear) {
    const now = this.ctx.currentTime
    const wanted = this.survey.found.slice(0, maxTaps).filter((r) => echoLevel(r.strength, span(r, ear)) > quietest)
    for (const t of this.taps) {
      if (!t.to) continue
      const old = t.to, d = span(old, ear)
      const k = wanted.findIndex((r) => Math.abs(echoDelay(span(r, ear) - d)) < 0.015 && Math.hypot(r.x - old.x, r.z - old.z) < 0.5 * d)
      if (k >= 0) t.to = wanted.splice(k, 1)[0]
      else {
        t.to = undefined
        t.level = 0
        t.free = now + 6 * fade
        t.gain.gain.setTargetAtTime(0, now, fade)
      }
    }
    for (const t of this.taps) if (!t.to && t.free <= now && wanted.length) (t.to = wanted.shift()), (t.heard = false)
    // Walls still waiting for a line are found again by the next survey.
    if (wanted.length) this.from.x = NaN
  }

  private place(t: Tap, ear: Ear, right: { x: number; z: number }, hush: number, now: number) {
    const r = t.to!, d = span(r, ear), flat = Math.max(1, Math.hypot(r.x - ear.x, r.z - ear.z))
    const length = Math.min(echoDelay(d), echoDelay(reach * 1.3))
    const level = echoLevel(r.strength, d) * (1 - 0.6 * hush)
    const side = (0.85 * ((r.x - ear.x) * right.x + (r.z - ear.z) * right.z)) / flat
    const cutoff = Math.max(300, absorptionCutoff(2 * d) * (0.45 + 0.55 * r.bright) * (1 - 0.4 * hush))
    if (!t.heard) {
      t.heard = true
      t.delay.delayTime.setValueAtTime((t.length = length), now)
      t.pan.pan.setValueAtTime((t.side = side), now)
      t.tone.frequency.setValueAtTime((t.cutoff = cutoff), now)
    }
    if (Math.abs(length - t.length) > 2e-5) t.delay.delayTime.setTargetAtTime((t.length = length), now, 0.04)
    if (Math.abs(side - t.side) > 0.005) t.pan.pan.setTargetAtTime((t.side = side), now, 0.04)
    if (Math.abs(cutoff - t.cutoff) > 0.02 * t.cutoff) t.tone.frequency.setTargetAtTime((t.cutoff = cutoff), now, 0.1)
    if (Math.abs(level - t.level) > 0.02 * t.level) t.gain.gain.setTargetAtTime((t.level = level), now, fade)
  }

  dispose() {
    for (const n of [this.input, this.low, this.scatter]) n.disconnect()
    for (const t of this.taps) for (const n of [t.delay, t.tone, t.gain, t.pan]) n.disconnect()
  }
}

// The first return at time zero, then a rough slope's stragglers dying away over a quarter second.
function scattering(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate, buffer = ctx.createBuffer(1, Math.round(0.28 * rate), rate), x = buffer.getChannelData(0)
  x[0] = 0.75
  let seed = 4127
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let t = 0.004; t < 0.28; t += 0.002 + 0.006 * random())
    x[Math.floor(t * rate)] += (random() < 0.5 ? -1 : 1) * 0.3 * Math.exp(-t / 0.07) * (0.5 + random())
  return buffer
}
