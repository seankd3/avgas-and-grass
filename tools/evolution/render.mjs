#!/usr/bin/env node
// Renders one continuous flight along a recorded track while the game's code advances through
// its git history: segment i of the track is drawn by commit i. See README.md for usage.
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { at, duration, flights, parseTrack, pickFlight, segments, spread } from './track.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const { values: o } = parseArgs({
  options: {
    track: { type: 'string' },
    commits: { type: 'string' },
    from: { type: 'string', default: '5c296e7' },
    ref: { type: 'string', default: 'live' },
    pick: { type: 'string' },
    flight: { type: 'string', default: 'longest' },
    start: { type: 'string', default: '0' },
    duration: { type: 'string' },
    speed: { type: 'string', default: '1' },
    view: { type: 'string', default: 'cockpit' },
    fade: { type: 'string', default: '0.5' },
    captions: { type: 'boolean', default: false },
    out: { type: 'string' },
    work: { type: 'string' },
    repo: { type: 'string' },
    deps: { type: 'string' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    fps: { type: 'string', default: '60' },
    preroll: { type: 'string', default: '1' },
    jobs: { type: 'string', default: '1' },
    port: { type: 'string', default: '5320' },
    chrome: { type: 'string', default: '/usr/bin/google-chrome-stable' },
    font: { type: 'string' },
    rebuild: { type: 'boolean', default: false },
    'build-only': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})
if (o.help || !o.track) {
  console.log(readFileSync(join(here, 'README.md'), 'utf8'))
  process.exit(o.help ? 0 : 1)
}

const W = Number(o.width),
  H = Number(o.height),
  fps = Number(o.fps),
  speed = Number(o.speed),
  jobs = Math.max(1, Number(o.jobs))
const repo = resolve(o.repo ?? git(['rev-parse', '--show-toplevel'], here).trim())
const deps = realpathSync(o.deps ?? join(repo, 'node_modules'))
const work = resolve(o.work ?? join(repo, 'artifacts/evolution'))
const out = resolve(o.out ?? join(work, 'evolution.mp4'))
const started = Date.now()
delete process.env.VITE_LIVE // never build the live-only crew radio into a version

function git(args, cwd = repo) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 })
}
function log(...parts) {
  console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s]`, ...parts)
}

// --- Commits -------------------------------------------------------------------------------
function resolveRef(ref) {
  for (const r of [ref, 'origin/' + ref]) {
    try {
      return git(['rev-parse', '--verify', '--quiet', r + '^{commit}']).trim()
    } catch {
      /* Try the next spelling. */
    }
  }
  throw new Error(`Unknown commit or branch: ${ref}`)
}
const describe = (rev) => {
  const [sha, short, date, subject] = git(['log', '-1', '--format=%H%x1f%h%x1f%cI%x1f%s', rev, '--']).trim().split('\x1f')
  return { sha, short, date, subject }
}
let commits = o.commits
  ? o.commits.split(',').map((c) => describe(resolveRef(c.trim())))
  : git(['log', '--reverse', '--format=%H', `${resolveRef(o.from)}^..${resolveRef(o.ref)}`, '--', 'src', 'index.html'])
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(describe)
if (o.pick) commits = spread(commits, Number(o.pick))
if (!commits.length) throw new Error('No commits to render.')

// --- Track ---------------------------------------------------------------------------------
const flight = pickFlight(flights(parseTrack(readFileSync(o.track, 'utf8'))), o.flight)
const t0 = flight[0].time + Number(o.start)
const span = o.duration ? Number(o.duration) : flight[flight.length - 1].time - t0
const frames = Math.round((span / speed) * fps)
const fadeFrames = commits.length > 1 ? Math.round(Number(o.fade) * fps) : 0
const segs = segments(commits.length, frames, fadeFrames)
if (segs.some((s) => s.frames < Math.max(2, fadeFrames))) throw new Error('Too many commits for this length; use --pick or a longer --duration.')
const trackTime = (frame) => t0 + (frame / fps) * speed
const stateAt = (frame) => {
  const s = at(flight, trackTime(frame))
  if (o.view === 'cockpit') s.cockpit = true
  return s
}
log(`${commits.length} versions over ${(frames / fps).toFixed(1)} s of video (${span.toFixed(1)} s of a ${duration(flight).toFixed(1)} s flight at ${speed}x)`)

// --- Builds --------------------------------------------------------------------------------
const tool = createHash('sha1').update(readFileSync(join(here, 'replay.mjs'))).digest('hex').slice(0, 12)
const builds = new Map() // sha -> { ok, error }
async function buildAll() {
  const { build } = await import('vite')
  const { replay } = await import('./replay.mjs')
  for (const c of commits) {
    if (builds.has(c.sha)) continue
    const outDir = join(work, 'builds', c.sha),
      status = outDir + '.json'
    if (!o.rebuild && existsSync(status)) {
      const s = JSON.parse(readFileSync(status, 'utf8'))
      if (s.tool === tool) {
        builds.set(c.sha, s)
        continue
      }
    }
    const src = join(work, 'src', c.sha)
    rmSync(src, { recursive: true, force: true })
    mkdirSync(src, { recursive: true })
    execFileSync('sh', ['-c', `git -C "$1" archive --format=tar "$2" | tar -x -C "$3"`, 'sh', repo, c.sha, src])
    symlinkSync(deps, join(src, 'node_modules'), 'dir')
    const begun = Date.now()
    let s
    try {
      await build({
        root: src,
        configFile: false,
        envDir: false,
        base: './',
        logLevel: 'error',
        cacheDir: join(work, 'vite-cache'),
        plugins: [replay()],
        build: { outDir, emptyOutDir: true, target: 'esnext', minify: false, reportCompressedSize: false },
      })
      s = { ok: true, tool }
    } catch (e) {
      s = { ok: false, tool, error: String(e?.message ?? e).slice(0, 2000) }
    }
    writeFileSync(status, JSON.stringify(s))
    builds.set(c.sha, s)
    log(`build ${c.short} ${s.ok ? 'ok' : 'FAILED'} in ${((Date.now() - begun) / 1000).toFixed(1)} s  ${c.subject}`)
    if (!s.ok) log('  ' + s.error.split('\n')[0])
  }
}

// --- Static server for the builds ----------------------------------------------------------
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json' }
function serve() {
  const root = join(work, 'builds')
  const server = createServer((req, res) => {
    const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (!path.startsWith(root + '/') || !existsSync(path) || !statSync(path).isFile()) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' })
    createReadStream(path).pipe(res)
  })
  return new Promise((ok, fail) => server.once('error', fail).listen(Number(o.port), '127.0.0.1', () => ok(server)))
}

// --- Captions ------------------------------------------------------------------------------
function font() {
  if (o.font) return o.font
  const barlow = join(deps, '@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff')
  if (existsSync(barlow)) return barlow
  return execFileSync('fc-match', ['-f', '%{file}', 'sans:bold'], { encoding: 'utf8' }).trim()
}
function wrap(text, width) {
  const lines = ['']
  for (const word of text.split(/\s+/)) {
    const line = lines[lines.length - 1]
    if (line && (line + ' ' + word).length > width) lines.push(word)
    else lines[lines.length - 1] = line ? line + ' ' + word : word
  }
  return lines
}
const esc = (path) => path.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
function captionFilter(c, seg, file) {
  const scale = H / 1080
  const size = Math.round(46 * scale),
    small = Math.round(28 * scale),
    gap = Math.round(10 * scale)
  const lines = wrap(c.subject, Math.round(W / (size * 0.42)))
  const time = new Date(c.date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })
  writeFileSync(file + '.subject.txt', lines.join('\n'))
  writeFileSync(file + '.meta.txt', `${time}  ·  ${c.short}`)
  const left = Math.round(84 * scale),
    bottom = H - Math.round(96 * scale)
  const subjectY = bottom - lines.length * (size + gap)
  const a = Math.max(0.2, fadeFrames / fps + 0.2),
    b = Math.min(seg.frames / fps - 0.3, a + 5)
  const alpha = `if(lt(t,${a}),0,if(lt(t,${a + 0.5}),(t-${a})/0.5,if(lt(t,${b - 0.5}),1,if(lt(t,${b}),(${b}-t)/0.5,0))))`
  const f = esc(font())
  const common = `fontfile='${f}':shadowcolor=black@0.6:shadowx=2:shadowy=2:box=1:boxcolor=black@0.32:boxborderw=${Math.round(10 * scale)}:alpha='${alpha}':x=${left}`
  return [
    `drawtext=${common}:textfile='${esc(file + '.meta.txt')}':fontsize=${small}:fontcolor=0xffa938:y=${subjectY - small - gap * 1.5}`,
    `drawtext=${common}:textfile='${esc(file + '.subject.txt')}':fontsize=${size}:fontcolor=white:line_spacing=${gap}:y=${subjectY}`,
  ].join(',')
}

// --- Rendering -----------------------------------------------------------------------------
const gpuArgs = ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--enable-gpu', '--ignore-gpu-blocklist']
const crashed = new Set()
const usable = (sha) => builds.get(sha)?.ok && !crashed.has(sha)
// The version for segment i: its own commit, else the latest earlier one that works, else the next.
function versionFor(i) {
  for (let j = i; j >= 0; j--) if (usable(commits[j].sha)) return commits[j]
  for (let j = i + 1; j < commits.length; j++) if (usable(commits[j].sha)) return commits[j]
  return undefined
}

// Segments keep the captured JPEG frames as they are; the one H.264 encode happens when joining.
function encoder(file) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'copy', file]
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] })
  const done = new Promise((ok, fail) => ff.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)))))
  done.catch(() => {})
  return {
    async write(buf) {
      if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain')
    },
    async end() {
      ff.stdin.end()
      await done
    },
    kill: () => ff.kill('SIGKILL'),
  }
}

async function renderSegment(browser, seg, version, file) {
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let enc
  const time = { load: 0, step: 0, shot: 0, write: 0 }
  let mark = Date.now()
  const lap = (k) => {
    const now = Date.now()
    time[k] += now - mark
    mark = now
  }
  try {
    await page.goto(`http://127.0.0.1:${o.port}/${version.sha}/index.html`, { waitUntil: 'load', timeout: 60_000 })
    await page.waitForFunction(() => window.__ggReplay?.ready(), null, { timeout: 120_000, polling: 100 })
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
    const started = await page.evaluate(() => {
      const start = document.getElementById('start')
      if (start) start.click()
      else dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter' }))
      return !!start
    })
    if (!started) errors.push('No #start button; pressed Enter')
    const cdp = await context.newCDPSession(page)
    const ms = (1000 / fps) * speed
    const step = async (frame) => {
      const r = await page.evaluate(([s, ms]) => window.__ggReplay.step(s, ms), [stateAt(frame), ms])
      if (!r.alive) throw new Error('The game stopped drawing frames' + (errors.length ? ': ' + errors.at(-1) : ''))
      if (r.dialog) throw new Error('The game opened a dialog')
    }
    const preroll = Math.round(Number(o.preroll) * fps)
    for (let f = seg.first - preroll; f < seg.first; f++) await step(f)
    lap('load')
    enc = encoder(file)
    const end = seg.first + seg.frames + seg.extra
    for (let f = seg.first; f < end; f++) {
      await step(f)
      lap('step')
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90, optimizeForSpeed: true })
      lap('shot')
      await enc.write(Buffer.from(data, 'base64'))
      lap('write')
    }
    await enc.end()
    lap('write')
    return { ok: true, errors, time }
  } catch (e) {
    enc?.kill()
    return { ok: false, error: String(e?.message ?? e).split('\n')[0], errors }
  } finally {
    await context.close().catch(() => {})
  }
}

async function main() {
  mkdirSync(join(work, 'segments'), { recursive: true })
  await buildAll()
  if (o['build-only']) return
  const server = await serve()
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({
    executablePath: o.chrome,
    headless: true,
    args: [...gpuArgs, '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  })
  try {
    const probe = await browser.newPage()
    log('GPU:', await probe.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      const info = gl?.getExtension('WEBGL_debug_renderer_info')
      return gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'no WebGL 2'
    }))
    await probe.close()
    const results = new Array(segs.length)
    let next = 0
    const renderBegun = Date.now()
    await Promise.all(
      Array.from({ length: Math.min(jobs, segs.length) }, async () => {
        while (next < segs.length) {
          const seg = segs[next++]
          const file = join(work, 'segments', `${String(seg.index).padStart(3, '0')}.nut`)
          for (;;) {
            const version = versionFor(seg.index)
            if (!version) throw new Error('No version of the game builds and runs.')
            const intended = commits[seg.index]
            const held = version.sha !== intended.sha
            const begun = Date.now()
            const r = await renderSegment(browser, seg, version, file)
            if (r.ok) {
              const secs = (seg.frames + seg.extra) / fps
              const parts = Object.entries(r.time).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)}`).join(', ')
              log(`segment ${seg.index + 1}/${segs.length} ${version.short}${held ? ` (holding for ${intended.short})` : ''}: ${secs.toFixed(2)} s in ${((Date.now() - begun) / 1000).toFixed(1)} s (${parts})  ${version.subject}`)
              results[seg.index] = { ...seg, file, commit: intended, shown: version, held, errors: r.errors.slice(0, 5) }
              break
            }
            log(`segment ${seg.index + 1} with ${version.short} failed: ${r.error}`)
            crashed.add(version.sha)
          }
        }
      }),
    )
    const renderSecs = (Date.now() - renderBegun) / 1000
    const assembleBegun = Date.now()
    await assemble(results)
    const assembleSecs = (Date.now() - assembleBegun) / 1000
    const videoSecs = frames / fps
    const manifest = {
      out,
      track: resolve(o.track),
      seconds: videoSecs,
      size: [W, H],
      fps,
      speed,
      renderSeconds: renderSecs,
      renderSecondsPerVideoSecond: renderSecs / videoSecs,
      encodeSeconds: assembleSecs,
      builds: Object.fromEntries([...builds].map(([sha, s]) => [sha, s.ok ? 'ok' : s.error.split('\n')[0]])),
      crashed: [...crashed],
      segments: results.map((r) => ({ index: r.index, from: trackTime(r.first), seconds: r.frames / fps, commit: r.commit, shown: r.shown.sha, held: r.held, errors: r.errors })),
    }
    writeFileSync(join(work, 'manifest.json'), JSON.stringify(manifest, null, 2))
    log(`wrote ${out}: ${videoSecs.toFixed(1)} s; frames took ${renderSecs.toFixed(0)} s (${manifest.renderSecondsPerVideoSecond.toFixed(1)} s per video second), encoding ${assembleSecs.toFixed(0)} s`)
  } finally {
    await browser.close()
    server.close()
  }
}

// Joins the segments, crossfading each version into the next at the same point of the flight.
async function assemble(results) {
  mkdirSync(dirname(out), { recursive: true })
  const args = ['-hide_banner', '-loglevel', 'error', '-y']
  for (const r of results) args.push('-i', r.file)
  // Captions go on each segment before the crossfades; a held version gets none.
  let filter = ''
  const input = results.map((r, i) => {
    if (!o.captions || r.held) return `[${i}:v]`
    filter += `[${i}:v]${captionFilter(r.shown, r, join(work, 'segments', String(i).padStart(3, '0')))}[c${i}];`
    return `[c${i}]`
  })
  let last = input[0],
    offset = 0
  for (let i = 1; i < results.length; i++) {
    offset += results[i - 1].frames
    const label = i === results.length - 1 ? '[v]' : `[v${i}]`
    filter += fadeFrames
      ? `${last}${input[i]}xfade=transition=fade:duration=${fadeFrames / fps}:offset=${offset / fps}${label};`
      : ''
    last = label
  }
  if (!fadeFrames && results.length > 1) filter += input.join('') + `concat=n=${results.length}:v=1:a=0[v];`
  if (results.length === 1) filter += `${input[0]}null[v];`
  args.push('-filter_complex', filter.replace(/;$/, ''), '-map', '[v]')
  args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart', out)
  const ff = spawn('ffmpeg', args, { stdio: 'inherit' })
  const [code] = await once(ff, 'exit')
  if (code !== 0) throw new Error(`ffmpeg could not join the segments (${code})`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
