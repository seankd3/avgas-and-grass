import type * as T from 'three'

export type NativeDisplayMetrics = {
  readonly cssWidth: number
  readonly cssHeight: number
  readonly dpr: number
  readonly pixelWidth: number
  readonly pixelHeight: number
}

// Native display pixel ratio without capping or downscaling.
export function nativePixelRatio() {
  const dpr = globalThis.devicePixelRatio
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1
}

// Compute exact native physical pixel dimensions for a CSS surface without
// capping or downscaling DPR.
export function nativeDisplayMetrics(
  cssWidth: number,
  cssHeight: number,
  devicePixelWidth?: number,
  devicePixelHeight?: number,
): NativeDisplayMetrics {
  const dpr = nativePixelRatio()
  const w = Math.max(1, cssWidth)
  const h = Math.max(1, cssHeight)
  const expectedW = Math.max(1, Math.round(w * dpr))
  const expectedH = Math.max(1, Math.round(h * dpr))
  // Only adopt devicePixelContentBoxSize when it refines subpixel snapping of
  // cssSize * dpr (within 1 CSS pixel). Some compositors and emulated DPR modes
  // report unscaled CSS pixels in devicePixelContentBoxSize, which must never
  // downgrade the drawing buffer below native resolution.
  const tol = Math.max(2, Math.ceil(dpr))
  const trustDeviceBox =
    devicePixelWidth !== undefined &&
    devicePixelHeight !== undefined &&
    Math.abs(devicePixelWidth - expectedW) <= tol &&
    Math.abs(devicePixelHeight - expectedH) <= tol
  const pixelWidth = Math.max(1, Math.round(trustDeviceBox ? devicePixelWidth : expectedW))
  const pixelHeight = Math.max(1, Math.round(trustDeviceBox ? devicePixelHeight : expectedH))
  return { cssWidth: w, cssHeight: h, dpr, pixelWidth, pixelHeight }
}

export function applyNativeDrawingBuffer(
  renderer: Pick<T.WebGLRenderer, 'setDrawingBufferSize'>,
  metrics: NativeDisplayMetrics,
): NativeDisplayMetrics {
  renderer.setDrawingBufferSize(
    (metrics.pixelWidth + 1e-4) / metrics.dpr,
    (metrics.pixelHeight + 1e-4) / metrics.dpr,
    metrics.dpr,
  )
  return metrics
}

// Size a Three.js drawing buffer to the exact physical pixel dimensions of its
// surface while preserving `renderer.getPixelRatio() === dpr`. Adding a tiny
// epsilon before Three's internal `Math.floor(w * dpr)` prevents 1 px
// truncation on fractional scales such as 1.25, 1.5, or 1.6.
export function syncNativeDrawingBuffer(
  renderer: Pick<T.WebGLRenderer, 'setDrawingBufferSize'>,
  cssWidth: number,
  cssHeight: number,
  devicePixelWidth?: number,
  devicePixelHeight?: number,
): NativeDisplayMetrics {
  return applyNativeDrawingBuffer(
    renderer,
    nativeDisplayMetrics(cssWidth, cssHeight, devicePixelWidth, devicePixelHeight),
  )
}

// Watch both surface geometry (using exact device pixels when the browser
// supports `device-pixel-content-box`) and DPR changes across monitor moves,
// OS display scaling changes, and browser zoom.
export function watchNativeDisplay(
  element: Element,
  onResize: (devicePixelWidth?: number, devicePixelHeight?: number) => void,
) {
  let disposed = false
  let media: MediaQueryList | null = null
  const onDprChange = () => {
    if (disposed) return
    armDpr()
    onResize()
  }
  const armDpr = () => {
    media?.removeEventListener('change', onDprChange)
    if (typeof globalThis.matchMedia !== 'function') return
    const dpr = nativePixelRatio()
    const lo = Math.max(0.01, dpr - 1e-3)
    const hi = dpr + 1e-3
    media = globalThis.matchMedia(`(min-resolution: ${lo}dppx) and (max-resolution: ${hi}dppx)`)
    media.addEventListener('change', onDprChange, { once: true })
  }
  armDpr()

  let observer: ResizeObserver | null = null
  const onWindowResize = () => {
    if (!disposed) onResize()
  }
  if (typeof globalThis.ResizeObserver === 'function') {
    observer = new ResizeObserver((entries) => {
      if (disposed) return
      const entry = entries[entries.length - 1]
      const dp = entry?.devicePixelContentBoxSize?.[0]
      if (dp && dp.inlineSize > 0 && dp.blockSize > 0) {
        onResize(dp.inlineSize, dp.blockSize)
      } else {
        onResize()
      }
    })
    try {
      observer.observe(element, { box: 'device-pixel-content-box' })
    } catch {
      observer.observe(element)
    }
  } else if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', onWindowResize)
  }

  return () => {
    disposed = true
    media?.removeEventListener('change', onDprChange)
    media = null
    observer?.disconnect()
    observer = null
    if (typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('resize', onWindowResize)
    }
  }
}
