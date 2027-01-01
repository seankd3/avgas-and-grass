#!/usr/bin/env node
// Unified deterministic visual scorecard & alternating A-B-B-A GPU/CPU benchmark
// for Avgas and Grass, driven cleanly through window.__gg.stage (no source patching).
//
// Usage:
//   node tools/capture/scorecard.mjs --mode shots --url http://127.0.0.1:5177/ --out artifacts/scorecard
//   node tools/capture/scorecard.mjs --mode abba --base http://127.0.0.1:5177/ --cand http://127.0.0.1:5178/ --out artifacts/abba

import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import survey from '../../src/survey.json' with { type: 'json' }
import { captureTimeout, waitForScene } from './readiness.mjs'

const DEG = Math.PI / 180

function aim(at, target) {
  const dx = target[0] - at[0]
  const dy = target[1] - at[1]
  const dz = target[2] - at[2]
  const heading = ((Math.atan2(dx, -dz) / DEG) + 360) % 360
  const pitch = Math.atan2(dy, Math.hypot(dx, dz)) / DEG
  return [heading, pitch, 0]
}

export const VIEWS = {
  'A-cockpit': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'clear',
    at: [12, 320, -264],
    hpb: [5, -2, 0],
    kt: 72,
    gaze: [0, 0, 84],
  },
  'A-rain': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'rain',
    at: [12, 320, -264],
    hpb: [5, -2, 0],
    kt: 72,
    gaze: [0, 0, 84],
  },
  'B-exterior': {
    mode: 'flight',
    cockpit: false,
    hour: 14,
    preset: 'clear',
    at: [12, 320, -264],
    hpb: [20, 0, 6],
    kt: 72,
    gaze: [0.65, 0.14, 84],
  },
  'D-divide': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'clear',
    at: [21500, 570, 5330],
    hpb: aim([21500, 570, 5330], [24500, 335, 4690]),
    kt: 69,
    gaze: [0, 0, 84],
  },
  'E-ramp': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'clear',
    at: null, // uses Spruce Creek spawn on ground
    hpb: null,
    kt: 0,
    gaze: [0, 0.01, 84],
  },
  'N-twilight': {
    mode: 'flight',
    cockpit: true,
    hour: 20.75,
    preset: 'clear',
    at: [-2350, 810, 21850],
    hpb: aim([-2350, 810, 21850], [-600, 250, 25900]),
    kt: 69,
    gaze: [0, 0, 84],
  },
  'W-falls': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'clear',
    at: [9020, 625, -6680],
    hpb: aim([9020, 625, -6680], [8750, 35, -8110]),
    kt: 69,
    gaze: [0, 0, 84],
  },
  'L-lake': {
    mode: 'flight',
    cockpit: false,
    hour: 14,
    preset: 'clear',
    at: [-11180, 75, -4650],
    hpb: [90, -14, 0],
    kt: 62,
    gaze: [0, 0, 84],
  },
  'M-muskeg': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'clear',
    at: [13000, 295, 6100],
    hpb: [270, -18, 0],
    kt: 70,
    gaze: [0, 0, 84],
  },
  'S-snow': {
    mode: 'flight',
    cockpit: true,
    hour: 14,
    preset: 'snow',
    at: [12, 320, -264],
    hpb: [5, -6, 0],
    kt: 72,
    gaze: [0, 0, 84],
  },
}

// Keep the default benchmark suite comparable. Opt into walkarounds and
// lookouts by name with --views. A null elevation follows the local terrain.
const defaultViews = Object.keys(VIEWS)
VIEWS['A-sleet'] = {
  ...VIEWS['A-cockpit'], at: [12, 165, -264], hpb: [11, -3, 0], gaze: [0, .01, 84],
  weather: {
    wx: 7, wz: -1.5, gust: 1.6, cover: .79, base: 720, depth: 1040, mist: .16, temp: 1.5,
    range: 4000, convection: .25, rain: .45, snow: .55,
  },
}
for (const [name, eye, hour] of [
  ['G-grove', [101, null, -180, 118, -8], 14],
  ['G-boughs', [101, null, -180, 175, 14], 14],
  ['G-canopy', [90, 79, -158, 60, -44], 14],
  ['G-wrack', [167.8, null, -217.6, 22, -24], 14],
  ['G-strand', [166, null, -240, 23, -13], 8.25],
  ['G-erratic', [155.6, null, -236.9, 58, -30], 14],
  ['G-erratic-low', [155.6, null, -236.9, 58, -30], 8.25],
  ['G-shingle', [347.7, null, -138, 318, -36], 14],
  ['G-bend', [183, null, -146, 151, -11], 16.5],
  ['G-apron', [-20, null, -7, 240, -19], 14],
  ['G-trees', [35, null, -180, 95, 0], 14],
  ['G-low', [35, null, -180, 95, 0], 8.25],
  ['G-close', [37, null, -178, 75, -26], 16],
  ['G-gravel', [-5, null, -70, 5, -11], 14],
  ['G-road', [19, null, -176, 355, -9], 15.75],
  ['G-sunset', [5, null, -70, 273, 0], 18.8],
  ['G-night', [5, null, -70, 0, 7], 1],
  ['G-shore', [-11215, null, -4650, 90, -4], 14],
  ['G-pass', [2950, null, -9400, 55, 4], 14],
  ['G-cub', [-6, null, 9, 132, 0], 14],
  ['G-store', [-6, null, -13, 296, 0], 14],
  ['G-hangar', [-12, null, -15, 235, 3], 14],
  ['G-back', [12, 420, -264, 180, -12], 14],
  ['G-bench', [12, 145, -264, 98, -8], 14],
  ['G-slope', [12, 510, -264, 98, -25], 14],
  ['G-overhead', [12, 1240, -264, 98, -76], 14],
  ['G-falls', [9070, 95, -8510, 0, -6.7], 14],
  ['G-pool', [9070, 338, -8684, 0, -90], 14],
  ['G-spray', [9078, 5, -8765, 353, 14], 14],
  ['G-profile', [8955, 67, -8830, 79, -7], 14],
  ['G-crest', [9006, 132, -8841, 52, -31], 14],
  ['G-chute', [300, 50, -17790, 24, 9], 14],
  ['G-dawn', [12, 450, -264, 90, 0], 8.2],
  // On foot in the high country above Spruce Creek.
  ['H-creek', [1262, null, 1432, 60, -10], 14],
  ['H-gully', [2120, null, -260, 6, 4], 14],
  ['H-scree', [2720, null, -440, 36, -6], 14],
  ['H-ridge', [2900, null, -1380, 200, -10], 16],
  ['H-meadow', [2020, null, -320, 120, -8], 14],
  ['H-wall', [1850, 520, -420, 85, -8], 14],
]) VIEWS[name] = { ...VIEWS['E-ramp'], eye, hour, cockpit: false, mode: eye[1] === null ? 'walk' : 'flight' }

// Fly the same sightline with the same air mass before and after the sun
// clears the mountains. Keep the lookouts tied to the surveyed strips.
for (const [key, name, height, yaw, pitch, dawn] of [
  ['copper', 'Copper Jack', 270, 87, -8, 8.3],
  ['otter', 'Otter Bar', 297, 110, -5, 8.3],
  ['needle', 'Needle Pass', 252, 83, -8, 8.55],
]) {
  const { x, y, z } = survey.strips.find(strip => strip.name === name)
  for (const [light, hour] of [['dawn', dawn], ['day', 14]]) {
    VIEWS[`G-${key}-${light}`] = {
      ...VIEWS['E-ramp'], eye: [x, y + height, z, yaw, pitch], hour, cockpit: false,
      weather: { wx: 1.5, wz: 1, mist: .18 },
    }
  }
}

function parseArgs(argv) {
  const opts = {
    mode: 'shots',
    url: 'http://127.0.0.1:5177/',
    base: null,
    cand: null,
    out: 'artifacts/scorecard',
    views: defaultViews,
    width: 1920,
    height: 1080,
    scale: 1,
    frames: 300,
    warmup: 60,
    rounds: 1,
    chrome: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--mode') opts.mode = argv[++i]
    else if (a === '--url') opts.url = argv[++i]
    else if (a === '--base') opts.base = argv[++i]
    else if (a === '--cand') opts.cand = argv[++i]
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--views') opts.views = argv[++i].split(',').filter(Boolean)
    else if (a === '--width') opts.width = Number(argv[++i])
    else if (a === '--height') opts.height = Number(argv[++i])
    else if (a === '--scale') opts.scale = Number(argv[++i])
    else if (a === '--frames') opts.frames = Number(argv[++i])
    else if (a === '--warmup') opts.warmup = Number(argv[++i])
    else if (a === '--rounds') opts.rounds = Number(argv[++i])
    else if (a === '--chrome') opts.chrome = argv[++i]
  }
  if (opts.mode === 'abba' && !argv.includes('--width')) {
    opts.width = 3456
    opts.height = 2160
    opts.scale = 0.5
  }
  return opts
}

function percentile(arr, q) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))] * 1000) / 1000
}

function summarize(raw) {
  return {
    nGpu: raw.gpuMs.length,
    gpu50: percentile(raw.gpuMs, 0.5),
    gpu95: percentile(raw.gpuMs, 0.95),
    nCpu: raw.cpuMs.length,
    cpu50: percentile(raw.cpuMs, 0.5),
    cpu95: percentile(raw.cpuMs, 0.95),
    calls: raw.calls,
    tris: raw.tris,
    scale: raw.scale,
  }
}

async function openReadyPage(browser, url, width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
  })
  const errors = []
  page.on('pageerror', (e) => {
    const msg = `pageerror: ${e.message}`
    errors.push(msg)
    console.error(msg)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const msg = `console.error: ${m.text()}`
      errors.push(msg)
      console.error(msg)
    }
  })
  const timeout = captureTimeout(180000)
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout })
  await page.waitForFunction(() => !!window.__gg?.stage, undefined, { timeout })
  const gpu = await page.evaluate(() => {
    const gl = window.__gg.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })
  console.error(`renderer: ${gpu}`)
  if (/swiftshader|llvmpipe/i.test(gpu)) throw new Error('Chrome fell back to software rendering. Set ANGLE to gl, gl-egl or vulkan.')
  await page.evaluate(() => window.__gg.launch())
  await page.evaluate(() => window.__gg.stage.waitFrames(30))
  return { page, errors }
}

export async function lockView(page, view, aov, scale = 1) {
  await page.evaluate(
    async ({ view, scale, aov }) => {
      const gg = window.__gg
      if (aov !== undefined) gg.aov?.(aov)
      let afterCamera
      if (view.eye) {
        const [x, y, z, heading, pitch] = view.eye
        const elevation = y ?? (await import('/src/land.ts')).altitude(x, z) + 1.65
        afterCamera = camera => {
          // Keep the original exterior inspection lens across the move
          // to walking mode. The gameplay cameras keep their own lenses.
          camera.fov = 56
          camera.updateProjectionMatrix()
          camera.position.set(x, elevation, z)
          camera.rotation.set(pitch * Math.PI / 180, -heading * Math.PI / 180, 0, 'YXZ')
          camera.updateMatrixWorld()
        }
      }
      if (!view.at) {
        gg.launch()
      }
      const spawn = {
        x: gg.plane.x,
        y: gg.plane.y,
        z: gg.plane.z,
        heading: gg.plane.heading,
        pitch: gg.plane.pitch,
        bank: gg.plane.bank,
        ground: gg.plane.ground,
      }
      gg.stage.lock({
        mode: view.mode,
        cockpit: view.cockpit,
        hour: view.hour,
        preset: view.preset,
        scale,
        fixedDt: 1 / 60,
        gaze: view.gaze,
        afterCamera,
        holdPlane(p) {
          if (view.at) {
            p.x = view.at[0]
            p.y = view.at[1]
            p.z = view.at[2]
            p.heading = view.hpb[0] * (Math.PI / 180)
            p.pitch = view.hpb[1] * (Math.PI / 180)
            p.bank = view.hpb[2] * (Math.PI / 180)
            p.speed = view.kt * 0.514444
            p.ground = false
          } else {
            p.x = spawn.x
            p.y = spawn.y
            p.z = spawn.z
            p.heading = spawn.heading
            p.pitch = spawn.pitch
            p.bank = spawn.bank
            p.speed = 0
            p.ground = spawn.ground
          }
          // Plane derives ground speed from velocity. Hold level flight
          // along the selected heading and clear all motion when parked.
          p.vx = p.speed * Math.sin(p.heading)
          p.vy = 0
          p.vz = -p.speed * Math.cos(p.heading)
          p.crash = ''
        },
      })
      if (view.weather) gg.world.weather.set(view.weather, 0)
    },
    { view, scale, aov },
  )
}

export async function stageView(page, view, warmupFrames, aov, scale = 1) {
  await lockView(page, view, aov, scale)
  await waitForScene(page, { warmup: warmupFrames })
}

async function runShots(browser, opts) {
  await mkdir(opts.out, { recursive: true })
  const { page, errors } = await openReadyPage(browser, opts.url, opts.width, opts.height)
  const report = {}
  try {
    for (const name of opts.views) {
      const view = VIEWS[name]
      if (!view) throw new Error(`Unknown view: ${name}`)
      await stageView(page, view, opts.warmup, undefined, opts.scale)
      await page.evaluate(() => window.__gg.stage.record(true))
      await page.evaluate(() => window.__gg.stage.waitFrames(30))
      const raw = await page.evaluate(() => {
        const { stage, world, camera, aircraftModel } = window.__gg
        const sample = stage.record(false)
        // A walk far from the Cub can otherwise look plausible while the
        // entire local shadow map is still parked on the apron.
        const sun = world?.weather?.sun
        if (sun && camera && aircraftModel) {
          sample.shadowToEyeM = sun.target.position.distanceTo(camera.position)
          sample.shadowToPlaneM = sun.target.position.distanceTo(aircraftModel.root.position)
        }
        return sample
      })
      const file = join(opts.out, `${name}.png`)
      await page.screenshot({ path: file })
      report[name] = { file, raw, ...summarize(raw) }
      console.log(`shot ${name}: gpu50=${report[name].gpu50}ms cpu50=${report[name].cpu50}ms calls=${report[name].calls}`)
    }
  } finally {
    await page.close()
    // Keep the matching timing samples if a later viewpoint times out.
    await writeFile(join(opts.out, 'scorecard.json'), JSON.stringify({ opts, errors, report }, null, 2))
  }
  if (errors.length) {
    console.error('Console/page errors:', errors)
    process.exitCode = 1
  }
}

export function summarizeAbba(legs, views) {
  const failedLegs = legs
    .filter((l) => l.contextLost || !views.every((name) => l.perView?.[name]?.calls > 0 && l.perView?.[name]?.gpu50 > 0))
    .map(({ round, which, contextLost, errors, perView }) => ({
      round,
      which,
      contextLost: !!contextLost,
      errors: errors ?? [],
      completedViews: Object.keys(perView ?? {}),
    }))
  const valid = failedLegs.length === 0 && legs.length > 0
  const summary = {}
  for (const name of views) {
    const baseLegs = legs
      .filter((l) => l.which === 'base' && !l.contextLost && l.perView?.[name]?.calls > 0 && l.perView?.[name]?.gpu50 > 0)
      .map((l) => l.perView[name])
    const candLegs = legs
      .filter((l) => l.which === 'cand' && !l.contextLost && l.perView?.[name]?.calls > 0 && l.perView?.[name]?.gpu50 > 0)
      .map((l) => l.perView[name])
    if (!valid || !baseLegs.length || !candLegs.length) {
      summary[name] = null
      continue
    }
    const avg = (arr, k) => Math.round((arr.reduce((s, x) => s + x[k], 0) / arr.length) * 1000) / 1000
    const bGpu50 = avg(baseLegs, 'gpu50')
    const cGpu50 = avg(candLegs, 'gpu50')
    const bCpu95 = avg(baseLegs, 'cpu95')
    const cCpu95 = avg(candLegs, 'cpu95')
    summary[name] = {
      baseGpu50: bGpu50,
      candGpu50: cGpu50,
      deltaGpu50: Math.round((cGpu50 - bGpu50) * 1000) / 1000,
      baseCpu95: bCpu95,
      candCpu95: cCpu95,
      deltaCpu95: Math.round((cCpu95 - bCpu95) * 1000) / 1000,
      baseCalls: baseLegs[0].calls,
      candCalls: candLegs[0].calls,
    }
  }
  return { valid, failedLegs, summary }
}

export async function runAbba(browser, opts) {
  if (!opts.base || !opts.cand) throw new Error('--mode abba requires --base <url> --cand <url>')
  await mkdir(opts.out, { recursive: true })
  const legs = []
  const order = ['base', 'cand', 'cand', 'base']
  const urls = { base: opts.base, cand: opts.cand }

  for (let r = 0; r < opts.rounds; r++) {
    for (const which of order) {
      const attempts = []
      let recorded = null
      for (let attempt = 0; attempt < 2; attempt++) {
        const { page, errors } = await openReadyPage(browser, urls[which], opts.width, opts.height)
        try {
          const perView = {}
          let contextLost = false
          for (const name of opts.views) {
            const view = VIEWS[name]
            if (!view) throw new Error(`Unknown view: ${name}`)
            await stageView(page, view, opts.warmup, undefined, opts.scale)
            await page.evaluate(() => window.__gg.stage.record(true))
            await page.evaluate((n) => window.__gg.stage.waitFrames(n), opts.frames)
            const raw = await page.evaluate(() => window.__gg.stage.record(false))
            perView[name] = summarize(raw)
            if (perView[name].calls === 0 || perView[name].gpu50 === 0) {
              contextLost = true
              console.warn(`abba r${r} ${which} ${name}: empty GPU leg (calls=${perView[name].calls}, gpu50=${perView[name].gpu50}) — retrying attempt ${attempt + 1}`)
              break
            }
            console.log(
              `abba r${r} ${which} ${name}: gpu50=${perView[name].gpu50}ms gpu95=${perView[name].gpu95}ms cpu50=${perView[name].cpu50}ms cpu95=${perView[name].cpu95}ms calls=${perView[name].calls}`,
            )
          }
          recorded = { round: r, which, attempt, errors, perView, contextLost }
          attempts.push(recorded)
          if (!contextLost) break
        } finally {
          await page.close()
        }
      }
      legs.push({ ...recorded, attempts })
    }
  }

  const { valid, failedLegs, summary } = summarizeAbba(legs, opts.views)
  for (const name of opts.views) {
    const s = summary[name]
    if (!s) {
      console.error(`DELTA ${name}: INVALID (failed ABBA legs: ${failedLegs.length})`)
    } else {
      console.log(
        `DELTA ${name}: gpu50=${s.deltaGpu50 >= 0 ? '+' : ''}${s.deltaGpu50}ms (${s.baseGpu50} -> ${s.candGpu50}) | cpu95=${s.deltaCpu95 >= 0 ? '+' : ''}${s.deltaCpu95}ms (${s.baseCpu95} -> ${s.candCpu95}) | calls=${s.baseCalls}->${s.candCalls}`,
      )
    }
  }

  const report = { valid, failedLegs, opts, legs, summary }
  await writeFile(join(opts.out, 'abba.json'), JSON.stringify(report, null, 2))
  if (!valid) {
    console.error(`ABBA comparison invalidated by ${failedLegs.length} failed leg(s)`)
    process.exitCode = 1
  }
  return report
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2))
  const browser = await chromium.launch({
    executablePath: opts.chrome,
    args: [
      '--use-gl=angle',
      ...(process.env.ANGLE === 'vulkan'
        ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--use-vulkan=native', '--disable-vulkan-surface']
        : [`--use-angle=${process.env.ANGLE ?? 'gl-egl'}`]),
      '--enable-gpu',
      '--ignore-gpu-blocklist',
    ],
  })
  try {
    if (opts.mode === 'abba') await runAbba(browser, opts)
    else await runShots(browser, opts)
  } finally {
    await browser.close()
  }
}
