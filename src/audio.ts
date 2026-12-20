import { Quaternion, Vector3 } from 'three'
import {
  Engine,
  clamp01,
  propLoad,
  targetRpm,
  stallWarning,
  type EngineOutput,
  type Mixture,
} from './audio/engine'
import { cabinResponse, Mixer, type Bus } from './audio/mixer'
import { damageNoise, radioCrackle, radioHiss } from './audio/noise'
import { absorptionCutoff, directivity, seat, sources, type Pose, type Source } from './audio/space'
import type { WheelContact } from './flight'
import type { SurfaceKind } from './surface'
import { controls, outputs, wheelSuffixes, processorName, workletSource, type Control } from './audio/synth'

export type { Bus } from './audio/mixer'
export type { Pose } from './audio/space'

/** Everything the airplane's sound follows. Only `power` and `speed` are required. */
export type AudioState = Mixture & {
  power: number // throttle, 0..1
  speed: number // airspeed, m/s
  run?: boolean // false while paused or in menus: the airplane falls silent and time stops
  engine?: boolean // ignition on. Turning it on cranks and starts; off shuts down. Default on.
  // The engine as the airplane's systems run it (src/systems). Given, the sound follows it
  // instead of running its own start, idle and shutdown.
  drive?: EngineOutput
  crash?: boolean // the prop hit something: the engine stops dead
  ground?: boolean // wheels on the ground
  groundSpeed?: number // m/s over the ground: what the tyres roll at (airspeed if not given)
  surface?: SurfaceKind | 'rough' // single-surface offline scenarios
  wheels?: readonly WheelContact[]
  brake?: number | boolean // 0..1
  touchdown?: number // sink rate at the last touchdown, m/s (Plane.touchdown)
  vy?: number // vertical speed, m/s
  pitch?: number // rad, nose up positive
  stallMargin?: number // the wing's angle past its stall, rad (Plane.stallMargin), for the stall vane
  heading?: number // rad; its rate gives yaw for the prop modulation
  door?: number // door or window open, 0..1
  inside?: boolean // seated in the cabin; defaults to whether the listener is at the seat
  listener?: Pose // the camera; defaults to the pilot's seat looking ahead
  aircraft?: Pose // the airplane's model root; needed with `listener`
  // Weather and the land around the listener. All default to 0: dry, calm and far from water.
  rain?: number // rainfall, 0 dry to 1 a downpour
  snow?: number // snowfall, 0..1
  wind?: number // wind over the land, 0 calm to 1 a gale in the spruce
  river?: number // running water nearby, 0..1
  altitudeAgl?: number // the listener's height above the ground, m: the land fades above ~120 m
}

// Centre frequency, resonance and level of the tyre noise under the gear rattle.
const textures: Record<SurfaceKind, [number, number, number]> = {
  gravel: [1300, 1, 0.023],
  grass: [480, 0.66, 0.15],
  sand: [1700, 0.55, 0.105],
  ice: [4300, 5, 0.086],
  rock: [240, 2, 0.32],
  tundra: [115, 1, 0.4],
}

// Output levels for each synth bus into the mix, tuned so cruise sits near -17 dBFS RMS in the
// cabin, idle about 13 dB lower, and only a hard landing reaches the limiter.
const level = { exhaust: 0.5, mechanical: 0.45, prop: 0.45, air: 0.5, ground: 0.65, warning: 0.3, weather: 1 }
const panned: { source: Source; output: number; channel: number; bus: Bus; gain: number }[] = [
  { source: 'stackLeft', output: 0, channel: 0, bus: 'engine', gain: level.exhaust },
  { source: 'stackRight', output: 0, channel: 1, bus: 'engine', gain: level.exhaust },
  { source: 'engine', output: 1, channel: 0, bus: 'engine', gain: level.mechanical },
  { source: 'prop', output: 2, channel: 0, bus: 'engine', gain: level.prop },
  { source: 'gearLeft', output: 4, channel: 0, bus: 'environment', gain: level.ground },
  { source: 'gearRight', output: 4, channel: 1, bus: 'environment', gain: level.ground },
  { source: 'tailwheel', output: 4, channel: 2, bus: 'environment', gain: level.ground },
  { source: 'stallHorn', output: 5, channel: 0, bus: 'effects', gain: level.warning },
]

const finite = (x: number | undefined) => (Number.isFinite(x) ? x! : 0)
// Omitted is 0; NaN or an infinity passes through for setParam to drop, holding the last value.
const weatherLevel = (x: number | undefined) => (x === undefined ? 0 : Number.isFinite(x) ? clamp01(x) : NaN)

type Voice = {
  source: Source
  level: number
  gain: GainNode
  air: BiquadFilterNode
  panner: PannerNode
  px: number
  py: number
  pz: number
  cutoff: number
  gainVal: number
}

/**
 * The airplane's sound and the game's shared mix. Engine, prop, airframe, tires and the stall
 * warning are synthesized live in an AudioWorklet; the mixer places them in the cabin or outside.
 * Other systems plug their own nodes into `bus('environment')`, `bus('radio')` and so on.
 */
export class Sound {
  private ctx?: BaseAudioContext
  private mix?: Mixer
  private synth?: AudioWorkletNode
  private params: Partial<Record<Control, AudioParam>> = {}
  private paramLast: Partial<Record<Control, number>> = {}
  private voices: Voice[] = []
  private airGain?: GainNode
  private structure?: GainNode
  private group: GainNode[] = []
  private nodes: AudioNode[] = []
  private lastPlaying?: boolean
  private lastAirGain = NaN
  private lastStructure = NaN
  private engine = new Engine()
  private engineOut?: EngineOutput
  private last = 0
  private frame = 1 / 30 // smoothed frame interval, s
  private panning?: PanningModelType
  private lastHeading?: number
  private yawRate = 0
  private lastGround?: boolean
  private impacts = 0
  private wheelImpactBase?: number[]
  private loading?: Promise<void>
  private _muted = false
  private _headset = false
  private _volume = 1
  private readonly planeAt = new Vector3()
  private readonly planeTurn = new Quaternion()
  private readonly headAt = new Vector3()
  private readonly headTurn = new Quaternion()
  private readonly toHead = new Quaternion()
  private readonly planeMinusHead = new Vector3()
  private readonly nose = new Vector3()
  private readonly worldOffset = new Vector3()
  private readonly rel = new Vector3()
  private readonly seatWorld = new Vector3()
  private readonly engineInput = {
    on: true,
    throttle: 0,
    airspeed: 0,
    crash: false,
    mixture: undefined as number | undefined,
    carbHeat: undefined as boolean | undefined,
    icing: undefined as number | undefined,
    roughness: undefined as number | undefined,
  }
  private readonly fallbackState: AudioState = { power: 0, speed: 0, run: true }
  /** 'horn' for the Piper's electric stall horn, 'reed' for a reed whistle in the wing root. */
  stallWarning: 'horn' | 'reed' = 'horn'

  /** The game's audio context, once started. Weather and wildlife build their nodes on it. */
  get context() {
    return this.mix ? this.ctx as AudioContext : undefined
  }
  /** The shared mixer, once started. */
  get mixer() {
    return this.mix
  }
  /** A bus input to connect your own nodes to, once started. */
  bus(name: Bus) {
    return this.mix?.bus[name]
  }
  get muted() {
    return this._muted
  }
  set muted(value: boolean) {
    this._muted = value
    if (this.mix) {
      this.mix.muted = value
      this.mix.refresh()
    }
  }
  /** Master volume, 0..1. */
  get volume() {
    return this._volume
  }
  set volume(value: number) {
    this._volume = value
    if (this.mix) {
      this.mix.volume = value
      this.mix.refresh()
    }
  }
  /** Whether the pilot wears a headset in the cabin (off by default). Taken off outside. */
  get headset() {
    return this._headset
  }
  set headset(value: boolean) {
    this._headset = value
  }
  /** The engine's state: phase, rpm, warmth. */
  get engineState() {
    return this.engineOut
  }

  private playback() {
    // A deep output buffer (about 85 ms) rides out main thread stalls.
    return new AudioContext({ latencyHint: 'playback' })
  }

  /** Open the device during shader compilation. No sources or mixer until Start. */
  preparePlayback() {
    if (this.ctx || this.muted || typeof AudioContext === 'undefined') return
    try {
      const ctx = this.ctx = this.playback()
      // Explicitly suspend even if autoplay is allowed by the launcher.
      void ctx.suspend().then(() => {
        if (this.ctx !== ctx || this.mix || this.muted) return
        // Fill the buffers during shader compilation. Start never waits for
        // suspension or preparation and can create the same buffers on demand.
        try {
          cabinResponse(ctx)
          radioHiss(ctx)
          radioCrackle(ctx)
          damageNoise(ctx)
        } catch {
          // An unavailable buffer can be retried on its first use.
        }
      }, () => {
        if (this.ctx === ctx && !this.mix) this.stop()
      })
    } catch {
      // Some browsers require a gesture even to open the device.
      this.stop()
    }
  }

  start() {
    if (typeof AudioContext === 'undefined' || (this.ctx && !(this.ctx instanceof AudioContext))) return
    if (this.ctx?.state === 'closed') this.stop()
    try {
      const ctx = this.ctx ?? this.playback()
      if (!this.mix) void this.attach(ctx)
      // Request playback in this gesture, even if suspension is still pending.
      // A browser denial leaves the graph intact for the next gesture.
      void ctx.resume().catch(() => {})
    } catch {
      this.stop()
    }
  }

  /**
   * Builds the mix and the synth on a context; resolves when the worklet is running. Use with an
   * OfflineAudioContext to render to a buffer.
   */
  attach(ctx: BaseAudioContext) {
    if (this.ctx && !this.mix && this.ctx !== ctx) this.stop()
    this.ctx = ctx
    const mix = (this.mix = new Mixer(ctx))
    mix.muted = this._muted
    mix.volume = this._volume
    mix.refresh()
    this.last = ctx.currentTime
    const url = URL.createObjectURL(new Blob([workletSource()], { type: 'text/javascript' }))
    this.loading = ctx.audioWorklet
      .addModule(url)
      .then(() => {
        if (this.ctx === ctx) this.build(ctx, mix)
      })
      .catch((error: unknown) => console.warn('Engine sound unavailable', error))
      .finally(() => URL.revokeObjectURL(url))
    return this.loading
  }

  /**
   * Puts the engine straight into steady running for this state, warm, with no start sequence:
   * for a live reload or a restored game mid-flight.
   */
  settle(state: AudioState) {
    const speed = Number.isFinite(state.speed) ? Math.max(0, state.speed) : 0
    this.engine.set('running', targetRpm(clamp01(state.power), speed, true, state))
  }

  stop() {
    this.synth?.disconnect()
    for (const n of this.nodes) n.disconnect()
    this.mix?.dispose()
    if (typeof AudioContext !== 'undefined' && this.ctx instanceof AudioContext && this.ctx.state !== 'closed')
      void this.ctx.close().catch(() => {})
    this.ctx = this.mix = this.synth = this.airGain = this.structure = undefined
    this.params = {}
    this.paramLast = {}
    this.voices = []
    this.group = []
    this.nodes = []
    this.lastPlaying = undefined
    this.panning = undefined
    this.lastAirGain = this.lastStructure = NaN
  }

  // Controls arrive once per frame. Each glides toward its new value over at least half a frame,
  // so at 15 fps rpm and wheel speed sweep smoothly instead of stepping 15 times a second.
  private setParam(name: Control, value: number, t: number, tau: number, eps: number) {
    // An AudioParam throws on NaN or Infinity; hold the last good value instead.
    if (!Number.isFinite(value)) return
    const prev = this.paramLast[name]
    // Always schedule an exact return to 0 from a nonzero target so weather/fades never stall above silence.
    if (prev !== undefined && (value === prev || (value !== 0 && Math.abs(value - prev) <= eps))) return
    this.paramLast[name] = value
    this.params[name]!.setTargetAtTime(value, t, Math.max(tau, this.frame * 0.5))
  }

  private setExact(name: Control, value: number, t: number) {
    if (this.paramLast[name] === value) return
    this.paramLast[name] = value
    this.params[name]!.setValueAtTime(value, t)
  }

  update(power: number, speed: number, run: boolean): void
  update(state: AudioState): void
  update(a: number | AudioState, speed = 0, run = true) {
    let state: AudioState
    if (typeof a === 'number') {
      state = this.fallbackState
      state.power = a
      state.speed = speed
      state.run = run
    } else {
      state = a
    }
    const ctx = this.ctx,
      mix = this.mix
    if (!ctx || !mix) return
    const t = ctx.currentTime
    const dt = Math.min(0.25, Math.max(0, t - this.last))
    this.last = t
    // Long frames lengthen the glides at once; a run of fast frames shortens them gradually.
    if (dt > 0) this.frame += (Math.min(0.12, dt) - this.frame) * (dt > this.frame ? 0.6 : 0.1)
    const playing = state.run ?? true
    if (playing !== this.lastPlaying && this.group.length) {
      this.lastPlaying = playing
      const target = playing ? 1 : 0
      for (const g of this.group) g.gain.setTargetAtTime(target, t, 0.06)
    }
    if (!playing || !this.synth) return

    const air = Math.max(0, finite(state.speed))
    const ground = state.ground ?? air < 1
    let out: EngineOutput
    if (state.drive) {
      out = state.drive
    } else {
      const inp = this.engineInput
      inp.on = state.engine ?? true
      inp.throttle = clamp01(state.power)
      inp.airspeed = air
      inp.crash = !!state.crash
      inp.mixture = state.mixture
      inp.carbHeat = state.carbHeat
      inp.icing = state.icing
      inp.roughness = state.roughness
      out = this.engine.step(dt, inp)
    }
    this.engineOut = out

    // Yaw rate from heading, for the prop's once-per-rev wobble.
    if (state.heading !== undefined && this.lastHeading !== undefined && dt > 0) {
      const turn = Math.atan2(Math.sin(state.heading - this.lastHeading), Math.cos(state.heading - this.lastHeading))
      this.yawRate += (turn / dt - this.yawRate) * Math.min(1, dt * 8)
    }
    this.lastHeading = state.heading
    const angle = (state.pitch ?? 0) - Math.atan2(state.vy ?? 0, Math.max(1, air))
    const asym = clamp01(Math.abs(this.yawRate) * 1.4 + clamp01((angle - 0.05) * 3) * 0.6)

    if (state.ground !== undefined) {
      if (state.ground && this.lastGround === false) this.impacts++
      this.lastGround = state.ground
    }
    this.setParam('rpm', out.rpm, t, 0.02, 1.5)
    this.setParam('combustion', out.combustion, t, 0.03, 0.002)
    this.setParam('rough', out.rough, t, 0.1, 0.002)
    this.setParam('starter', out.starter, t, 0.02, 0.002)
    this.setParam('cooling', out.cooling, t, 0.3, 0.05)
    this.setParam('throttle', clamp01(state.power), t, 0.05, 0.002)
    this.setParam('airspeed', air, t, 0.1, 0.05)
    this.setParam('load', propLoad(out.rpm, air), t, 0.1, 0.003)
    this.setParam('asym', asym, t, 0.15, 0.005)
    this.setParam('door', clamp01(state.door ?? 0), t, 0.2, 0.002)
    for (const [i, side] of wheelSuffixes.entries()) {
      const wheel = state.wheels?.[i]
      const surface = wheel?.surface
      const kind = surface?.kind ?? (state.surface === 'rough' ? 'tundra' : state.surface ?? 'gravel')
      const [hz, q, gain] = textures[kind]
      const speed = wheel?.speed ?? (ground && i < 2 ? Math.max(0, state.groundSpeed ?? air) : 0)
      const pressure = wheel ? Math.sqrt(clamp01(wheel.load / 3400)) : 1
      const chatter = i === 2 && wheel ? clamp01(Math.abs(wheel.compressionVel)) * 0.5 : 0
      this.setParam(`wheel${side}`, speed, t, 0.02, 0.05)
      this.setParam(`pressure${side}`, pressure * 0.68, t, 0.02, 0.005)
      this.setParam(`gravel${side}`, kind === 'gravel' ? 1 : 0, t, 0.03, 0.002)
      this.setParam(`bumpy${side}`, clamp01((surface?.roughness ?? (kind === 'tundra' ? 1 : 0.18)) + chatter), t, 0.03, 0.005)
      this.setParam(`moisture${side}`, surface?.moisture ?? 0, t, 0.03, 0.005)
      this.setParam(`scrub${side}`, clamp01((wheel?.slip ?? 0) / 3), t, 0.02, 0.005)
      this.setParam(`textureHz${side}`, hz, t, 0.025, 1)
      this.setParam(`textureQ${side}`, q, t, 0.025, 0.001)
      this.setParam(`textureGain${side}`, gain, t, 0.025, 0.001)
      this.setParam(`brake${side}`, wheel?.brake ?? (i === 2 ? 0 : clamp01(Number(state.brake ?? 0))), t, 0.04, 0.002)
      if (wheel || i === 0) {
        if (wheel) {
          this.wheelImpactBase ??= state.wheels!.map((w) => w.impacts)
          if (wheel.impacts < this.wheelImpactBase[i]) this.wheelImpactBase[i] = wheel.impacts
          const count = wheel.impacts - this.wheelImpactBase[i]
          this.setExact(`impactLevel${side}`, count > 0 ? wheel.touchdown : 0, t)
          this.setExact(`impact${side}`, count, t)
        } else {
          this.setExact(`impactLevel${side}`, state.touchdown ?? 1, t)
          this.setExact(`impact${side}`, this.impacts, t)
        }
      }
    }
    this.setParam('stall', stallWarning(air, ground, state.pitch ?? 0, state.vy ?? 0, state.stallMargin), t, 0.04, 0.002)
    this.setExact('reed', this.stallWarning === 'reed' ? 1 : 0, t)
    // Weather changes over seconds; a sudden jump (a new preset, a reload) swells in, not clicks.
    this.setParam('rain', weatherLevel(state.rain), t, 0.4, 0.002)
    this.setParam('snow', weatherLevel(state.snow), t, 0.4, 0.002)
    this.setParam('wind', weatherLevel(state.wind), t, 0.4, 0.002)
    this.setParam('river', weatherLevel(state.river), t, 0.4, 0.002)
    const agl = state.altitudeAgl === undefined ? 0 : Number.isFinite(state.altitudeAgl) ? Math.max(0, state.altitudeAgl) : NaN
    this.setParam('agl', agl, t, 0.3, 0.5)

    this.place(state, t, dt)
  }

  // Positions every source relative to the listener's head and sets the cabin.
  private place(state: AudioState, t: number, dt: number) {
    const mix = this.mix!
    const head = state.listener
    const plane = state.aircraft
    const planeAt = this.planeAt
    const planeTurn = this.planeTurn
    if (plane) {
      planeAt.set(plane.position.x, plane.position.y, plane.position.z)
      planeTurn.set(plane.quaternion.x, plane.quaternion.y, plane.quaternion.z, plane.quaternion.w)
    } else {
      planeAt.set(0, 0, 0)
      planeTurn.set(0, 0, 0, 1)
    }
    const headAt = this.headAt
    const headTurn = this.headTurn
    const seatWorld = this.seatWorld.set(seat.x, seat.y, seat.z).applyQuaternion(planeTurn).add(planeAt)
    if (head) {
      headAt.set(head.position.x, head.position.y, head.position.z)
      headTurn.set(head.quaternion.x, head.quaternion.y, head.quaternion.z, head.quaternion.w)
    } else {
      headAt.copy(seatWorld)
      headTurn.copy(planeTurn)
    }
    const toHead = this.toHead.copy(headTurn).invert()
    const inside = state.inside ?? seatWorld.distanceToSquared(headAt) < 0.36
    const open = clamp01(state.door ?? 0)
    const cabin = inside ? 1 - 0.35 * open : 0
    mix.set(cabin, inside && this._headset)
    // Rain drums on the airframe over the seat; standing beside the airplane you still hear it
    // on the wing, and a few steps away only the rain in the open. Dry callers never touch shelter.
    if ((this.paramLast.rain ?? 0) > 0) {
      const shelter = inside ? 1 : 0.6 * clamp01(1 - (Math.sqrt(seatWorld.distanceToSquared(headAt)) - 1.5) / 6)
      this.setParam('shelter', shelter, t, 0.15, 0.005)
    }
    // HRTF places the airplane around you outside. In the seat every source is within arm's reach
    // and goes through the cabin anyway; equal-power panning costs a fraction of the audio thread.
    const panning: PanningModelType = inside ? 'equalpower' : 'HRTF'
    if (panning !== this.panning) {
      this.panning = panning
      for (const voice of this.voices) voice.panner.panningModel = panning
    }
    const planeMinusHead = this.planeMinusHead.subVectors(planeAt, headAt)
    const nose = this.nose
    if (!inside) nose.set(0, 0, -1).applyQuaternion(planeTurn)
    const tau = Math.max(0.02, Math.min(0.08, dt))
    const worldOffset = this.worldOffset
    const rel = this.rel
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i]
      const src = sources[voice.source]
      worldOffset.set(src.x, src.y, src.z).applyQuaternion(planeTurn).add(planeMinusHead)
      rel.copy(worldOffset).applyQuaternion(toHead)
      if (
        Math.abs(rel.x - voice.px) > 0.005 ||
        Math.abs(rel.y - voice.py) > 0.005 ||
        Math.abs(rel.z - voice.pz) > 0.005 ||
        Number.isNaN(voice.px)
      ) {
        voice.px = rel.x
        voice.py = rel.y
        voice.pz = rel.z
        voice.panner.positionX.setTargetAtTime(rel.x, t, tau)
        voice.panner.positionY.setTargetAtTime(rel.y, t, tau)
        voice.panner.positionZ.setTargetAtTime(rel.z, t, tau)
      }
      const distance = rel.length()
      const cutoff = absorptionCutoff(distance)
      if (Math.abs(cutoff - voice.cutoff) > 20) {
        voice.cutoff = cutoff
        voice.air.frequency.setTargetAtTime(cutoff, t, 0.1)
      }
      let shape = 1
      if (!inside && distance > 1e-5) {
        const cos = -(worldOffset.x * nose.x + worldOffset.y * nose.y + worldOffset.z * nose.z) / distance
        shape = directivity(voice.source, Math.acos(Math.max(-1, Math.min(1, cos))))
      }
      const g = shape * voice.level
      if (Math.abs(g - voice.gainVal) > 0.002) {
        voice.gainVal = g
        voice.gain.gain.setTargetAtTime(g, t, 0.1)
      }
    }
    // Wind and structure-borne engine rumble belong to the seat; from outside they fade.
    const nextAir = level.air * (inside ? 1 : 0.2)
    if (this.airGain && Math.abs(nextAir - this.lastAirGain) > 0.001) {
      this.lastAirGain = nextAir
      this.airGain.gain.setTargetAtTime(nextAir, t, 0.1)
    }
    const nextStructure = inside ? 0.25 : 0
    if (this.structure && Math.abs(nextStructure - this.lastStructure) > 0.001) {
      this.lastStructure = nextStructure
      this.structure.gain.setTargetAtTime(nextStructure, t, 0.1)
    }
  }

  private build(ctx: BaseAudioContext, mix: Mixer) {
    const synth = (this.synth = new AudioWorkletNode(ctx, processorName, {
      numberOfInputs: 0,
      numberOfOutputs: outputs.length,
      outputChannelCount: outputs.map(([, channels]) => channels),
    }))
    this.params = {}
    this.paramLast = {}
    this.panning = undefined
    for (const name of controls) {
      const param = synth.parameters.get(name)!
      param.value = 0
      this.params[name] = param
      this.paramLast[name] = 0
    }
    const track = <T extends AudioNode>(n: T) => (this.nodes.push(n), n)
    const groups: Partial<Record<Bus, GainNode>> = {}
    const groupFor = (bus: Bus) => {
      if (!groups[bus]) {
        const g = track(ctx.createGain())
        g.connect(mix.bus[bus])
        groups[bus] = g
        this.group.push(g)
      }
      return groups[bus]!
    }
    const exhaust = track(ctx.createChannelSplitter(2))
    synth.connect(exhaust, 0)
    const gear = track(ctx.createChannelSplitter(3))
    synth.connect(gear, 4)
    for (const p of panned) {
      const gain = track(ctx.createGain())
      gain.gain.value = p.gain
      gain.channelCount = 1
      gain.channelCountMode = 'explicit'
      if (p.output === 0) exhaust.connect(gain, p.channel)
      else if (p.output === 4) gear.connect(gain, p.channel)
      else synth.connect(gain, p.output)
      const air = track(ctx.createBiquadFilter())
      air.type = 'lowpass'
      air.frequency.value = 20000
      air.Q.value = 0.5
      const panner = track(new PannerNode(ctx, {
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 3,
        rolloffFactor: 1,
        maxDistance: 10000,
      }))
      gain.connect(air).connect(panner).connect(groupFor(p.bus))
      this.voices.push({
        source: p.source,
        level: p.gain,
        gain,
        air,
        panner,
        px: NaN,
        py: NaN,
        pz: NaN,
        cutoff: 20000,
        gainVal: p.gain,
      })
    }
    // The airframe shakes with the engine: low rumble felt through the seat, not from a direction.
    const structure = (this.structure = track(ctx.createGain()))
    structure.gain.value = 0.25
    this.lastStructure = 0.25
    const rumble = track(ctx.createBiquadFilter())
    rumble.type = 'lowpass'
    rumble.frequency.value = 160
    exhaust.connect(rumble, 0)
    exhaust.connect(rumble, 1)
    rumble.connect(structure).connect(groupFor('engine'))
    const airGain = (this.airGain = track(ctx.createGain()))
    airGain.gain.value = level.air
    this.lastAirGain = level.air
    this.lastPlaying = undefined
    synth.connect(airGain, 3).connect(groupFor('environment'))
    const weather = track(ctx.createGain())
    weather.gain.value = level.weather
    synth.connect(weather, 6).connect(groupFor('environment'))
  }
}
