// EXT_disjoint_timer_query ends before browser composition and display
// offload. Measure actual animation intervals separately. Don't resize the
// drawing buffer in response to a single long frame or in a paused menu.
export function presentationScale() {
  let elapsed = 0, frames = 0, stable = 0
  let scale = 1
  return (dt: number, pixels: number) => {
    if (dt <= 0) {
      elapsed = frames = stable = 0
      return scale
    }
    frames++
    elapsed += Math.min(dt, 0.06)
    if (elapsed < 1.2) return scale
    const fps = frames / elapsed
    stable = fps >= 58 ? stable + elapsed : 0
    elapsed = frames = 0
    // Below about 1080p the loss of gauge legibility outweighs the gain.
    const floor = Math.min(1, Math.max(0.5, Math.sqrt(1920 * 1080 / pixels)))
    if (fps < 51) scale *= 0.75
    if (stable >= 15) {
      scale /= 0.75
      stable = 0
    }
    return scale = Math.max(floor, Math.min(1, scale))
  }
}
