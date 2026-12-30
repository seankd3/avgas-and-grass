import type * as T from 'three'
import { message, scroll, type Message } from './display'
import { transceiver, type Finishes } from './model'
import { crackle, type Strike } from '../voice/fx'

export type Pilot = { viewRig: T.Group; finishes: Finishes; handsFree: boolean }
const standby = message('CREW   CH 07', 'STANDBY')
export class Inbox {
  private queue: Message[] = []
  private current?: Message
  private question?: Message
  private work?: Message
  private last = standby
  private fault?: Message
  private talking?: Message
  private manual = false
  protected available = false
  private elapsed = 0
  alert = false

  get line() { return this.question ?? this.current ?? this.fault ?? this.last }
  get raised() { return this.manual || !!this.question || !!this.current || this.queue.length > 0 }
  get row() { return this.raised ? scroll(this.line, this.elapsed) : 0 }
  get brightness() {
    // Light one reading cycle, even when a question remains unanswered
    // or the pilot keeps the set raised. Long messages get one full scroll.
    const active = this.question ?? this.current
    if (!active || this.elapsed >= active.duration) return 0
    return this.question && this.elapsed % 1 >= 0.66 ? 0.025 : 0.18
  }

  toggle() {
    this.manual = !this.manual
    if (!this.current && !this.question) this.elapsed = 0
  }

  remember(line: Message) { this.last = line }
  warning(text: string) { this.fault = text ? message('MIC', text) : undefined }

  working(text: string, initial = false) {
    // 'idle' and superseding work must also retire a waiting line.
    if (this.work) {
      this.queue = this.queue.filter(line => line !== this.work)
      if (this.current === this.work) this.current = undefined
      if (this.last === this.work) this.last = standby
    }
    this.work = text ? message('WORKING', text) : undefined
    if (this.work) {
      if (initial) this.remember(this.work)
      else this.receive(this.work)
    }
  }

  receive(line: Message) {
    this.queue.push(line)
    return line
  }

  ask(text?: string) {
    this.alert = !!text
    this.elapsed = 0
    this.question = text ? message('REPLY BY VOICE', text) : undefined
  }

  // Speech is independent of the hands. A queued update can overtake
  // a silent working line when its voice starts while the set is up.
  speaking(line?: Message) {
    this.talking = line
    if (!line || this.question || !this.available) return
    const index = this.queue.indexOf(line)
    if (index >= 0) this.queue.splice(index, 1)
    // If the player talked for longer than the display interval, bring
    // the update back for the read-out. Never resurrect a cleared ask.
    this.current = line
    this.elapsed = 0
  }

  tick(dt: number) {
    this.available = true
    this.elapsed += dt
    if (this.question) return
    if (this.current && this.elapsed >= this.current.duration && this.current !== this.talking) {
      this.last = this.current
      this.current = undefined
    }
    if (!this.current && this.queue.length) {
      this.current = this.queue.shift()
      this.elapsed = 0
    }
  }
}

// Short two-note selective call. Use the existing game audio context even
// with the mic off. No additional audio device, timer or synthesis queue.
function chirp(ctx: AudioContext, dest: AudioNode = ctx.destination) {
  const osc = ctx.createOscillator(), gain = ctx.createGain(), now = ctx.currentTime
  osc.frequency.setValueAtTime(1080, now)
  osc.frequency.setValueAtTime(1570, now + 0.095)
  gain.gain.setValueAtTime(0, now)
  gain.gain.linearRampToValueAtTime(0.065, now + 0.008)
  gain.gain.linearRampToValueAtTime(0, now + 0.085)
  gain.gain.linearRampToValueAtTime(0.065, now + 0.105)
  gain.gain.linearRampToValueAtTime(0, now + 0.235)
  osc.connect(gain).connect(dest)
  osc.onended = () => {
    osc.disconnect()
    gain.disconnect()
  }
  osc.start(now)
  osc.stop(now + 0.24)
}

export class CrewRadio extends Inbox {
  private lift = 0
  private time = 0
  led = 0
  private readonly set: ReturnType<typeof transceiver>

  constructor(mats: Finishes) {
    super()
    this.set = transceiver(mats)
  }

  frame(dt: number, walking: boolean, seated: boolean, pilot: Pilot, aircraft: T.Group, audio?: AudioContext, dest?: AudioNode) {
    if (this.alert && audio?.state === 'running') {
      chirp(audio, dest)
      this.alert = false
    }
    if (!seated && (!walking || !pilot.handsFree)) {
      this.lift = 0
      this.detach()
      return
    }
    this.tick(dt)
    this.lift = seated ? 0 : Math.min(1, Math.max(0, this.lift + (this.raised ? dt : -dt) * 3))
    if (!seated && !this.lift) return this.set.root.removeFromParent()
    const model = this.set
    const parent = seated ? aircraft : pilot.viewRig
    if (parent !== model.root.parent) {
      parent.add(model.root)
      model.mount(seated, pilot.finishes)
    }
    if (!seated) {
      parent.visible = true
      this.time += dt
      const down = 1 - this.lift * this.lift * (3 - 2 * this.lift)
      const breath = 0.0015 * Math.sin(this.time * 2.4)
      model.root.position.set(-0.159 - down * 0.06, -0.103 - down * 0.32 + breath, -0.29 - down * 0.06)
      model.root.rotation.set(-0.27 - down * 0.59, 0.48, 0.08 + down * 0.42, 'YXZ')
    }
    model.paint(this.line, this.row, this.brightness, this.led)
  }

  /** The handheld's speaker crackles too, while it is out: a small sound beside the aircraft's set. */
  strike(s: Strike, audio?: AudioContext, dest: AudioNode | undefined = audio?.destination) {
    if (this.available && dest && audio?.state === 'running') crackle(audio, dest, { ...s, power: s.power * 0.5 })
  }

  detach() {
    this.available = false
    this.set.root.removeFromParent()
  }
  dispose() { this.set.dispose() }
}
