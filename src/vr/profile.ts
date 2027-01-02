// Hardware detection, display-rate selection, and zero-hitch adaptive pacing
// for standalone mobile VR headsets (Quest 3).
// Desktop WebGL keeps its existing quality tiers untouched; this profile applies
// only when running on a standalone headset or inside an active WebXR session.

export type VRProfile = {
  readonly standalone: boolean
  /** WebXR fixed foveation level [0..1]. Quest 3 hardware FFR cuts peripheral fill ~35-45%. */
  readonly foveation: number
  /** Projection layer scale factor [0.55..1.0]. Quest 3 native is ~2064x2208/eye. */
  readonly framebufferScale: number
  /** Preferred display refresh rate in Hz (requests highest smooth headset rate up to max). */
  readonly targetFrameRate: number
  /** Direct sky volumetric cloud step multiplier (1.0 desktop, ~0.35 standalone Quest 3). */
  readonly cloudBudget: number
  /** Frames between planar river mirror refreshes while presenting in XR. */
  readonly reflectionCadence: number
  /** Minimum frames between shadow map updates in XR (staggered across frames). */
  readonly shadowStride: number
  /** Stereo clip planes (kept constant per frame so WebXR updateRenderState never thrashes). */
  readonly near: number
  readonly far: number
}

export type VRPacingTier = {
  readonly foveation: number
  readonly cloudBudget: number
  readonly reflectionCadence: number
  readonly shadowStride: number
}

const STANDALONE_VR_RE = /OculusBrowser|Quest|Pico|Mobile VR/i

export function isStandaloneVR(userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return STANDALONE_VR_RE.test(userAgent)
}

export function clampVRScale(scale: number): number {
  if (!Number.isFinite(scale)) return 0.85
  return Math.max(0.55, Math.min(1, scale))
}

export function vrProfile(standalone: boolean, scale = 0.85): VRProfile {
  return {
    standalone,
    foveation: standalone ? 1.0 : 0.65,
    framebufferScale: clampVRScale(scale),
    targetFrameRate: standalone ? 90 : 120,
    cloudBudget: standalone ? 0.35 : 0.65,
    reflectionCadence: standalone ? 16 : 6,
    shadowStride: standalone ? 2 : 1,
    near: 0.045,
    far: standalone ? 24000 : 36000,
  }
}

/**
 * Pick the highest supported refresh rate up to `preferred` (or the highest
 * available when `preferred` is Infinity), falling back to the closest rate.
 */
export function chooseTargetFrameRate(supported: ArrayLike<number> | undefined, preferred: number): number | undefined {
  if (!supported || supported.length === 0) return undefined
  let bestAtOrBelow: number | undefined
  let closest: number | undefined
  let bestDiff = Infinity
  for (let i = 0; i < supported.length; i++) {
    const rate = supported[i]
    if (!Number.isFinite(rate) || rate <= 0) continue
    if (rate <= preferred + 0.5 && (bestAtOrBelow === undefined || rate > bestAtOrBelow)) {
      bestAtOrBelow = rate
    }
    const diff = Math.abs(rate - preferred)
    if (diff < bestDiff) {
      bestDiff = diff
      closest = rate
    }
  }
  return bestAtOrBelow ?? closest
}

const STANDALONE_TIERS: readonly VRPacingTier[] = [
  { foveation: 0.75, cloudBudget: 0.5, reflectionCadence: 12, shadowStride: 2 },
  { foveation: 1.0, cloudBudget: 0.35, reflectionCadence: 18, shadowStride: 2 },
  { foveation: 1.0, cloudBudget: 0.25, reflectionCadence: 32, shadowStride: 3 },
  { foveation: 1.0, cloudBudget: 0.2, reflectionCadence: 60, shadowStride: 4 },
]

const DESKTOP_XR_TIERS: readonly VRPacingTier[] = [
  { foveation: 0.5, cloudBudget: 0.75, reflectionCadence: 4, shadowStride: 1 },
  { foveation: 0.75, cloudBudget: 0.55, reflectionCadence: 8, shadowStride: 2 },
  { foveation: 1.0, cloudBudget: 0.35, reflectionCadence: 16, shadowStride: 2 },
]

/**
 * Zero-allocation adaptive VR frame-time pacer.
 * Watches rolling XR frame intervals and CPU times, stepping between zero-hitch
 * runtime knobs (foveation, cloud raymarch budget, reflection cadence, shadow
 * stagger) without triggering shader recompiles or render-target reallocations.
 */
export function createVRPacer(standalone: boolean, targetHz: number) {
  const tiers = standalone ? STANDALONE_TIERS : DESKTOP_XR_TIERS
  let index = standalone ? 1 : 0
  let hz = Number.isFinite(targetHz) && targetHz > 0 ? Math.max(45, Math.min(240, targetHz)) : 72
  let emaFrameMs = 1000 / hz
  let emaCpuMs = 4
  let overBudgetFrames = 0
  let underBudgetFrames = 0
  let cooldownFrames = 30

  function setTargetHz(nextHz: number) {
    if (!Number.isFinite(nextHz) || nextHz <= 0) return
    const clamped = Math.max(45, Math.min(240, nextHz))
    if (clamped === hz) return
    hz = clamped
    emaFrameMs = 1000 / hz
    overBudgetFrames = 0
    underBudgetFrames = 0
  }

  function reset(nextHz?: number) {
    index = standalone ? 1 : 0
    if (nextHz !== undefined) setTargetHz(nextHz)
    emaFrameMs = 1000 / hz
    emaCpuMs = 4
    overBudgetFrames = 0
    underBudgetFrames = 0
    cooldownFrames = 30
  }

  function observe(frameMs: number, cpuMs: number): VRPacingTier | null {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 120) return null
    emaFrameMs += (frameMs - emaFrameMs) * 0.12
    if (Number.isFinite(cpuMs) && cpuMs >= 0) emaCpuMs += (Math.min(cpuMs, 80) - emaCpuMs) * 0.12
    if (cooldownFrames > 0) {
      cooldownFrames--
      return null
    }
    const budgetMs = 1000 / hz
    // Demote promptly if rolling frame interval exceeds 1.12x refresh period or CPU eats >72% of budget.
    if (emaFrameMs > budgetMs * 1.12 || emaCpuMs > budgetMs * 0.72) {
      overBudgetFrames++
      underBudgetFrames = 0
      if (overBudgetFrames >= 12 && index < tiers.length - 1) {
        index++
        overBudgetFrames = 0
        cooldownFrames = 45
        return tiers[index]
      }
    } else if (emaFrameMs < budgetMs * 1.03 && emaCpuMs < budgetMs * 0.5) {
      underBudgetFrames++
      overBudgetFrames = 0
      // Require sustained headroom before promoting back up to prevent oscillation.
      if (underBudgetFrames >= 180 && index > 0) {
        index--
        underBudgetFrames = 0
        cooldownFrames = 90
        return tiers[index]
      }
    } else {
      overBudgetFrames = Math.max(0, overBudgetFrames - 1)
      underBudgetFrames = Math.max(0, underBudgetFrames - 1)
    }
    return null
  }

  return {
    get tier(): VRPacingTier {
      return tiers[index]
    },
    get tierIndex() {
      return index
    },
    get targetHz() {
      return hz
    },
    setTargetHz,
    reset,
    observe,
  }
}
