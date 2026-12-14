export class Sound {
  private ctx?: AudioContext
  get context() { return this.ctx }
  private motor?: GainNode
  private wind?: GainNode
  private tone?: OscillatorNode
  muted = false
  start() {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const ctx = (this.ctx = new AudioContext())
    const motor = (this.motor = ctx.createGain()),
      wind = (this.wind = ctx.createGain())
    motor.gain.value = wind.gain.value = 0
    const filter = ctx.createBiquadFilter()
    filter.frequency.value = 280
    const tone = (this.tone = ctx.createOscillator())
    tone.type = 'sawtooth'
    tone.connect(filter).connect(motor).connect(ctx.destination)
    tone.start()
    const sample = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
    const data = sample.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const air = ctx.createBufferSource()
    air.buffer = sample
    air.loop = true
    const cutoff = ctx.createBiquadFilter()
    cutoff.frequency.value = 570
    air.connect(cutoff).connect(wind).connect(ctx.destination)
    air.start()
  }
  stop() {
    void this.ctx?.close()
    this.ctx = undefined
  }
  update(power: number, speed: number, run: boolean) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    const playing = run && !this.muted
    this.motor!.gain.setTargetAtTime(playing ? 0.068 + power * 0.112 : 0, t, 0.06)
    this.tone!.frequency.setTargetAtTime(27 + power * 61 + Math.sin(t * 5) * 0.78, t, 0.11)
    this.wind!.gain.setTargetAtTime(playing ? speed * 0.005 : 0, t, 0.2)
  }
}
