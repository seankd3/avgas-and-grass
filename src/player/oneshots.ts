// The walk's one-shots (gunshots, gun handling, footsteps, the door) play on their own
// low-latency AudioContext, so a shot is heard on the frame its flash is drawn. The game's main
// context keeps a long output buffer to ride out slow frames; one-shots are scheduled the moment
// they happen and need no such cushion.
//
// The context's destination is a limiter, so a volley of shots cannot clip: anything connected
// to `ctx.destination` on this context goes through it.
import { comfort } from '../ui/comfort'

export function oneShots(main: () => AudioContext | undefined) {
  let ctx: AudioContext | undefined
  let level: GainNode | undefined // the player's world volume
  function open() {
    const c = new AudioContext({ latencyHint: 'interactive' })
    const out = c.destination
    const limiter = c.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.001
    limiter.release.value = 0.12
    level = c.createGain()
    level.gain.value = comfort.world
    limiter.connect(level).connect(out)
    Object.defineProperty(c, 'destination', { value: limiter })
    return c
  }
  return {
    // Silent until the game's audio has been started by a click or a key press; then opens and
    // stays put, so the sounds' buses are built once. Falls back to the main context if a second
    // one cannot be made.
    context(): AudioContext | undefined {
      if (ctx) {
        if (ctx.state === 'suspended') void ctx.resume()
        if (level) level.gain.value = comfort.world
        return ctx
      }
      const m = main()
      if (!m || m.state !== 'running') return undefined
      try {
        ctx = open()
      } catch {
        return m
      }
      return ctx
    },
    dispose() {
      void ctx?.close()
      ctx = undefined
    },
  }
}
