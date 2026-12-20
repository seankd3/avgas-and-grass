// Start with a blocked adapter, resume the original request and verify that
// the same page makes it through warm-up. Also exercise both fatal paths.
import assert from 'node:assert/strict'
import { launch, root } from './webgpu.mjs'

const browser = await launch()
try {
  for (const fault of ['missing', 'survey', 'pending']) {
    const page = await browser.newPage({ colorScheme: 'dark', viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(120000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    if (fault === 'survey') {
      await page.route('**/worldsim/0-0.bin', route => route.fulfill({ status: 503, body: '' }))
    }
    await page.addInitScript(fault => {
      if (fault === 'missing') {
        Object.defineProperty(navigator, 'gpu', { value: undefined })
        return
      }
      const request = navigator.gpu.requestAdapter.bind(navigator.gpu)
      navigator.gpu.requestAdapter = (...args) => new Promise(resolve => {
        window.resumeAdapter = () => resolve(request(...args))
      })
    }, fault)
    await page.goto(root.href, { waitUntil: 'domcontentloaded' })
    const panel = page.locator('#loading')
    const retry = panel.getByRole('button', { name: 'Reload game' })
    if (fault === 'pending') {
      await page.waitForFunction(() => window.resumeAdapter !== undefined)
      assert.equal(await retry.count(), 0)
      await retry.waitFor({ state: 'visible' })
      assert.notEqual(await panel.getAttribute('role'), 'alert')
      await page.evaluate(() => window.resumeAdapter())
      await panel.waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.__gg.renderer.info.render.calls > 0), true)
      assert.deepEqual(errors, [])
    } else {
      await retry.waitFor({ state: 'visible' })
      assert.equal(await panel.getAttribute('role'), 'alert')
      assert.match(await panel.textContent(), fault === 'missing' ? /webgpu/i : /survey/i)
      assert.equal(await retry.evaluate(button => button === document.activeElement), true)
      if (fault === 'missing') {
        await Promise.all([page.waitForEvent('framenavigated'), page.keyboard.press('Enter')])
        await retry.waitFor({ state: 'visible' })
      }
    }
    console.log('Startup check passed', fault)
    await page.close()
  }
} finally {
  await browser.close()
}
