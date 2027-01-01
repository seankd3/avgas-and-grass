#!/usr/bin/env node
// Repeatable performance benchmark harness for Avgas and Grass.
// Measures a fixed route (60 s), cockpit look-around (15 s) and walk (30 s)
// with frame-interval histograms, main-thread time, per-pass GPU time
// (EXT_disjoint_timer_query_webgl2), draw calls, triangles, GC pauses, and long tasks.
// Supports interleaved ABBA comparisons (--compare <baseUrl> <candUrl>) and
// V8 CPU profiling (--profile).

import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pilotScript } from '../../tests/browser-pilot.mjs'
import { captureTimeout, prepareScenario } from '../capture/readiness.mjs'
import { instrumentScript } from './instrument.mjs'
import { abba, flyRoute } from './route.mjs'
import { nameSpikes } from './spikes.mjs'

function parseArgs(argv) {
  const opts = {
    url: process.env.BASE_URL ?? 'http://127.0.0.1:5325/',
    compare: null,
    rounds: 1,
    flight: 60,
    walk: 30,
    look: 15,
    scenarios: ['route', 'look', 'walk'],
    width: 2160,
    height: 1350,
    dpr: 1.6,
    cpuThrottle: 2.5,
    weather: 'clear',
    scale: undefined,
    profile: false,
    shots: false,
    outDir: 'artifacts/perf',
    label: 'run',
    chrome: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--url') opts.url = argv[++i]
    else if (a === '--compare') opts.compare = [argv[++i], argv[++i]]
    else if (a === '--rounds') opts.rounds = Number(argv[++i])
    else if (a === '--flight') opts.flight = Number(argv[++i])
    else if (a === '--walk') opts.walk = Number(argv[++i])
    else if (a === '--look') opts.look = Number(argv[++i])
    else if (a === '--scenarios') opts.scenarios = argv[++i].split(',').filter(Boolean)
    else if (a === '--width') opts.width = Number(argv[++i])
    else if (a === '--height') opts.height = Number(argv[++i])
    else if (a === '--dpr') opts.dpr = Number(argv[++i])
    else if (a === '--cpu-throttle') opts.cpuThrottle = Number(argv[++i])
    else if (a === '--weather') opts.weather = argv[++i]
    else if (a === '--scale') opts.scale = Number(argv[++i])
    else if (a === '--profile') opts.profile = true
    else if (a === '--shots') opts.shots = true
    else if (a === '--out') opts.outDir = argv[++i]
    else if (a === '--label') opts.label = argv[++i]
    else if (a === '--chrome') opts.chrome = argv[++i]
    else if (a === '--quick') {
      opts.flight = 20
      opts.walk = 12
      opts.look = 10
    } else if (a === '--help' || a === '-h') {
      console.log(`Usage: node tools/perf/bench.mjs [options]
  --url <url>                Target dev server (default: http://127.0.0.1:5325/)
  --compare <base> <cand>    Interleaved ABBA comparison against two URLs
  --rounds <n>               Number of ABBA rounds (four runs each) or single runs (default: 1)
  --scenarios <list>         Comma list of route,flight,look,walk (default: route,look,walk).
                             flight is the older autopilot run, for builds without a route
  --flight <sec>             Route and flight length in game seconds (default: 60)
  --walk <sec>               Walk scenario duration (default: 30)
  --look <sec>               Cockpit look-around duration (default: 15)
  --quick                    Shortcut for --flight 20 --walk 12 --look 10
  --width <px>               CSS viewport width (default: 2160)
  --height <px>              CSS viewport height (default: 1350)
  --dpr <n>                  deviceScaleFactor (default: 1.6)
  --cpu-throttle <rate>      CDP Emulation.setCPUThrottlingRate (default: 2.5)
  --weather <name>           Weather on the route: clear, rain, snow, ... (default: clear)
  --scale <n>                Hold the route's render scale, so GPU times compare directly
  --profile                  Capture V8 CPU profile top self/total functions per scenario
  --shots                    Save dark-theme verification screenshots
  --label <name>             Output filename prefix (default: run)
  --out <dir>                Artifact output directory (default: artifacts/perf)`)
      process.exit(0)
    }
  }
  return opts
}

function stats(arr) {
  if (!arr.length) return { n: 0, mean: 0, p10: 0, p50: 0, p90: 0, p95: 0, p99: 0, max: 0 }
  const s = [...arr].sort((a, b) => a - b)
  const at = (q) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]
  const sum = s.reduce((a, b) => a + b, 0)
  return {
    n: s.length,
    mean: round2(sum / s.length),
    p10: round2(at(0.1)),
    p50: round2(at(0.5)),
    p90: round2(at(0.9)),
    p95: round2(at(0.95)),
    p99: round2(at(0.99)),
    max: round2(s[s.length - 1]),
  }
}

function round2(n) {
  return Math.round(n * 100) / 100
}

function histogram(intervals) {
  // Frame-interval buckets in ms (60 Hz = 16.67 ms, 30 Hz = 33.33 ms).
  const edges = [18, 22, 28, 35, 50, 100]
  const names = ['<=18ms', '18-22ms', '22-28ms', '28-35ms', '35-50ms', '50-100ms', '>100ms']
  const counts = new Array(names.length).fill(0)
  for (const dt of intervals) {
    let idx = edges.findIndex((e) => dt <= e)
    if (idx < 0) idx = names.length - 1
    counts[idx]++
  }
  const out = {}
  for (let i = 0; i < names.length; i++) out[names[i]] = counts[i]
  return out
}

function summarizeProfile(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const parent = new Map()
  for (const n of profile.nodes) {
    for (const c of n.children ?? []) parent.set(c, n.id)
  }
  const selfUs = new Map()
  const totalUs = new Map()
  let totalAll = 0
  let activeAll = 0
  const keyOf = (n) => {
    const cf = n.callFrame
    const fn = cf.functionName || '(anon)'
    const file = cf.url ? cf.url.split('/').pop().split('?')[0] : ''
    return file ? `${fn} (${file}:${cf.lineNumber + 1})` : fn
  }
  const idle = new Set(['(idle)', '(program)', '(root)'])
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i]
    const dt = profile.timeDeltas[i] || 0
    totalAll += dt
    const leaf = byId.get(id)
    const leafName = leaf?.callFrame?.functionName || ''
    if (!idle.has(leafName)) activeAll += dt
    const k = keyOf(leaf)
    selfUs.set(k, (selfUs.get(k) || 0) + dt)
    const seen = new Set()
    let cur = id
    while (cur !== undefined) {
      const node = byId.get(cur)
      if (node) {
        const nk = keyOf(node)
        if (!seen.has(nk)) {
          seen.add(nk)
          totalUs.set(nk, (totalUs.get(nk) || 0) + dt)
        }
      }
      cur = parent.get(cur)
    }
  }
  const formatTop = (map, denom, skipIdle) =>
    [...map.entries()]
      .filter(([k]) => !skipIdle || (!k.startsWith('(idle)') && !k.startsWith('(program)') && !k.startsWith('(root)')))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([fn, us]) => ({
        fn,
        ms: round2(us / 1000),
        pctActive: denom > 0 ? round2((us / denom) * 100) : 0,
        pctWall: totalAll > 0 ? round2((us / totalAll) * 100) : 0,
      }))
  return {
    wallMs: round2(totalAll / 1000),
    activeMs: round2(activeAll / 1000),
    topSelf: formatTop(selfUs, activeAll, true),
    topTotal: formatTop(totalUs, activeAll, true),
  }
}

async function startGcTrace(cdp) {
  const events = []
  let started // trace time of the page's start mark, µs
  const onData = (params) => {
    for (const e of params.value) {
      if (e.name === 'TimeStamp' && e.args?.data?.message === 'gg-perf-start') started = e.ts
      if (e.ph === 'X' && typeof e.dur === 'number' && (e.name === 'MinorGC' || e.name === 'MajorGC')) {
        events.push({ name: e.name, durMs: round2(e.dur / 1000), ts: e.ts })
      }
    }
  }
  cdp.on('Tracing.dataCollected', onData)
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline',
    transferMode: 'ReportEvents',
  })
  return async () => {
    const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end')
    await done
    cdp.off('Tracing.dataCollected', onData)
    const durs = events.map((e) => e.durMs)
    const major = events.filter((e) => e.name === 'MajorGC')
    const minor = events.filter((e) => e.name === 'MinorGC')
    return {
      count: events.length,
      majorCount: major.length,
      minorCount: minor.length,
      totalMs: round2(durs.reduce((a, b) => a + b, 0)),
      ...stats(durs),
      // Milliseconds after the page's start mark.
      events: started === undefined ? [] : events.map((e) => ({ at: (e.ts - started) / 1000, durMs: e.durMs })),
    }
  }
}

function summarizeRaw(raw, { events: gcEvents = [], ...gc }, profileSummary) {
  const fpsSamples = raw.frameIntervals.filter((d) => d > 0).map((d) => 1000 / d)
  const nativeW = Math.round(raw.viewport.width * raw.dpr)
  const nativeH = Math.round(raw.viewport.height * raw.dpr)
  const effectiveScale =
    nativeW > 0 && nativeH > 0
      ? round2(Math.sqrt((raw.drawingBuffer.width * raw.drawingBuffer.height) / (nativeW * nativeH)))
      : 1
  const passGpu = {}
  const passCalls = {}
  const passTris = {}
  for (const [k, v] of Object.entries(raw.perPassGpuMs)) {
    const s = stats(v)
    if (s.max > 0) passGpu[k] = { mean: s.mean, p50: s.p50, p95: s.p95 }
  }
  for (const [k, v] of Object.entries(raw.perPassCalls)) {
    const s = stats(v)
    if (s.max > 0) passCalls[k] = { p50: s.p50, max: s.max }
  }
  for (const [k, v] of Object.entries(raw.perPassTris)) {
    const s = stats(v)
    if (s.max > 0) passTris[k] = { p50: s.p50, max: s.max }
  }
  const heap = raw.heapSamples
  return {
    label: raw.label,
    durationMs: raw.durationMs,
    frames: raw.cpuMs.length,
    rendererInfo: raw.rendererInfo,
    drawingBuffer: `${raw.drawingBuffer.width}x${raw.drawingBuffer.height}`,
    effectiveScale,
    fps: stats(fpsSamples),
    frameMs: stats(raw.frameIntervals),
    frameHist: histogram(raw.frameIntervals),
    spikes: nameSpikes(raw.frames, gcEvents.map((e) => ({ ...e, at: e.at + raw.startTime }))),
    cpuMs: stats(raw.cpuMs),
    gpuMs: stats(raw.totalGpuMs),
    passGpuMs: passGpu,
    calls: stats(raw.calls),
    tris: stats(raw.tris),
    instancedCalls: stats(raw.instancedCalls),
    programSwitches: stats(raw.programSwitches),
    uniquePrograms: stats(raw.uniquePrograms),
    texUploads: stats(raw.texUploads),
    bufUploads: stats(raw.bufUploads),
    copyFbCalls: stats(raw.copyFbCalls),
    audioParamCalls: stats(raw.audioParamCalls ?? []),
    audioState: raw.audioState ?? 'unknown',
    passCalls,
    passTris,
    longTasks: {
      count: raw.longTasks.length,
      totalMs: round2(raw.longTasks.reduce((a, t) => a + t.duration, 0)),
      maxMs: raw.longTasks.length ? Math.max(...raw.longTasks.map((t) => t.duration)) : 0,
    },
    gc,
    heapMb: heap.length
      ? {
          start: round2(heap[0]),
          end: round2(heap[heap.length - 1]),
          max: round2(Math.max(...heap)),
          delta: round2(heap[heap.length - 1] - heap[0]),
        }
      : null,
    profile: profileSummary ?? undefined,
  }
}

async function runScenario(page, cdp, name, opts, action, shotPath) {
  let stopGc = null
  try {
    stopGc = await startGcTrace(cdp)
  } catch {
    stopGc = async () => ({ count: 0, majorCount: 0, minorCount: 0, totalMs: 0, n: 0, mean: 0, p50: 0, p95: 0, max: 0 })
  }
  if (opts.profile) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 250 })
    await cdp.send('Profiler.start')
  }
  await page.evaluate((label) => window.__perf.start(label), name)
  await action()
  const raw = await page.evaluate(() => window.__perf.stop())
  let profileSummary = null
  if (opts.profile) {
    const { profile } = await cdp.send('Profiler.stop')
    await cdp.send('Profiler.disable')
    profileSummary = summarizeProfile(profile)
  }
  const gc = await stopGc()
  if (shotPath) await page.screenshot({ path: shotPath })
  return summarizeRaw(raw, gc, profileSummary)
}

async function playerAgent(browser) {
  const page = await browser.newPage()
  const agent = await page.evaluate(() => navigator.userAgent)
  await page.close()
  return agent.replace('HeadlessChrome', 'Chrome')
}

async function runSuite(url, opts, tag) {
  const browser = await chromium.launch({
    executablePath: opts.chrome,
    args: [
      '--use-angle=vulkan',
      '--enable-features=Vulkan',
      '--disable-vulkan-surface',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--enable-precise-memory-info',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  const results = {}
  const errors = []
  try {
    const context = await browser.newContext({
      viewport: { width: opts.width, height: opts.height },
      deviceScaleFactor: opts.dpr,
      colorScheme: 'dark',
      // The game gives a headless browser slower, script-drawn water. Measure what a player gets.
      userAgent: await playerAgent(browser),
    })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    // Install pilot first, then perf instrumentation so cpuMs wraps game frame() directly.
    // Each benchmark starts a separate trip in this temporary browser context.
    await page.addInitScript(() => { localStorage.removeItem('gg-career') })
    await page.addInitScript({ content: pilotScript })
    await page.addInitScript({ content: instrumentScript })

    const cdp = await context.newCDPSession(page)

    async function loadFresh() {
      if (opts.cpuThrottle > 1) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: captureTimeout(120000) })
      await page.waitForSelector('#loading', { state: 'hidden', timeout: captureTimeout(120000) })
      if (!await page.evaluate(() => !!window.__gg?.ready)) await page.waitForTimeout(800)
      if (opts.cpuThrottle > 1) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.cpuThrottle })
      }
    }

    // 1. The route: the same views in the same order on every build (./route.mjs).
    if (opts.scenarios.includes('route')) {
      await loadFresh()
      if (!await page.evaluate(() => !!window.__gg?.land)) throw new Error(url + ' has no route support; use --scenarios flight')
      await prepareScenario(page, '#start', 1500)
      const shot = opts.shots ? join(opts.outDir, `${tag}-route.png`) : null
      // Slow frames stretch the run, but a build this slow has already failed.
      page.setDefaultTimeout(opts.flight * 10000 + 60000)
      results.route = await runScenario(page, cdp, 'route', opts,
        () => page.evaluate(`(${flyRoute})(${opts.flight}, ${JSON.stringify(opts.weather)}, ${opts.scale})`), shot)
      await page.evaluate(() => {
        window.__perf.where = null
        window.__gg.stage.lock(null)
      })
    }

    // Older flight scenario: 60 s scripted cockpit flight over forest, river, and mountains.
    if (opts.scenarios.includes('flight')) {
      await loadFresh()
      await prepareScenario(page, '#start', 1500)
      await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205 }))
      const shot = opts.shots ? join(opts.outDir, `${tag}-flight.png`) : null
      results.flight = await runScenario(
        page,
        cdp,
        'flight',
        opts,
        async () => {
          const totalMs = opts.flight * 1000
          const stepMs = 5000
          let elapsed = 0
          while (elapsed < totalMs) {
            const wait = Math.min(stepMs, totalMs - elapsed)
            await page.waitForTimeout(wait)
            elapsed += wait
            // If the plane lands/reaches Otter Bar early, stay airborne or keep flying cleanly.
            const modalVisible = await page.evaluate(() => !document.getElementById('overlay')?.hidden)
            if (modalVisible) {
              await page.keyboard.press('r')
              await page.evaluate(() => window.autopilot.start({ device: 'keys', runwayHalf: 205 }))
            }
          }
        },
        shot,
      )
      await page.evaluate(() => window.autopilot.stop())
    }

    // 2. Cockpit look-around: airborne in cockpit sweeping across panel, side windows, kneeboard, binoculars.
    if (opts.scenarios.includes('look')) {
      await loadFresh()
      await prepareScenario(page, '#start', 1200)
      await page.evaluate(() => window.__gg.plane.reset(0, true))
      // Keep steady cruise power so the plane stays airborne over the river valley during look-around.
      await page.keyboard.down('KeyW')
      await page.waitForTimeout(700)
      await page.keyboard.up('KeyW')
      const cx = Math.round(opts.width / 2)
      const cy = Math.round(opts.height / 2)
      const shot = opts.shots ? join(opts.outDir, `${tag}-look.png`) : null
      results.look = await runScenario(
        page,
        cdp,
        'look',
        opts,
        async () => {
          const endAt = Date.now() + opts.look * 1000
          let cycle = 0
          while (Date.now() < endAt) {
            // Smooth mouse sweep across panel -> left -> center -> right -> overhead.
            const sweeps = [
              [0, 120],    // down onto instrument panel
              [-260, -40], // left window & fuel/throttle controls
              [260, -60],  // forward through windshield
              [260, 20],   // right window & map pocket
              [-260, -40], // back to center
            ]
            const [dx, dy] = sweeps[cycle % sweeps.length]
            await page.mouse.move(cx, cy)
            await page.mouse.down()
            const steps = 16
            for (let s = 1; s <= steps && Date.now() < endAt; s++) {
              await page.mouse.move(cx + (dx * s) / steps, cy + (dy * s) / steps)
              await page.waitForTimeout(45)
            }
            await page.mouse.up()
            if (cycle === 1) await page.keyboard.press('KeyK') // raise kneeboard
            if (cycle === 2) await page.keyboard.press('KeyK') // lower kneeboard
            if (cycle === 3) await page.keyboard.press('KeyZ') // binoculars on
            if (cycle === 4) await page.keyboard.press('KeyZ') // binoculars off
            await page.waitForTimeout(300)
            cycle++
          }
        },
        shot,
      )
    }

    // 3. Walk scenario: 30 s scripted walk around plane, office shack, hangar, forest edge.
    if (opts.scenarios.includes('walk')) {
      await loadFresh()
      await prepareScenario(page, '#walk', 1200)
      const shot = opts.shots ? join(opts.outDir, `${tag}-walk.png`) : null
      results.walk = await runScenario(
        page,
        cdp,
        'walk',
        opts,
        async () => {
          const endAt = Date.now() + opts.walk * 1000
          const segments = [
            { keys: ['KeyW', 'ArrowRight'], ms: 3500 },
            { keys: ['KeyW', 'ShiftLeft'], ms: 3500 },
            { keys: ['ArrowLeft'], ms: 2000 },
            { keys: ['KeyW', 'KeyA'], ms: 3500 },
            { keys: ['ArrowRight'], ms: 2500 },
            { keys: ['KeyW', 'ShiftLeft'], ms: 3500 },
            { keys: ['ArrowLeft', 'KeyS'], ms: 3000 },
            { keys: ['KeyW', 'ArrowRight'], ms: 4000 },
            { keys: ['ArrowLeft', 'ArrowUp'], ms: 1500 },
            { keys: ['ArrowDown', 'KeyW'], ms: 3000 },
          ]
          let idx = 0
          while (Date.now() < endAt) {
            const seg = segments[idx % segments.length]
            const dur = Math.min(seg.ms, Math.max(0, endAt - Date.now()))
            for (const k of seg.keys) await page.keyboard.down(k)
            await page.waitForTimeout(dur)
            for (const k of seg.keys) await page.keyboard.up(k)
            idx++
          }
        },
        shot,
      )
    }
  } finally {
    await browser.close()
  }
  return { url, tag, at: new Date().toISOString(), errors, results }
}

function printScenario(name, r) {
  console.log(`\n=== ${name.toUpperCase()} (${r.frames} frames, ${(r.durationMs / 1000).toFixed(1)}s, buf=${r.drawingBuffer}, scale=${r.effectiveScale}) ===`)
  console.log(`  GPU: ${r.rendererInfo}`)
  console.log(`  FPS        p10=${r.fps.p10}  p50=${r.fps.p50}  p90=${r.fps.p90}  mean=${r.fps.mean}`)
  console.log(`  Frame ms   p50=${r.frameMs.p50}  p95=${r.frameMs.p95}  p99=${r.frameMs.p99}  max=${r.frameMs.max}`)
  console.log(`  Histogram  ${Object.entries(r.frameHist).map(([k, v]) => `${k}:${v}`).join('  ')}`)
  console.log(`  Main CPU   p50=${r.cpuMs.p50}ms  p95=${r.cpuMs.p95}ms  p99=${r.cpuMs.p99}ms  max=${r.cpuMs.max}ms  mean=${r.cpuMs.mean}ms`)
  console.log(`  GPU total  p50=${r.gpuMs.p50}ms  p95=${r.gpuMs.p95}ms  mean=${r.gpuMs.mean}ms (n=${r.gpuMs.n})`)
  if (r.spikes.count) {
    console.log(`  Spikes     ${r.spikes.count} slow frames: ${Object.entries(r.spikes.causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} x${v}`).join(', ')}`)
    for (const s of r.spikes.worst)
      console.log(`    ${String(s.ms).padStart(6)}ms  ${s.cause} (${s.causeMs}ms)${s.where ? `  at ${s.where.t.toFixed(1)}s, ${s.where.leg} (${Math.round(s.where.x)}, ${Math.round(s.where.z)})` : ''}`)
  }
  const passLine = Object.entries(r.passGpuMs)
    .map(([k, v]) => `${k}=${v.p50}/${v.mean}ms`)
    .join('  ')
  if (passLine) console.log(`  GPU passes (p50/mean): ${passLine}`)
  const callLine = Object.entries(r.passCalls)
    .map(([k, v]) => `${k}=${v.p50}`)
    .join('  ')
  console.log(`  Draws      p50=${r.calls.p50} (inst=${r.instancedCalls.p50})  tris=${Math.round(r.tris.p50).toLocaleString()}  progs=${r.programSwitches.p50} (uniq=${r.uniquePrograms.p50})`)
  console.log(`  Pass calls ${callLine}`)
  console.log(`  Uploads    tex=${r.texUploads.p50}/f (max ${r.texUploads.max})  buf=${r.bufUploads.p50}/f (max ${r.bufUploads.max})  copyFB=${r.copyFbCalls.p50}/f  audioParams=${r.audioParamCalls?.p50 ?? 0}/f (${r.audioState})`)
  console.log(`  GC         count=${r.gc.count} (major=${r.gc.majorCount}, minor=${r.gc.minorCount})  total=${r.gc.totalMs}ms  p95=${r.gc.p95}ms  max=${r.gc.max}ms`)
  console.log(`  LongTasks  count=${r.longTasks.count}  total=${r.longTasks.totalMs}ms  max=${r.longTasks.maxMs}ms`)
  if (r.heapMb) console.log(`  Heap MB    start=${r.heapMb.start}  end=${r.heapMb.end}  max=${r.heapMb.max}  delta=${r.heapMb.delta > 0 ? '+' : ''}${r.heapMb.delta}`)
  if (r.profile) {
    console.log(`  V8 Profile (active ${r.profile.activeMs}ms / wall ${r.profile.wallMs}ms):`)
    console.log('    Top SELF:')
    for (const row of r.profile.topSelf.slice(0, 12)) {
      console.log(`      ${String(row.pctActive).padStart(5)}% (${String(row.ms).padStart(6)}ms)  ${row.fn}`)
    }
    console.log('    Top TOTAL:')
    for (const row of r.profile.topTotal.slice(0, 12)) {
      console.log(`      ${String(row.pctActive).padStart(5)}% (${String(row.ms).padStart(6)}ms)  ${row.fn}`)
    }
  }
}

function avgMetric(runs, scenario, getter) {
  const vals = runs.map((r) => getter(r.results[scenario])).filter((v) => typeof v === 'number' && !Number.isNaN(v))
  return vals.length ? round2(vals.reduce((a, b) => a + b, 0) / vals.length) : 0
}

function printComparison(baseRuns, candRuns, scenarios) {
  console.log('\n================ INTERLEAVED A/B COMPARISON ================')
  for (const sc of scenarios) {
    console.log(`\n--- ${sc.toUpperCase()} (n=${baseRuns.length} vs ${candRuns.length}) ---`)
    const rows = [
      ['FPS p50', (r) => r.fps.p50, true],
      ['FPS p10', (r) => r.fps.p10, true],
      ['Frame p50 (ms)', (r) => r.frameMs.p50, false],
      ['Frame p95 (ms)', (r) => r.frameMs.p95, false],
      ['Slow frames', (r) => r.spikes.count, false],
      ['CPU p50 (ms)', (r) => r.cpuMs.p50, false],
      ['CPU p95 (ms)', (r) => r.cpuMs.p95, false],
      ['CPU mean (ms)', (r) => r.cpuMs.mean, false],
      ['GPU p50 (ms)', (r) => r.gpuMs.p50, false],
      ['GPU mean (ms)', (r) => r.gpuMs.mean, false],
      ['Draw calls p50', (r) => r.calls.p50, false],
      ['Triangles p50', (r) => r.tris.p50, false],
      ['Prog switches', (r) => r.programSwitches.p50, false],
      ['Audio params/f', (r) => r.audioParamCalls?.p50 ?? 0, false],
      ['LongTasks cnt', (r) => r.longTasks.count, false],
      ['GC total (ms)', (r) => r.gc.totalMs, false],
      ['Heap end (MB)', (r) => r.heapMb?.end ?? 0, false],
      ['Render scale', (r) => r.effectiveScale, true],
    ]
    for (const [label, fn, higherBetter] of rows) {
      const b = avgMetric(baseRuns, sc, fn)
      const c = avgMetric(candRuns, sc, fn)
      const diff = round2(c - b)
      const pct = b ? round2(((c - b) / b) * 100) : 0
      const sign = diff > 0 ? '+' : ''
      const verdict = diff === 0 ? '' : (diff > 0) === higherBetter ? ' BETTER' : ' WORSE'
      console.log(
        `  ${label.padEnd(16)} base=${String(b).padStart(9)}  cand=${String(c).padStart(9)}  delta=${(sign + diff).padStart(8)} (${sign}${pct}%)${verdict}`,
      )
    }
  }
}

const opts = parseArgs(process.argv.slice(2))
await mkdir(opts.outDir, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

if (opts.compare) {
  const [baseUrl, candUrl] = opts.compare
  const baseRuns = []
  const candRuns = []
  for (const [n, side] of abba(opts.rounds).entries()) {
    const url = side === 'base' ? baseUrl : candUrl
    const tag = `${opts.label}-${side}-${n + 1}`
    console.log(`\n>>> Running ${tag} (${url}) ...`)
    const run = await runSuite(url, opts, tag)
    if (side === 'base') baseRuns.push(run)
    else candRuns.push(run)
    for (const sc of opts.scenarios) printScenario(`${tag}:${sc}`, run.results[sc])
    if (run.errors.length) console.log(`  ERRORS: ${run.errors.join(' | ')}`)
  }
  printComparison(baseRuns, candRuns, opts.scenarios)
  const outPath = join(opts.outDir, `${opts.label}-compare-${stamp}.json`)
  await writeFile(outPath, JSON.stringify({ opts, baseRuns, candRuns }, null, 2))
  console.log(`\nSaved raw comparison to ${outPath}`)
} else {
  const runs = []
  for (let r = 0; r < opts.rounds; r++) {
    const tag = `${opts.label}-r${r + 1}`
    console.log(`\n>>> Running ${tag} (${opts.url}) ...`)
    const run = await runSuite(opts.url, opts, tag)
    runs.push(run)
    for (const sc of opts.scenarios) printScenario(`${tag}:${sc}`, run.results[sc])
    if (run.errors.length) console.log(`  ERRORS: ${run.errors.join(' | ')}`)
  }
  const outPath = join(opts.outDir, `${opts.label}-${stamp}.json`)
  await writeFile(outPath, JSON.stringify({ opts, runs }, null, 2))
  console.log(`\nSaved raw results to ${outPath}`)
}
