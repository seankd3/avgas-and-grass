#!/usr/bin/env node
// Fast persistent visual capture & Mini-Argus inspector daemon for Gravel & Gasoline.
// Keeps one headless ANGLE-GL Chrome page + Vite dev server warm so shader and
// terrain tweaks capture in ~1.5-3 s instead of 45 s cold starts.
//
// Usage:
//   node tools/capture/eye.mjs serve [--port 5199] [--vite-port 5189] [--url http://127.0.0.1:5189/]
//   node tools/capture/eye.mjs snap --views B-exterior,L-lake --out /tmp/eye [--reload] [--aov off] [--world analytic|sim] [--warmup 24]
//   node tools/capture/eye.mjs snap --eye 101,-,-180,118,-8,14 --eye 12,450,-264,90,0,8.2 --out /tmp/eye
//     (x, elevation or - for eye level, z, heading, pitch, hour and an optional weather preset)
//   node tools/capture/eye.mjs inspect --view B-exterior --at 0.39,0.36 [--world analytic|sim]
//   node tools/capture/eye.mjs stop

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { captureTimeout, waitForScene } from './readiness.mjs'
import { stageView, VIEWS } from './scorecard.mjs'

export function buildWorldUrl(baseUrl, world) {
  const url = new URL(baseUrl)
  if (world === 'analytic') url.searchParams.set('world', 'analytic')
  else url.searchParams.delete('world')
  return url.toString()
}

const DEFAULT_PORT = 5199
const DEFAULT_VITE_PORT = 5189

function parseCli(argv) {
  const cmd = argv[0] || 'help'
  const opts = {
    port: DEFAULT_PORT,
    vitePort: DEFAULT_VITE_PORT,
    url: null,
    views: ['B-exterior', 'L-lake'],
    eyes: [],
    view: 'B-exterior',
    out: '/tmp/gg-eye',
    reload: false,
    aov: 'off',
    world: 'sim',
    warmup: 28,
    at: [0.5, 0.5],
    chrome: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--port') opts.port = Number(argv[++i])
    else if (a === '--vite-port') opts.vitePort = Number(argv[++i])
    else if (a === '--url') opts.url = argv[++i]
    else if (a === '--views') opts.views = argv[++i].split(',').filter(Boolean)
    else if (a === '--eye') opts.eyes.push(argv[++i])
    else if (a === '--view') opts.view = argv[++i]
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--reload') opts.reload = true
    else if (a === '--aov') opts.aov = argv[++i]
    else if (a === '--world') opts.world = argv[++i]
    else if (a === '--warmup') opts.warmup = Number(argv[++i])
    else if (a === '--at') opts.at = argv[++i].split(',').map(Number)
    else if (a === '--chrome') opts.chrome = argv[++i]
  }
  return { cmd, opts }
}

// A one-off camera, so a new spot can be looked at without naming it first.
export function eyeView(text) {
  const [x, y, z, heading, pitch, hour = 14, preset = 'clear'] = text.split(',')
  const elevation = y === '-' ? null : Number(y)
  return {
    ...VIEWS['E-ramp'],
    eye: [Number(x), elevation, Number(z), Number(heading), Number(pitch)],
    hour: Number(hour),
    preset,
    cockpit: false,
    mode: elevation === null ? 'walk' : 'flight',
  }
}

async function waitForUrl(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function loadGame(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: captureTimeout(120000) })
  await page.waitForFunction(() => !!window.__gg?.stage, undefined, { timeout: captureTimeout(120000) })
  await page.evaluate(() => window.__gg.launch(0, false, 'running'))
  await page.waitForFunction(
    () => (window.__gg?.renderer?.info?.render?.calls ?? 0) > 15,
    undefined,
    { timeout: captureTimeout(120000) },
  )
  await waitForScene(page, { legacyFrames: 45 })
}

async function runServe(opts) {
  let viteProc = null
  let browser = null
  const baseUrl = opts.url ?? `http://127.0.0.1:${opts.vitePort}/`
  const errors = []
  let page
  let currentWorld = opts.world === 'analytic' ? 'analytic' : 'sim'
  try {
    if (!opts.url) {
      console.error(`[eye] starting vite on ${baseUrl}`)
      viteProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(opts.vitePort), '--strictPort'], {
        stdio: 'ignore',
      })
      await waitForUrl(baseUrl)
      console.error(`[eye] vite ready`)
    }
    browser = await chromium.launch({
      headless: true,
      executablePath: opts.chrome,
      args: [
        '--use-gl=angle',
        `--use-angle=${process.env.ANGLE ?? 'gl-egl'}`,
        '--enable-gpu',
        '--ignore-gpu-blocklist',
      ],
    })
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: 'dark' })
    page = await context.newPage()
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`)
    })
    const startUrl = buildWorldUrl(baseUrl, currentWorld)
    console.error(`[eye] loading ${startUrl}`)
    await loadGame(page, startUrl)
    console.error(`[eye] page ready (errors=${errors.length})`)
  } catch (err) {
    await browser?.close().catch(() => {})
    if (viteProc) viteProc.kill()
    throw err
  }

  const ensureWorld = async (world, forceReload) => {
    const normalized = world === 'analytic' ? 'analytic' : 'sim'
    const wantUrl = buildWorldUrl(baseUrl, normalized)
    if (normalized !== currentWorld || forceReload) {
      currentWorld = null
      errors.length = 0
      await loadGame(page, wantUrl)
      currentWorld = normalized
    }
  }

  let busy = Promise.resolve()
  const enqueue = (fn) => {
    const next = busy.then(fn, fn)
    busy = next.catch(() => {})
    return next
  }

  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      enqueue(async () => {
        try {
          const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
          if (req.url === '/health') {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true, world: currentWorld, errors: [...errors] }))
            return
          }
          if (req.url === '/stop') {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true }))
            setTimeout(async () => {
              await browser.close().catch(() => {})
              if (viteProc) viteProc.kill()
              server.close(() => process.exit(0))
            }, 50)
            return
          }
          if (req.url === '/snap') {
            const t0 = performance.now()
            const named = { ...VIEWS }
            for (const [i, text] of (body.eyes ?? []).entries()) named[`eye${i}`] = eyeView(text)
            const names = body.eyes?.length ? body.eyes.map((_, i) => `eye${i}`) : body.views ?? ['B-exterior']
            for (const name of names) {
              if (!named[name]) throw new Error(`Unknown view: ${name}`)
            }
            await ensureWorld(body.world ?? 'sim', !!body.reload)
            const outDir = resolve(body.out ?? '/tmp/gg-eye')
            await mkdir(outDir, { recursive: true })
            const shots = {}
            const pct = (arr, q) => {
              if (!arr?.length) return 0
              const s = [...arr].sort((a, b) => a - b)
              return Math.round(s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))] * 1000) / 1000
            }
            try {
              for (const name of names) {
                const view = named[name]
                await stageView(page, view, body.warmup ?? 45, body.aov ?? 'off')
                let raw = null
                await page.evaluate(() => window.__gg.stage.record(true))
                try {
                  await page.evaluate(() => window.__gg.stage.waitFrames(60))
                  raw = await page.evaluate(() => window.__gg.stage.record(false))
                } catch (err) {
                  await page.evaluate(() => window.__gg?.stage?.record?.(false)).catch(() => {})
                  throw err
                }
                const file = join(outDir, `${name}.png`)
                await page.screenshot({ path: file })
                shots[name] = {
                  file,
                  gpu50: pct(raw?.gpuMs, 0.5),
                  gpu95: pct(raw?.gpuMs, 0.95),
                  cpu50: pct(raw?.cpuMs, 0.5),
                  calls: raw?.calls ?? 0,
                  tris: raw?.tris ?? 0,
                }
              }
            } finally {
              await page
                .evaluate(() => {
                  window.__gg?.stage?.record?.(false)
                  window.__gg?.aov?.('off')
                })
                .catch(() => {})
            }
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                ok: true,
                elapsedMs: Math.round(performance.now() - t0),
                world: currentWorld,
                errors: [...errors],
                shots,
              }),
            )
            return
          }
          if (req.url === '/inspect') {
            await ensureWorld(body.world ?? 'sim', !!body.reload)
            const view = VIEWS[body.view ?? 'B-exterior']
            if (!view) throw new Error(`Unknown view: ${body.view}`)
            await stageView(page, view, body.warmup ?? 20, 'off')
            const [nx, ny] = body.at ?? [0.5, 0.5]
            const info = await page.evaluate(({ nx, ny }) => window.__gg.inspect(nx, ny), { nx, ny })
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true, view: body.view, at: [nx, ny], info, errors: [...errors] }))
            return
          }
          res.writeHead(404)
          res.end('not found')
        } catch (err) {
          res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: String(err?.stack ?? err) }))
        }
      })
    })
  })

  const cleanup = async () => {
    await browser.close().catch(() => {})
    if (viteProc) viteProc.kill()
    process.exit(0)
  }
  process.on('SIGINT', cleanup)
  process.on('SIGTERM', cleanup)

  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(opts.port, '127.0.0.1', () => {
        server.off('error', rejectListen)
        resolveListen()
      })
    })
    console.log(JSON.stringify({ ready: true, port: opts.port, baseUrl }))
  } catch (err) {
    await browser?.close().catch(() => {})
    if (viteProc) viteProc.kill()
    server.close()
    throw err
  }
}

async function runClient(cmd, opts) {
  const endpoint = `http://127.0.0.1:${opts.port}/${cmd}`
  const payload =
    cmd === 'snap'
      ? { views: opts.views, eyes: opts.eyes, out: opts.out, reload: opts.reload, aov: opts.aov, world: opts.world, warmup: opts.warmup }
      : cmd === 'inspect'
        ? { view: opts.view, at: opts.at, world: opts.world, reload: opts.reload, warmup: opts.warmup }
        : {}
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await r.text()
  console.log(text)
  if (!r.ok) process.exit(1)
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isDirectRun) {
  const { cmd, opts } = parseCli(process.argv.slice(2))
  if (cmd === 'serve') {
    runServe(opts).catch((e) => {
      console.error(e)
      process.exit(1)
    })
  } else if (cmd === 'snap' || cmd === 'inspect' || cmd === 'stop' || cmd === 'health') {
    runClient(cmd, opts).catch((e) => {
      console.error(e)
      process.exit(1)
    })
  } else {
    console.error('Usage: eye.mjs <serve|snap|inspect|stop|health> [options]')
    process.exit(1)
  }
}
