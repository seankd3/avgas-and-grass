export function captureTimeout(fallback) {
  const ms = Number(process.env.GG_CAPTURE_TIMEOUT_MS)
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 2147483647) return fallback
  return ms
}

// Called after load/launch or a stage lock. Older comparison builds have no
// handshake. Only those builds use the original fixed warmup.
export async function waitForScene(page, { warmup = 0, legacyMs, legacyFrames = warmup } = {}) {
  if (!await page.evaluate(() => typeof window.__gg?.ready === 'function')) {
    if (legacyMs !== undefined) return page.waitForTimeout(legacyMs)
    return page.evaluate(n => window.__gg.stage.waitFrames(n), legacyFrames)
  }
  try {
    await page.waitForFunction(minimum => {
      const state = window.__gg?.ready?.()
      return Boolean(state?.error || (state?.settled && state.frames >= minimum))
    }, warmup, { timeout: captureTimeout(120000) })
  } catch (cause) {
    const state = await page.evaluate(() => JSON.stringify(window.__gg?.ready?.()))
    throw new Error(`${cause.message} The scene never settled: ${state}`, { cause })
  }
  const error = await page.evaluate(() => window.__gg?.ready?.()?.error ?? null)
  if (error) throw new Error(error)
}

// A moving practice approach can outrun the queues or land during warmup.
// Install the spawn hold BEFORE clicking so no physics frame advances first.
export async function prepareScenario(page, selector, legacyMs) {
  const held = await page.evaluate(() => {
    const gg = window.__gg
    if (!gg?.ready || !gg.stage?.lock) return false
    gg.stage.lock({ holdPlane() {} })
    return true
  })
  try {
    await page.click(selector)
    await waitForScene(page, { legacyMs })
  } finally {
    if (held) await page.evaluate(() => window.__gg.stage.lock(null))
  }
}
