// Capture the game's own WebGPU frame. In headless Vulkan a compositor
// screenshot can contain only the HTML overlay over a blank surface.
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

export const launch = (executablePath = process.env.CHROME ?? '/usr/lib/chromium/chromium', extraArgs = []) => chromium.launch({
  executablePath,
  args: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan,WebGPU',
    '--use-gl=angle',
    '--use-angle=vulkan',
    '--disable-vulkan-surface',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    ...extraArgs,
  ],
})

// Production exposes the stage only with the perf flag. Preserve an
// explicit ?perf=frames when measuring without GPU timestamp readback.
export function instrumentedUrl(address) {
  const url = new URL(address)
  if (!url.searchParams.has('perf')) url.searchParams.set('perf', 'gpu')
  return url.href
}

// Do not let captures touch the scene while the renderer still owns it for warm-up.
export async function openGame(page, address) {
  await page.goto(instrumentedUrl(address), { waitUntil: 'domcontentloaded', timeout: 180000 })
  await page.waitForFunction(() => window.__gg?.stage && document.getElementById('loading')?.hidden !== false,
    undefined, { timeout: 180000 })
}

export async function captureFrame(page, path) {
  const png = await page.evaluate(async () => {
    const { renderer, state } = window.__gg
    // Menus can freeze the graphics queue while the HTML keeps changing.
    const { mode, modal } = state()
    if (mode === 'home' || modal) return null
    const deadline = performance.now() + 15000
    const before = renderer.info.render.calls
    do {
      await new Promise(requestAnimationFrame)
      if (performance.now() > deadline) throw Error('No new rendered game frame to capture')
    } while (before === renderer.info.render.calls)
    // The browser presents and clears the canvas after this callback.
    return renderer.domElement.toDataURL('image/png').split(',')[1]
  })
  if (png === null) return page.screenshot({ path })
  if (!png) throw Error('No WebGPU image returned')
  await writeFile(path, Buffer.from(png, 'base64'))
}
