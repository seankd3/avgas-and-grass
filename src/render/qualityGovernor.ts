// Hysteresis-based adaptive world-pass resolution governor, adapted from felixpy/tailfin's
// flight-quality.ts. Evaluates 75th-percentile GPU frame time over 60-frame windows so isolated
// tile-upload spikes never trigger oscillation, demotes quickly under sustained GPU load, and
// requires sustained headroom (3x longer after a failed promotion) before stepping back up.
//
// A lower resolution has to earn its blur. The window after each drop is compared with the one
// before it, and a drop that did not make the frame measurably cheaper is undone. The work is then
// not in the pixels, so the scale holds until the load itself changes.

export const SCALE_STEPS = [0.5, 0.62, 0.75, 0.88, 1.0] as const

export type GovernorStatus = {
  readonly scale: number
  readonly stepIndex: number
  readonly p75Ms: number | null
}

export type GovernorOptions = {
  readonly targetHighMs?: number
  readonly emergencyMs?: number
  readonly targetLowMs?: number
  readonly windowFrames?: number
  readonly settleMs?: number
  /** The share of GPU time a drop must save to be kept. */
  readonly worthwhile?: number
}

export function createQualityGovernor(
  onScale: (scale: number, status: GovernorStatus) => void,
  opts: GovernorOptions = {},
) {
  const targetHighMs = opts.targetHighMs ?? 13.0
  const emergencyMs = opts.emergencyMs ?? 17.5
  const targetLowMs = opts.targetLowMs ?? 9.2
  const windowFrames = opts.windowFrames ?? 60
  const initialSettleMs = opts.settleMs ?? 3000

  let stepIndex = SCALE_STEPS.length - 1
  let p75Ms: number | null = null
  let settleRemainingMs = initialSettleMs
  let overload = 0
  let headroom = 0
  let failedUpgrade: number | null = null
  const worthwhile = opts.worthwhile ?? 0.05
  const changed = 0.25 // the share the load must move by before a futile drop is tried again
  let trial: number | null = null // GPU time just before the drop now being judged
  let futile: number | null = null // GPU time a drop did not help with
  const samples: number[] = []

  const status = (): GovernorStatus => ({
    scale: SCALE_STEPS[stepIndex],
    stepIndex,
    p75Ms,
  })

  function observe(gpuMs: number, dtMs: number) {
    if (!Number.isFinite(gpuMs) || gpuMs <= 0) return
    if (settleRemainingMs > 0) {
      settleRemainingMs -= Math.max(0, Math.min(100, dtMs))
      return
    }
    // Cap extreme positive timings instead of dropping them so sustained heavy overload
    // still triggers demotion while p75 naturally rejects isolated spikes.
    samples.push(Math.min(gpuMs, 180))
    if (samples.length < windowFrames) return
    samples.sort((a, b) => a - b)
    p75Ms = samples[Math.floor((windowFrames - 1) * 0.75)]
    samples.length = 0

    if (trial !== null) {
      const helped = p75Ms < trial * (1 - worthwhile)
      if (!helped) futile = p75Ms
      trial = null
      if (!helped) return move(stepIndex + 1, initialSettleMs)
    }
    if (futile !== null && Math.abs(p75Ms - futile) > changed * futile) futile = null

    overload = p75Ms > targetHighMs ? overload + 1 : 0
    headroom = p75Ms < targetLowMs ? headroom + 1 : 0

    if (stepIndex > 0 && futile === null && (overload >= 2 || p75Ms > emergencyMs)) {
      // Remember any demoted tier so re-entering it requires 3x sustained headroom.
      failedUpgrade = stepIndex
      trial = p75Ms
      move(stepIndex - 1, 4000)
    } else if (
      stepIndex < SCALE_STEPS.length - 1 &&
      headroom >= (stepIndex + 1 === failedUpgrade ? 12 : 4)
    ) {
      move(stepIndex + 1, 4500)
    }
  }
  function move(next: number, settle: number) {
    stepIndex = next
    settleRemainingMs = settle
    overload = 0
    headroom = 0
    onScale(SCALE_STEPS[stepIndex], status())
  }

  return { observe, status }
}
