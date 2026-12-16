// Called after load/launch or a stage lock. Older comparison builds have no
// handshake. Only those builds use the original fixed warmup.
export async function waitForScene(page, { warmup = 0, legacyMs, legacyFrames = warmup } = {}) {
  if (!await page.evaluate(() => typeof window.__gg?.ready === 'function')) {
    if (legacyMs !== undefined) return page.waitForTimeout(legacyMs)
    return page.evaluate(n => window.__gg.stage.waitFrames(n), legacyFrames)
  }
  await page.waitForFunction(minimum => {
    const state = window.__gg?.ready?.()
    return state?.settled && state.frames >= minimum
  }, warmup, { timeout: 120000 })
}

// A moving practice approach can outrun the queues or land during warmup.
// Hold the spawn only until the scene settles, outside the timed sample.
export async function prepareScenario(page, selector, legacyMs) {
  await page.click(selector)
  const held = await page.evaluate(() => {
    const gg = window.__gg
    if (!gg?.ready || !gg.stage?.lock) return false
    gg.stage.lock({ holdPlane() {} })
    return true
  })
  try {
    await waitForScene(page, { legacyMs })
  } finally {
    if (held) await page.evaluate(() => window.__gg.stage.lock(null))
  }
}
