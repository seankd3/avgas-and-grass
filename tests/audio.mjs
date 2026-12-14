// Renders the scripted flights in src/audio/scenarios.ts to WAV files with spectrograms.
// Needs the dev server running: node tests/audio.mjs [url] [outdir] [scenario...]
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const [url = 'http://127.0.0.1:5319', out = 'artifacts/audio', ...only] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  args: ['--autoplay-policy=no-user-gesture-required'],
})
try {
  const page = await browser.newPage()
  page.on('console', (m) => m.type() !== 'debug' && console.log('page:', m.text()))
  await page.goto(url + '/src/audio/scenarios.ts')
  const names = only.length ? only : await page.evaluate(async () => Object.keys((await import('/src/audio/scenarios.ts')).scenarios))
  const summary = []
  for (const name of names) {
    const result = await page.evaluate(async (name) => {
      const { render } = await import('/src/audio/scenarios.ts')
      const { buffer, trace } = await render(name)
      const channels = [buffer.getChannelData(0), buffer.getChannelData(1)]
      const frames = buffer.length
      const pcm = new DataView(new ArrayBuffer(44 + frames * 4))
      const text = (at, s) => [...s].forEach((c, i) => pcm.setUint8(at + i, c.charCodeAt(0)))
      text(0, 'RIFF'); pcm.setUint32(4, 36 + frames * 4, true); text(8, 'WAVEfmt ')
      pcm.setUint32(16, 16, true); pcm.setUint16(20, 1, true); pcm.setUint16(22, 2, true)
      pcm.setUint32(24, buffer.sampleRate, true); pcm.setUint32(28, buffer.sampleRate * 4, true)
      pcm.setUint16(32, 4, true); pcm.setUint16(34, 16, true); text(36, 'data'); pcm.setUint32(40, frames * 4, true)
      let peak = 0, sum = 0
      for (let i = 0; i < frames; i++)
        for (let c = 0; c < 2; c++) {
          const x = channels[c][i]
          peak = Math.max(peak, Math.abs(x))
          sum += x * x
          pcm.setInt16(44 + i * 4 + c * 2, Math.max(-32768, Math.min(32767, Math.round(x * 32767))), true)
        }
      const bytes = new Uint8Array(pcm.buffer)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      const db = (x) => +(20 * Math.log10(Math.max(x, 1e-9))).toFixed(1)
      return { wav: btoa(binary), peak: db(peak), rms: db(Math.sqrt(sum / (frames * 2))), trace }
    }, name)
    const file = `${out}/${name}.wav`
    writeFileSync(file, Buffer.from(result.wav, 'base64'))
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-lavfi',
      `showspectrumpic=s=1400x560:mode=combined:fscale=log:color=intensity:legend=1:stop=12000`, `${out}/${name}.png`])
    // 0-600 Hz: the individual power strokes, misfires and the starter's labouring.
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-lavfi',
      `showspectrumpic=s=1400x560:mode=combined:fscale=lin:color=intensity:legend=1:start=0:stop=600`, `${out}/${name}-low.png`])
    const rpm = result.trace.filter((_, i) => i % 4 === 0).map((s) => `${s.t}s ${s.rpm} ${s.phase}`)
    summary.push({ name, peak: result.peak, rms: result.rms, rpm })
    console.log(name, 'peak', result.peak, 'dBFS, rms', result.rms, 'dBFS')
  }
  writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 1))
} finally {
  await browser.close()
}
