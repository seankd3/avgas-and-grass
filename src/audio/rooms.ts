// Rooms you can walk into, heard at their real size: the first reflections come from the walls,
// roof and floor where they stand, and the tail dies at the rate those materials soak it up.
// `Surroundings` joins the rooms and the land's echoes to the mix.
import { Echoes, type Ear, type Land } from './echo'
import type { Mixer } from './mixer'
import { sends, speedOfSound as c } from './space'
import { hangarBay } from '../places/hangar'
import type { Roof } from '../weather/shelter'

/** Share of sound a surface keeps, [lows, highs]. Canvas mostly lets it out. */
const absorbs = {
  steel: [0.12, 0.06],
  plywood: [0.28, 0.1],
  panel: [0.15, 0.09],
  logs: [0.1, 0.13],
  canvas: [0.45, 0.5],
  boards: [0.15, 0.09],
  concrete: [0.02, 0.04],
  earth: [0.25, 0.5],
} as const
export type Lining = keyof typeof absorbs
export type Room = {
  width: number
  depth: number
  height: number
  walls: Lining
  roof: Lining
  floor: Lining
  open?: number // m² of doorway standing open
  clutter?: number // m² of absorption in what is stored there
}

/** Seconds for the lows and the highs to fall 60 dB (Eyring, with the air's share of the highs). */
export function decayTimes(room: Room): [number, number] {
  const { volume, surface, soaked } = measure(room)
  const time = (band: 0 | 1) => (0.161 * volume) / (-surface * Math.log(1 - Math.min(0.95, soaked(band) / surface)) + (band ? 0.01 * volume : 0))
  return [time(0), time(1)]
}
function measure(room: Room) {
  const { width, depth, height } = room, plan = width * depth, sides = 2 * (width + depth) * height
  return {
    volume: plan * height,
    surface: 2 * plan + sides,
    soaked: (band: 0 | 1) =>
      sides * absorbs[room.walls][band] + plan * (absorbs[room.roof][band] + absorbs[room.floor][band]) + (room.open ?? 0) + (room.clutter ?? 0),
  }
}

const longest = 2.2 // s of tail kept

/** The room's answer to a clap at the listener's feet, left and right, without the clap itself. */
export function roomResponse(room: Room, rate: number): Float32Array<ArrayBuffer>[] {
  const size = [room.width, room.height, room.depth] as const
  const times = decayTimes(room)
  const n = Math.round(Math.min(longest, 0.9 * Math.max(...times)) * rate)
  const out = [new Float32Array(n), new Float32Array(n)]
  // Standing off centre, with the sound half a step ahead.
  const ear = [0.37 * size[0], Math.min(1.6, 0.7 * size[1]), 0.42 * size[2]]
  const source = [ear[0] + 0.1, 0.8 * ear[1], ear[2] + 0.5]
  const keep = (l: Lining) => Math.sqrt(1 - (absorbs[l][0] + absorbs[l][1]) / 2)
  const wall = keep(room.walls), ends = [[wall, wall], [keep(room.floor), keep(room.roof)], [wall, wall]]
  // Mirror images of the source in every surface, out to three bounces.
  const image = [0, 0, 0]
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++)
      for (let k = -3; k <= 3; k++) {
        const bounces = Math.abs(i) + Math.abs(j) + Math.abs(k)
        if (!bounces || bounces > 3) continue
        let gain = 1
        for (const [axis, m] of [i, j, k].entries()) {
          image[axis] = m * size[axis] + (m & 1 ? size[axis] - source[axis] : source[axis]) - ear[axis]
          // Going one way the bounces alternate far, near, far; going the other, near first.
          for (let b = 0; b < Math.abs(m); b++) gain *= ends[axis][m > 0 ? 1 - (b & 1) : b & 1]
        }
        const d = Math.hypot(...image), at = Math.round((d / c) * rate), side = image[0] / d
        if (at >= n) continue
        out[0][at] += (gain / Math.max(1, d)) * Math.sqrt((1 - 0.8 * side) / 2)
        out[1][at] += (gain / Math.max(1, d)) * Math.sqrt((1 + 0.8 * side) / 2)
      }
  // Behind them the crossings crowd into a smooth tail: the reverberant energy over the direct
  // sound at a metre is 16π over the absorption, split between dull and bright.
  const { volume, surface, soaked } = measure(room)
  const mixing = (4 * volume) / surface / c
  let seed = 7919
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  const split = 1 - Math.exp((-2 * Math.PI * 1200) / rate)
  const low = Math.exp(-6.91 / (times[0] * rate)), high = Math.exp(-6.91 / (times[1] * rate))
  const lowest = 1 - Math.exp((-2 * Math.PI * 90) / rate)
  const share = Math.sqrt(3) * Math.sqrt((16 * Math.PI) / soaked(0) / 2) * Math.sqrt(13.8 / (times[0] * rate))
  const bright = Math.sqrt(3) * Math.sqrt((16 * Math.PI) / soaked(1) / 2) * Math.sqrt(13.8 / (times[1] * rate))
  for (const x of out) {
    let lp = 0, dc = 0, el = share, eh = bright
    for (let i = 0; i < n; i++, el *= low, eh *= high) {
      const v = random()
      lp += (v - lp) * split
      dc += (lp - dc) * lowest
      const t = i / rate / mixing
      const swell = t < 2 ? t / 2 : 1
      x[i] += swell * ((lp - dc) * el + (v - lp) * eh)
    }
    const last = Math.min(n, Math.round(0.05 * rate))
    for (let i = 0; i < last; i++) x[n - 1 - i] *= i / last
  }
  // The hangar comes out at its real strength. A real hut is louder than the clap that starts it, so ease that off.
  let energy = 0
  for (const x of out) for (const v of x) energy += v * v / 2
  const gain = Math.min(0.75, 0.75 * energy ** 0.3) / Math.sqrt(energy)
  for (const x of out) for (let i = 0; i < n; i++) x[i] *= gain
  return out
}

/** How far into a room a point is, 0 at the wall to 1, from metres inside it. */
export const within = (metres: number, reach = 0.4) => {
  const t = Math.min(1, Math.max(0, metres / reach))
  return t * t * (3 - 2 * t)
}

/** The hangar at Spruce Creek: a steel shell over a slab, one doorway open, shelves and crates round the walls. */
export const hangarRoom: Room = {
  width: hangarBay.width, depth: hangarBay.depth,
  height: 7.8, // 6.48 at the eaves, 2.74 more at the ridge
  walls: 'steel', roof: 'steel', floor: 'concrete',
  open: hangarBay.doorWidth * 5.3, clutter: 65,
}
const rooms = new WeakMap<Roof, Room>()
/** The room under one of the world's roofs (src/weather/shelter.ts), as it sounds. */
export function roomUnder(roof: Roof): Room {
  if (roof.kind === 'hangar') return hangarRoom
  let room = rooms.get(roof)
  if (!room)
    rooms.set(roof, (room = {
      width: 2 * roof.halfX, depth: 2 * roof.halfZ, height: roof.top - roof.floor - 0.3 - ((roof.pitch ?? 0) * roof.halfZ) / 2,
      ...(roof.lining ?? { walls: 'logs', roof: 'boards', floor: 'boards' }),
    }))
  return room
}
/** How far into the room a point is: 0 at a wall, or on the hangar's door sill, to 1 well inside. */
export function depthInside(roof: Roof, at: Ear) {
  const dx = at.x - roof.x, dz = at.z - roof.z, cos = Math.cos(roof.yaw), sin = Math.sin(roof.yaw)
  const x = dx * cos - dz * sin, z = Math.abs(dx * sin + dz * cos)
  if (roof.kind !== 'hangar') return within(Math.min(roof.halfX - Math.abs(x), roof.halfZ - z))
  // Right up to the hangar's walls is still well inside. Only the doorway, on +x, lets the sound out.
  return within(Math.hypot(Math.max(0, roof.halfX - x), Math.max(0, z - hangarBay.doorWidth / 2)), 4)
}

const name = (r: Room) => [r.width, r.depth, r.height, r.walls, r.roof, r.floor, r.open, r.clutter].join()

/** One convolver, holding the room the listener is in. It is unplugged outdoors. */
export class RoomSound {
  readonly input: GainNode
  private wet: GainNode
  private convolver: ConvolverNode
  private buffers = new Map<string, AudioBuffer>()
  private holds = ''
  private level = 0
  private quiet = 0 // when the last room has faded out
  private plugged = false

  constructor(private ctx: BaseAudioContext, out: AudioNode) {
    this.input = ctx.createGain()
    this.input.channelCount = 1
    this.input.channelCountMode = 'explicit'
    this.convolver = ctx.createConvolver()
    this.convolver.normalize = false
    this.wet = ctx.createGain()
    this.wet.gain.value = 0
    this.convolver.connect(this.wet).connect(out)
  }
  /** Works a room out before anyone walks into it. */
  prepare(room: Room) {
    const key = name(room)
    let buffer = this.buffers.get(key)
    if (!buffer) {
      const [l, r] = roomResponse(room, this.ctx.sampleRate)
      buffer = this.ctx.createBuffer(2, l.length, this.ctx.sampleRate)
      buffer.copyToChannel(l, 0)
      buffer.copyToChannel(r, 1)
      if (this.buffers.size >= 8) this.buffers.delete(this.buffers.keys().next().value!)
      this.buffers.set(key, buffer)
    }
    return buffer
  }
  update(room: Room | undefined, inside: number) {
    const now = this.ctx.currentTime
    let level = room ? inside : 0
    if (room && name(room) !== this.holds) {
      // Another room: let the last one fade before its walls move.
      if (this.level) level = 0
      else if (now >= this.quiet) {
        this.convolver.buffer = this.prepare(room)
        this.holds = name(room)
      } else level = 0
    }
    if (level !== this.level && (Math.abs(level - this.level) > 0.004 || !level || level === 1)) {
      this.wet.gain.setTargetAtTime(level, now, 0.05)
      if (!level) this.quiet = now + 0.3
      this.level = level
    }
    const wanted = level > 0
    if (wanted !== this.plugged) {
      this.plugged = wanted
      if (wanted) this.input.connect(this.convolver)
      else this.input.disconnect(this.convolver)
    }
  }
  dispose() {
    for (const n of [this.input, this.convolver, this.wet]) n.disconnect()
  }
}

export type Listener = {
  ear: Ear
  right: { x: number; z: number }
  room?: Room
  inside: number // 0 outdoors, 1 well inside `room`
  hush: number // how much the snow around deadens, 0..1
}

/** The place around the listener, answering every sound sent to it (`sends` in space.ts) and the engine. */
export class Surroundings {
  private echoes: Echoes
  private room: RoomSound
  private outdoors: GainNode
  private engine: GainNode
  private sends
  private open = 1

  constructor(private ctx: BaseAudioContext, private mix: Mixer, private land: Land) {
    // Out through the environment bus, so the cabin muffles the mountain like everything outside.
    this.echoes = new Echoes(ctx, mix.bus.environment)
    this.room = new RoomSound(ctx, mix.bus.environment)
    this.outdoors = ctx.createGain()
    this.outdoors.connect(this.echoes.input)
    this.engine = ctx.createGain()
    this.engine.gain.value = 0.3
    mix.bus.engine.connect(this.engine)
    const { shot, call, near } = (this.sends = sends(ctx))
    call.gain.value = 0.45
    for (const node of [shot, call, this.engine]) {
      node.connect(this.outdoors)
      node.connect(this.room.input)
    }
    near.connect(this.room.input)
  }
  get activeEchoes() {
    return this.echoes.active
  }
  prepare(room: Room) {
    this.room.prepare(room)
  }
  update({ ear, right, room, inside, hush }: Listener) {
    const now = this.ctx.currentTime, open = room ? 1 - 0.85 * inside : 1
    if (Math.abs(open - this.open) > 0.004 || (open === 1 && this.open !== 1))
      this.outdoors.gain.setTargetAtTime((this.open = open), now, 0.05)
    // Fresh snow takes the ring off the ground under everything heard outdoors.
    if (Math.abs(hush - this.sends.hush) > 0.01) this.mix.ground.gain.setTargetAtTime(-7 * (this.sends.hush = hush), now, 0.5)
    this.echoes.update(this.land, ear, right, hush, !room || inside < 0.9)
    this.room.update(room, inside)
  }
  dispose() {
    const { shot, call, near } = this.sends
    this.sends.hush = 0
    this.mix.bus.engine.disconnect(this.engine)
    this.mix.ground.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1)
    for (const n of [this.outdoors, this.engine, shot, call, near]) n.disconnect()
    this.echoes.dispose()
    this.room.dispose()
  }
}
