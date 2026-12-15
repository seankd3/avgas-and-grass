// Hysteresis-based adaptive world-pass resolution governor, adapted from felixpy/tailfin's
// flight-quality.ts. Evaluates 75th-percentile GPU frame time over 60-frame windows so isolated
// tile-upload spikes never trigger oscillation, demotes quickly under sustained GPU load, and
// requires sustained headroom (3x longer after a failed promotion) before stepping back up.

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

    overload = p75Ms > targetHighMs ? overload + 1 : 0
    headroom = p75Ms < targetLowMs ? headroom + 1 : 0

    let nextIndex = stepIndex
    if (stepIndex > 0 && (overload >= 2 || p75Ms > emergencyMs)) {
      // Remember any demoted tier so re-entering it requires 3x sustained headroom.
      failedUpgrade = stepIndex
      nextIndex = stepIndex - 1
      settleRemainingMs = 4000
    } else if (
      stepIndex < SCALE_STEPS.length - 1 &&
      headroom >= (stepIndex + 1 === failedUpgrade ? 12 : 4)
    ) {
      nextIndex = stepIndex + 1
      settleRemainingMs = 4500
    }

    if (nextIndex !== stepIndex) {
      stepIndex = nextIndex
      overload = 0
      headroom = 0
      onScale(SCALE_STEPS[stepIndex], status())
    }
  }

  return { observe, status }
}
