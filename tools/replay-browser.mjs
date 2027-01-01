// Exact developer tapes must be replayed in the same math runtime.
// Load the survey and simulator modules without constructing a WebGL scene.
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const file = process.argv[2]
if (!file) throw Error('Usage: node tools/replay-browser.mjs path/to/tape.json')
const tape = JSON.parse(await readFile(file, 'utf8'))
if (!Array.isArray(tape.steps) || !tape.steps.length || !tape.start)
  throw Error('Expected a nonempty __gg.tape recording. A practice export contains sampled telemetry.')

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false, open: false },
  logLevel: 'error',
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROME })
  const page = await browser.newPage()
  await page.route('**/playback.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Flight replay</title>',
  }))
  await page.goto(new URL('playback.html', server.resolvedUrls.local[0]).href)
  const difference = await page.evaluate(async recorded => {
    const world = await import('/src/worldsim.ts')
    await world.worldReady
    const { replay } = await import('/src/record/tape.ts')
    return replay(recorded)
  }, tape)
  if (difference) {
    console.error('First difference', difference)
    process.exitCode = 1
  } else console.log('Identical through all', tape.steps.length, 'steps in Chromium', browser.version())
} finally {
  await browser?.close()
  await server.close()
}
