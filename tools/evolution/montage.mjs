#!/usr/bin/env node
// Turns the live session's time-lapse frames into a video, with optional captions of what Sean
// said and what changed, and writes a markdown index of saved clips. See README.md for usage.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { idTime, landedBefore, savedAt, schedule, videoTime } from './timeline.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const { values: o } = parseArgs({
  options: {
    live: { type: 'string' },
    repo: { type: 'string' },
    ref: { type: 'string', default: 'live' },
    fps: { type: 'string', default: '8' },
    captions: { type: 'boolean', default: false },
    words: { type: 'string', default: '4' },
    out: { type: 'string' },
    clips: { type: 'string', default: join(homedir(), 'Videos/gravel-and-gasoline/clips') },
    index: { type: 'string' },
    'index-only': { type: 'boolean', default: false },
    'no-index': { type: 'boolean', default: false },
    font: { type: 'string', default: 'Liberation Sans' },
    tz: { type: 'string', default: 'America/Chicago' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})
if (o.help) {
  console.log(readFileSync(join(here, 'README.md'), 'utf8'))
  process.exit(0)
}
const repo = resolve(o.repo ?? execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: here, encoding: 'utf8' }).trim())
const live = resolve(o.live ?? join(repo, '.live'))
const W = Number(o.width),
  H = Number(o.height),
  fps = Number(o.fps)

// --- Sources -------------------------------------------------------------------------------
function frames() {
  const dir = join(live, 'notes')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => /^tl-.*\.jpg$/.test(f))
    .map((f) => ({ file: join(dir, f), at: idTime(f) }))
    .filter((f) => Number.isFinite(f.at))
    .sort((a, b) => a.at - b.at)
}
function notes() {
  const file = join(live, 'log.jsonl')
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      const n = JSON.parse(line)
      // The id is when Sean started speaking; `at` is when the transcript was ready.
      const at = idTime(n.id)
      if (n.text && Number.isFinite(at)) out.push({ at, text: n.text.trim() })
    } catch {
      /* Blank or partial line. */
    }
  }
  return out.sort((a, b) => a.at - b.at)
}
function commits() {
  return execFileSync('git', ['log', '--reverse', '--format=%H%x1f%h%x1f%cI%x1f%s', ref(), '--'], { cwd: repo, encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, short, date, subject] = l.split('\x1f')
      return { sha, short, at: Date.parse(date), subject }
    })
    .sort((a, b) => a.at - b.at)
}
function ref() {
  for (const r of [o.ref, 'origin/' + o.ref]) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', r], { cwd: repo, stdio: 'ignore' })
      return r
    } catch {
      /* Try the next spelling. */
    }
  }
  throw new Error(`Unknown branch: ${o.ref}`)
}
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: o.tz })

// --- Time-lapse ----------------------------------------------------------------------------
const assTime = (s) => {
  const cs = Math.round(s * 100)
  const h = Math.floor(cs / 360000),
    m = Math.floor((cs / 6000) % 60),
    sec = Math.floor((cs / 100) % 60)
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`
}
const assText = (s) => s.replace(/\\/g, '\\\\').replace(/[{}]/g, '').replace(/\n/g, '\\N')

function subtitles(shots, said, changed) {
  const times = shots.map((s) => s.at)
  const length = shots.length / fps
  const place = (list) => list.map((e) => ({ ...e, v: videoTime(times, e.at, fps) })).filter((e) => e.v < length)
  const words = Number(o.words)
  const voice = schedule(place(said.filter((n) => n.text.split(/\s+/).length >= words)).map((n) => ({ ...n, text: `“${n.text}”` })), { max: 4.5, end: length })
  const code = schedule(place(changed).map((c) => ({ ...c, text: c.subject })), { min: 1.4, max: 3, lag: 4, end: length })
  // The clock in the corner changes with each new minute of real time.
  const minutes = []
  shots.forEach((s, i) => {
    const text = clock(s.at)
    if (minutes.at(-1)?.text !== text) minutes.push({ text, start: i / fps })
  })
  minutes.forEach((m, i) => (m.end = minutes[i + 1]?.start ?? length))
  const scale = H / 1080
  const style = (name, size, colour, align, marginV, italic = 0) =>
    `Style: ${name},${o.font},${Math.round(size * scale)},${colour},&H000000FF,&H00000000,&H64000000,-1,${italic},0,0,100,100,0,0,1,${(2.4 * scale).toFixed(1)},${(1.2 * scale).toFixed(1)},${align},${Math.round(90 * scale)},${Math.round(90 * scale)},${Math.round(marginV * scale)},1`
  const event = (styleName, e, text) => `Dialogue: 0,${assTime(e.start)},${assTime(e.end)},${styleName},,0,0,0,,{\\fad(250,250)}${assText(text)}`
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Said', 44, '&H00FFFFFF', 2, 80, 1),
    style('Changed', 34, '&H0038A9FF', 7, 70),
    style('Clock', 30, '&H00E6E6E6', 9, 60),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...voice.map((e) => event('Said', e, e.text)),
    ...code.map((e) => event('Changed', e, `${e.short}  ${e.text}`)),
    ...minutes.map((m) => `Dialogue: 0,${assTime(m.start)},${assTime(m.end)},Clock,,0,0,0,,${m.text}`),
  ].join('\n')
}

function timelapse() {
  const shots = frames()
  if (!shots.length) return console.log(`No time-lapse frames in ${join(live, 'notes')}.`)
  const out = resolve(o.out ?? join(repo, 'artifacts/evolution/timelapse.mp4'))
  const work = join(dirname(out), 'montage')
  mkdirSync(work, { recursive: true })
  const list = join(work, 'frames.txt')
  const quote = (p) => `'${p.replace(/'/g, "'\\''")}'`
  writeFileSync(list, shots.map((s) => `file ${quote(s.file)}\nduration ${1 / fps}`).join('\n') + `\nfile ${quote(shots.at(-1).file)}\n`)
  let filter = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`
  if (o.captions) {
    const subs = join(work, 'captions.ass')
    writeFileSync(subs, subtitles(shots, notes(), commits()))
    filter += `,ass=${subs.replace(/([\\:'])/g, '\\$1')}`
  }
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filter, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
    { stdio: 'inherit' },
  )
  console.log(`${out}: ${shots.length} frames from ${clock(shots[0].at)} to ${clock(shots.at(-1).at)}, ${(shots.length / fps).toFixed(1)} s`)
}

// --- Clip index ----------------------------------------------------------------------------
function seconds(file) {
  try {
    return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))
  } catch {
    return NaN
  }
}
function index() {
  if (!existsSync(o.clips)) return console.log(`No clips folder at ${o.clips}.`)
  const files = readdirSync(o.clips)
    .filter((f) => /\.(mp4|mkv|mov|webm)$/i.test(f))
    .map((f) => join(o.clips, f))
  const list = commits(),
    said = notes()
  const rows = files
    .map((file) => {
      const length = seconds(file)
      const end = Number.isFinite(savedAt(basename(file))) ? savedAt(basename(file)) : statSync(file).mtimeMs
      const start = end - (Number.isFinite(length) ? length * 1000 : 0)
      return { file, length, start, end, commit: landedBefore(list, start), said: said.filter((n) => n.at >= start && n.at <= end) }
    })
    .sort((a, b) => a.start - b.start)
  const cell = (s) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const lines = [
    '# Saved clips',
    '',
    `Generated by tools/evolution/montage.mjs from ${o.clips}. "Version" is the last commit on \`${o.ref}\` that landed before the clip started.`,
    '',
    '| Clip | Recorded | Length | Version | What Sean said |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| [${basename(r.file)}](${encodeURI(basename(r.file))}) | ${clock(r.start)}–${clock(r.end)} | ${Number.isFinite(r.length) ? Math.round(r.length) + ' s' : '?'} | ${r.commit ? `\`${r.commit.short}\` ${cell(r.commit.subject)}` : '—'} | ${cell(r.said.map((n) => `“${n.text}”`).join(' ')) || '—'} |`,
    ),
    '',
  ]
  const file = resolve(o.index ?? join(o.clips, 'index.md'))
  writeFileSync(file, lines.join('\n'))
  console.log(`${file}: ${rows.length} clips`)
}

if (!o['index-only']) timelapse()
if (!o['no-index']) index()
