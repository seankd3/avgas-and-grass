// Hardware detection and performance tuning for standalone mobile VR headsets (Quest 3).
// Desktop WebGL keeps its existing quality tiers untouched; this profile applies only
// when running on a standalone headset or inside an active WebXR session.

export type VRProfile = {
  readonly standalone: boolean
  /** WebXR fixed foveation level [0..1]. Quest 3 hardware FFR cuts peripheral fill ~35-45%. */
  readonly foveation: number
  /** Projection layer scale factor [0.55..1.0]. Quest 3 native is ~2064x2208/eye. */
  readonly framebufferScale: number
  /** Preferred display refresh rate in Hz (72 Hz gives a 13.88 ms frame budget on Quest 3). */
  readonly targetFrameRate: number
  /** Direct sky volumetric cloud step multiplier (1.0 desktop, 0.35 Quest 3). */
  readonly cloudBudget: number
  /** Frames between planar river mirror refreshes while presenting in XR. */
  readonly reflectionCadence: number
  /** Stereo clip planes (kept constant per frame so WebXR updateRenderState never thrashes). */
  readonly near: number
  readonly far: number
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
    targetFrameRate: standalone ? 72 : 90,
    cloudBudget: standalone ? 0.35 : 0.65,
    reflectionCadence: standalone ? 10 : 4,
    near: 0.045,
    far: standalone ? 24000 : 36000,
  }
}

export function chooseTargetFrameRate(supported: ArrayLike<number> | undefined, preferred: number): number | undefined {
  if (!supported || supported.length === 0) return undefined
  let exact = false
  let closest: number | undefined
  let bestDiff = Infinity
  for (let i = 0; i < supported.length; i++) {
    const rate = supported[i]
    if (!Number.isFinite(rate) || rate <= 0) continue
    if (Math.abs(rate - preferred) < 0.5) exact = true
    const diff = Math.abs(rate - preferred)
    if (diff < bestDiff) {
      bestDiff = diff
      closest = rate
    }
  }
  return exact ? preferred : closest
}
