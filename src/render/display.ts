import type { WebGLRenderer } from 'three'

// Fractional scaling can put a CSS edge between physical pixels. Prefer the
// compositor's snapped size when available. Some emulated displays report the
// unscaled CSS size here, so reject discrepancies larger than a rounding error.
export function physicalPixels(css: number, dpr: number, snapped?: number) {
  const exact = css * dpr
  return snapped && Math.abs(snapped - exact) <= 1 ? snapped : Math.max(1, Math.round(exact))
}

export function watchDisplay(renderer: WebGLRenderer, surface: HTMLElement, resize: (aspect: number) => void) {
  let width = 0, height = 0, ratio = 0
  function sync(entry?: ResizeObserverEntry) {
    const w = entry?.contentRect.width ?? surface.clientWidth
    const h = entry?.contentRect.height ?? surface.clientHeight
    if (!w || !h) return
    const dpr = window.devicePixelRatio || 1
    const box = entry?.devicePixelContentBoxSize?.[0]
    const x = physicalPixels(w, dpr, box?.inlineSize)
    const y = physicalPixels(h, dpr, box?.blockSize)
    if (x === width && y === height && dpr === ratio) return
    width = x
    height = y
    ratio = dpr
    // Three floors logical size * DPR. Stay just inside the integer pixel
    // while preserving DPR for point sizes and other screen-space effects.
    renderer.setDrawingBufferSize((x + 1e-6) / dpr, (y + 1e-6) / dpr, dpr)
    resize(w / h)
  }
  const observer = new ResizeObserver(([entry]) => sync(entry))
  try {
    observer.observe(surface, { box: 'device-pixel-content-box' })
  } catch {
    observer.observe(surface)
  }
  // Moving between monitors can change DPR without a CSS resize.
  let media: MediaQueryList
  function watchRatio() {
    sync()
    media = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    media.addEventListener('change', watchRatio, { once: true })
  }
  watchRatio()
  return () => {
    observer.disconnect()
    media.removeEventListener('change', watchRatio)
  }
}
