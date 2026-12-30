import { Quaternion, Vector3 } from 'three'
import { absorptionCutoff, sends, type Vec } from './space'

/** Whose ears a sound outdoors reaches. The cabin's walls hide what HRTF adds, and it is costly. */
export type Ear = { position: Vec; quaternion: Vec & { w: number }; cabin: boolean }

const at = new Vector3(),
  turn = new Quaternion()

/**
 * A sound with a place in the world, into a mixer bus. `place` follows the source and the
 * listener's head; call it every frame while the sound plays. Distance dulls it as air does, and
 * `level` sets how loud it arrives. Hills and rooms answer it.
 */
export function pointSource(ctx: BaseAudioContext, out: AudioNode, ear: Ear) {
  const air = ctx.createBiquadFilter(),
    gain = ctx.createGain(),
    panner = ctx.createPanner()
  air.type = 'lowpass'
  panner.panningModel = ear.cabin ? 'equalpower' : 'HRTF'
  // Loudness is the caller's: calls carry differently.
  panner.rolloffFactor = 0
  gain.gain.value = 0
  air.connect(gain).connect(panner).connect(out)
  // The land answers from its own direction, so it hears the call before the panner.
  gain.connect(sends(ctx).call)
  let placed = false
  return {
    input: air as AudioNode,
    place(source: Vec, ear: Ear, level: number, hidden = 0) {
      at.set(source.x - ear.position.x, source.y - ear.position.y, source.z - ear.position.z)
      const distance = at.length()
      at.applyQuaternion(turn.set(ear.quaternion.x, ear.quaternion.y, ear.quaternion.z, ear.quaternion.w).invert())
      // Something solid between lets the low notes round it.
      const cutoff = absorptionCutoff(distance) * (1 - 0.8 * hidden)
      const t = ctx.currentTime,
        to = (param: AudioParam, value: number, tau: number) =>
          placed ? param.setTargetAtTime(value, t, tau) : param.setValueAtTime(value, t)
      to(panner.positionX, at.x, 0.03)
      to(panner.positionY, at.y, 0.03)
      to(panner.positionZ, at.z, 0.03)
      to(air.frequency, cutoff, 0.1)
      to(gain.gain, level * (1 - 0.4 * hidden), 0.06)
      placed = true
      return distance
    },
    fade(tau = 0.03) {
      gain.gain.cancelScheduledValues(ctx.currentTime)
      gain.gain.setTargetAtTime(0, ctx.currentTime, tau)
    },
    disconnect() {
      air.disconnect()
      gain.disconnect()
      panner.disconnect()
    },
  }
}
