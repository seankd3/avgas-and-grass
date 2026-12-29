// Renders the career's voices with Kokoro and writes public/voices/. Runs on the home desktop,
// where the model lives; from the laptop use tools/voices/remote.sh, which syncs and calls this.
//
//   node tools/voices/build.mjs           list what would be rendered
//   node tools/voices/build.mjs render    render what's missing, then write the clips and manifest
//
// Every clip ever rendered stays in the cache (~/gg/voices/out), keyed by voice and wording, so
// a rerun renders only new or changed lines. Batches go through the desktop's `turn` queue.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const home = process.env.GG_VOICES_HOME ?? join(homedir(), 'gg/voices')
const cache = join(home, 'out')
const out = join(root, 'public/voices')

const load = async (path) => (await runnerImport(join(root, path))).module
const inv = await load('tools/voices/inventory.ts')
const lib = await load('src/voice/library.ts')
const { cast } = await load('src/career/cast.ts')

const voices = Object.fromEntries(Object.values(cast).map((s) => [s.id, s.voice.neural]))
const voiceTag = (speaker) => createHash('sha1').update(JSON.stringify(voices[speaker])).digest('hex').slice(0, 6)
const items = inv.inventory().map((it) => ({ ...it, file: `${it.speaker}-${voiceTag(it.speaker)}/${lib.key(it.speaker, it.text).split('/')[1]}.ogg` }))
const unique = [...new Map(items.map((it) => [it.file, it])).values()]
const counts = {}
for (const it of unique) counts[it.speaker] = (counts[it.speaker] ?? 0) + 1
console.log(`${unique.length} clips`, counts)
if (process.argv[2] !== 'render') process.exit(0)

mkdirSync(cache, { recursive: true })
const job = join(cache, '.job.json')
// Whole lines first, a few from each radio voice in turn, then the words lines are joined from.
const whole = (it) => it.text.split(/\s+/).length >= 6
const turns = new Map()
const order = unique
  .map((it) => ({ it, n: whole(it) ? (turns.set(it.speaker, (turns.get(it.speaker) ?? 0) + 1), turns.get(it.speaker)) : Infinity }))
  .sort((a, b) => a.n - b.n)
  .map(({ it }) => ({ file: it.file, speaker: it.speaker, text: it.text }))
writeFileSync(job, JSON.stringify({ voices, lines: order }))
// On the GPU (Kokoro takes under 1 GB); the CPUs are usually busy with everyone else's builds.
for (let failures = 0; ; ) {
  const python = `${home}/.venv/bin/python -I ${join(root, 'tools/voices/kokoro.py')} render ${job} ${cache} 1500`
  let report = ''
  try {
    report = execFileSync(join(homedir(), '.local/bin/turn'), ['gg-voices-render', python], {
      env: { ...process.env, TURN_LIMIT: '30m', TURN_GPU: '1', GG_TTS_DEVICE: 'cuda', HF_HUB_OFFLINE: '1', PYTORCH_CUDA_ALLOC_CONF: 'expandable_segments:True' },
      stdio: ['ignore', 'pipe', 'inherit'],
    }).toString()
  } catch (error) {
    if (++failures > 20) throw error
    console.log('batch failed; trying again in a minute')
    execFileSync('sleep', ['60'])
    continue
  }
  const left = JSON.parse(report.trim().split('\n').pop()).remaining
  console.log(`${left} left to render`)
  if (!left) break
}
rmSync(job)

// Ship exactly the clips the manifest lists.
mkdirSync(out, { recursive: true })
const keep = new Set(unique.map((it) => it.file))
const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
for (const f of walk(out)) if (f.endsWith('.ogg') && !keep.has(relative(out, f))) rmSync(f)
for (const d of readdirSync(out)) if (statSync(join(out, d)).isDirectory() && !readdirSync(join(out, d)).length) rmSync(join(out, d), { recursive: true })

// Duration from the last Ogg page's granule position, less the Opus pre-skip, at 48 kHz.
function seconds(path) {
  const b = readFileSync(path)
  const granule = Number(b.readBigUInt64LE(b.lastIndexOf('OggS') + 6))
  return Math.round(((granule - b.readUInt16LE(b.indexOf('OpusHead') + 10)) / 48000) * 1000) / 1000
}
const clips = {}
let bytes = 0
for (const it of unique) {
  const to = join(out, it.file)
  if (!existsSync(to)) {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(cache, it.file), to)
  }
  bytes += statSync(to).size
  ;(clips[it.speaker] ??= []).push({ file: it.file, text: it.text, seconds: seconds(to) })
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ version: 1, clips }))
console.log(`wrote ${unique.length} clips, ${(bytes / 1048576).toFixed(2)} MB`)
