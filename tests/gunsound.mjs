// Render the gun sounds to WAV files for listening: node tests/gunsound.mjs [out dir]
// Mixes the way the game's gun bus does (buffers summed, then the soft clipper).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { firearmSounds, rate, render, softClip, variants } from '../src/audio/firearms.ts'

const out = process.argv[2] ?? '/tmp/gg-gunsound'
mkdirSync(out, { recursive: true })

function mixdown(seconds, events) {
  const l = new Float32Array(Math.round(seconds * rate)),
    r = new Float32Array(l.length)
  for (const [at, name, v = 0, gain = 1] of events) {
    const clip = render(name, v),
      o = Math.round(at * rate),
      step = clip.rate / rate,
      [a, b] = clip.channels
    // Clips at other rates (the tails) are resampled linearly, as a buffer source would.
    for (let i = 0; o + i < l.length; i++) {
      const x = i * step,
        j = Math.floor(x),
        f = x - j
      if (j + 1 >= a.length) break
      l[o + i] += (a[j] * (1 - f) + a[j + 1] * f) * gain
      r[o + i] += (b[j] * (1 - f) + b[j + 1] * f) * gain
    }
  }
  for (let i = 0; i < l.length; i++) (l[i] = softClip(l[i])), (r[i] = softClip(r[i]))
  return [l, r]
}
function wav(file, [l, r]) {
  const n = l.length,
    b = Buffer.alloc(44 + n * 4)
  b.write('RIFF', 0), b.writeUInt32LE(36 + n * 4, 4), b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(2, 22), b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 4, 28), b.writeUInt16LE(4, 32), b.writeUInt16LE(16, 34), b.write('data', 36), b.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l[i])) * 32767), 44 + i * 4)
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r[i])) * 32767), 46 + i * 4)
  }
  writeFileSync(join(out, file), b)
  console.log(join(out, file))
}

for (const gun of ['shotgun', 'revolver'])
  for (let v = 0; v < 3; v++) wav(`${gun}-${v + 1}.wav`, mixdown(3.4, [[0, gun, v % variants(gun)], [0, `${gun}Tail`, v % variants(`${gun}Tail`)]]))
wav('shotgun-sequence.wav', mixdown(6, [
  [0, 'shotgun', 0], [0, 'shotgunTail', 0], [0.16, 'pump', 0],
  [1.1, 'shotgun', 1], [1.1, 'shotgunTail', 1], [1.26, 'pump', 1],
  [2.2, 'shotgun', 2, 0.92], [2.2, 'shotgunTail', 0, 0.9], [2.36, 'pump', 2],
  [3.4, 'dryShotgun', 0], [3.9, 'insert', 0], [4.36, 'insert', 1], [4.82, 'insert', 2], [5.1, 'pump', 0],
]))
wav('revolver-sequence.wav', mixdown(7, [
  ...[0, 0.3, 0.6, 0.9, 1.2, 1.5].flatMap((at, k) => [[at, 'revolver', k % 4, 1 - (k % 2) * 0.08], [at, 'revolverTail', k % 2]]),
  [2.0, 'dryRevolver', 0], [2.4, 'dryRevolver', 1], [3.0, 'open', 0], [3.34, 'eject', 0], [4.44, 'load', 0], [4.74, 'close', 0],
]))
for (const name of firearmSounds) if (!name.startsWith('shotgun') && !name.startsWith('revolver')) wav(`${name}.wav`, mixdown(1, [[0, name, 0]]))
