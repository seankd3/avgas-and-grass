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
import { Mixer, type Bus } from './audio/mixer'
import { absorptionCutoff, directivity, seat, sources, type Pose, type Source } from './audio/space'
import { controls, outputs, processorName, workletSource, type Control } from './audio/synth'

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
  surface?: 'gravel' | 'rough' | 'grass' // under the wheels: a strip is gravel, off it is rough
  brake?: number | boolean // 0..1
  touchdown?: number // sink rate at the last touchdown, m/s (Plane.touchdown)
  vy?: number // vertical speed, m/s
  pitch?: number // rad, nose up positive
  heading?: number // rad; its rate gives yaw for the prop modulation
  door?: number // door or window open, 0..1
  inside?: boolean // seated in the cabin; defaults to whether the listener is at the seat
  listener?: Pose // the camera; defaults to the pilot's seat looking ahead
  aircraft?: Pose // the airplane's model root; needed with `listener`
}

// Output levels for each synth bus into the mix, tuned so cruise sits near -17 dBFS RMS in the
// cabin, idle about 13 dB lower, and only a hard landing reaches the limiter.
const level = { exhaust: 0.5, mechanical: 0.45, prop: 0.45, air: 0.5, ground: 0.65, warning: 0.3 }
const panned: { source: Source; output: number; channel: number; bus: Bus; gain: number }[] = [
  { source: 'stackLeft', output: 0, channel: 0, bus: 'engine', gain: level.exhaust },
  { source: 'stackRight', output: 0, channel: 1, bus: 'engine', gain: level.exhaust },
  { source: 'engine', output: 1, channel: 0, bus: 'engine', gain: level.mechanical },
  { source: 'prop', output: 2, channel: 0, bus: 'engine', gain: level.prop },
  { source: 'gear', output: 4, channel: 0, bus: 'environment', gain: level.ground },
  { source: 'stallHorn', output: 5, channel: 0, bus: 'effects', gain: level.warning },
]

type Voice = {
  source: Source
  level: number
  gain: GainNode
  air: BiquadFilterNode
  panner: PannerNode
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
  private voices: Voice[] = []
  private airGain?: GainNode
  private structure?: GainNode
  private group: GainNode[] = []
  private engine = new Engine()
  private engineOut?: EngineOutput
  private last = 0
  private lastHeading?: number
  private yawRate = 0
  private lastGround?: boolean
  private impacts = 0
  private loading?: Promise<void>
  private _muted = false
  private _headset = false
  private _volume = 1
  /** 'horn' for the Piper's electric stall horn, 'reed' for a reed whistle in the wing root. */
  stallWarning: 'horn' | 'reed' = 'horn'

  /** The game's audio context, once started. Weather and wildlife build their nodes on it. */
  get context() {
    return this.ctx as AudioContext | undefined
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

  start() {
    if (this.ctx) {
      if (this.ctx instanceof AudioContext) void this.ctx.resume()
      return
    }
    void this.attach(new AudioContext({ latencyHint: 'interactive' }))
  }

  /**
   * Builds the mix and the synth on a context; resolves when the worklet is running. Use with an
   * OfflineAudioContext to render to a buffer.
   */
  attach(ctx: BaseAudioContext) {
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
        URL.revokeObjectURL(url)
        if (this.ctx === ctx) this.build(ctx, mix)
      })
      .catch((error: unknown) => console.warn('Engine sound unavailable', error))
    return this.loading
  }

  /**
   * Puts the engine straight into steady running for this state, warm, with no start sequence:
   * for a live reload or a restored game mid-flight.
   */
  settle(state: AudioState) {
    this.engine.set('running', targetRpm(clamp01(state.power), Math.max(0, state.speed), true, state))
  }

  stop() {
    this.synth?.disconnect()
    this.mix?.dispose()
    if (this.ctx instanceof AudioContext) void this.ctx.close()
    this.ctx = this.mix = this.synth = undefined
    this.voices = []
    this.group = []
  }

  update(power: number, speed: number, run: boolean): void
  update(state: AudioState): void
  update(a: number | AudioState, speed = 0, run = true) {
    const state: AudioState = typeof a === 'number' ? { power: a, speed, run } : a
    const ctx = this.ctx,
      mix = this.mix
    if (!ctx || !mix) return
    const t = ctx.currentTime
    const dt = Math.min(0.25, Math.max(0, t - this.last))
    this.last = t
    const playing = state.run ?? true
    for (const g of this.group) g.gain.setTargetAtTime(playing ? 1 : 0, t, 0.06)
    if (!playing || !this.synth) return

    const air = Math.max(0, state.speed)
    const ground = state.ground ?? air < 1
    const out = (this.engineOut =
      state.drive ??
      this.engine.step(dt, {
        ...state,
        on: state.engine ?? true,
        throttle: clamp01(state.power),
        airspeed: air,
      }))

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
    const surface = state.surface ?? 'gravel'
    const set = (name: Control, value: number, tau = 0.03) =>
      this.synth!.parameters.get(name)!.setTargetAtTime(value, t, tau)
    set('rpm', out.rpm, 0.02)
    set('combustion', out.combustion)
    set('rough', out.rough, 0.1)
    set('starter', out.starter, 0.02)
    set('cooling', out.cooling, 0.3)
    set('throttle', clamp01(state.power), 0.05)
    set('airspeed', air, 0.1)
    set('load', propLoad(out.rpm, air), 0.1)
    set('asym', asym, 0.15)
    set('door', clamp01(state.door ?? 0), 0.2)
    set('wheel', ground ? air : 0, 0.02)
    set('gravel', ground && surface === 'gravel' ? 1 : 0, 0.05)
    set('bumpy', !ground ? 0 : surface === 'rough' ? 1 : surface === 'grass' ? 0.45 : 0.18, 0.05)
    set('brake', clamp01(Number(state.brake ?? 0)), 0.04)
    set('stall', stallWarning(air, ground, state.pitch ?? 0, state.vy ?? 0), 0.04)
    this.synth.parameters.get('reed')!.setValueAtTime(this.stallWarning === 'reed' ? 1 : 0, t)
    this.synth.parameters.get('impactLevel')!.setValueAtTime(state.touchdown ?? 1, t)
    this.synth.parameters.get('impact')!.setValueAtTime(this.impacts, t)

    this.place(state, t, dt)
  }

  // Positions every source relative to the listener's head and sets the cabin.
  private place(state: AudioState, t: number, dt: number) {
    const mix = this.mix!
    const head = state.listener
    const plane = state.aircraft
    const planeAt = plane ? v3(plane.position) : new Vector3()
    const planeTurn = plane ? q4(plane.quaternion) : new Quaternion()
    const headAt = head ? v3(head.position) : v3(seat).applyQuaternion(planeTurn).add(planeAt)
    const headTurn = head ? q4(head.quaternion) : planeTurn.clone()
    const toHead = headTurn.clone().invert()
    const seated = v3(seat).applyQuaternion(planeTurn).add(planeAt).distanceTo(headAt)
    const inside = state.inside ?? seated < 0.6
    const open = clamp01(state.door ?? 0)
    const cabin = inside ? 1 - 0.35 * open : 0
    mix.set(cabin, inside && this._headset)
    const nose = new Vector3(0, 0, -1).applyQuaternion(planeTurn)
    const tau = Math.max(0.02, Math.min(0.08, dt))
    for (const voice of this.voices) {
      const world = v3(sources[voice.source]).applyQuaternion(planeTurn).add(planeAt)
      const rel = world.clone().sub(headAt).applyQuaternion(toHead)
      const distance = rel.length()
      voice.panner.positionX.setTargetAtTime(rel.x, t, tau)
      voice.panner.positionY.setTargetAtTime(rel.y, t, tau)
      voice.panner.positionZ.setTargetAtTime(rel.z, t, tau)
      voice.air.frequency.setTargetAtTime(absorptionCutoff(distance), t, 0.1)
      const toListener = headAt.clone().sub(world).normalize()
      const facing = Math.acos(Math.max(-1, Math.min(1, toListener.dot(nose))))
      const shape = inside ? 1 : directivity(voice.source, facing)
      voice.gain.gain.setTargetAtTime(shape * voice.level, t, 0.1)
    }
    // Wind and structure-borne engine rumble belong to the seat; from outside they fade.
    this.airGain?.gain.setTargetAtTime(level.air * (inside ? 1 : 0.2), t, 0.1)
    this.structure?.gain.setTargetAtTime(inside ? 0.25 : 0, t, 0.1)
  }

  private build(ctx: BaseAudioContext, mix: Mixer) {
    const synth = (this.synth = new AudioWorkletNode(ctx, processorName, {
      numberOfInputs: 0,
      numberOfOutputs: outputs.length,
      outputChannelCount: outputs.map(([, channels]) => channels),
    }))
    for (const name of controls) synth.parameters.get(name)!.value = 0
    const groups: Partial<Record<Bus, GainNode>> = {}
    const groupFor = (bus: Bus) => {
      if (!groups[bus]) {
        const g = ctx.createGain()
        g.connect(mix.bus[bus])
        groups[bus] = g
        this.group.push(g)
      }
      return groups[bus]!
    }
    const exhaust = ctx.createChannelSplitter(2)
    synth.connect(exhaust, 0)
    for (const p of panned) {
      const gain = ctx.createGain()
      gain.gain.value = p.gain
      gain.channelCount = 1
      gain.channelCountMode = 'explicit'
      if (p.output === 0) exhaust.connect(gain, p.channel)
      else synth.connect(gain, p.output)
      const air = ctx.createBiquadFilter()
      air.type = 'lowpass'
      air.frequency.value = 20000
      air.Q.value = 0.5
      const panner = new PannerNode(ctx, {
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 3,
        rolloffFactor: 1,
        maxDistance: 10000,
      })
      gain.connect(air).connect(panner).connect(groupFor(p.bus))
      this.voices.push({ source: p.source, level: p.gain, gain, air, panner })
    }
    // The airframe shakes with the engine: low rumble felt through the seat, not from a direction.
    const structure = (this.structure = ctx.createGain())
    structure.gain.value = 0.25
    const rumble = ctx.createBiquadFilter()
    rumble.type = 'lowpass'
    rumble.frequency.value = 160
    exhaust.connect(rumble, 0)
    exhaust.connect(rumble, 1)
    rumble.connect(structure).connect(groupFor('engine'))
    const airGain = (this.airGain = ctx.createGain())
    airGain.gain.value = level.air
    synth.connect(airGain, 3).connect(groupFor('environment'))
  }
}

const v3 = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z)
const q4 = (q: { x: number; y: number; z: number; w: number }) => new Quaternion(q.x, q.y, q.z, q.w)
