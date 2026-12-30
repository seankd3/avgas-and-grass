// Render the cassettes to WAV files for listening: node tests/tapes.mjs [out dir] [seconds] [tape]
// Each is the start of a side as the cockpit's machine plays it: the motor starting, its wow and
// flutter, and the small speaker. The headset, the cabin and the engine are the game's mixer.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clack, record, tapeRate as rate, tapes } from '../src/audio/tape.ts'
import { motor, wobble } from '../src/cockpit/deck.ts'

const out = process.argv[2] ?? 'artifacts/tapes',
  seconds = Number(process.argv[3] ?? 45)
mkdirSync(out, { recursive: true })
const only = process.argv[4] // one tape, so they can be made side by side
for (const { id } of tapes) {
  if (only && id !== only) continue
  const began = process.cpuUsage()
  const side = record(id)
  const took = process.cpuUsage(began).user / 1000
  const wav = new Float32Array(Math.min(seconds * rate, side.length))
  const click = clack('down', rate)
  for (let i = 0; i < click.length; i++) wav[i] += click[i] * 0.3
  let at = 0, speed = 0, low = 0, high = 0
  for (let i = Math.floor(0.1 * rate); i < wav.length; i++) {
    speed = motor(speed, 1, 1 / rate)
    at += speed * (1 + wobble(i / rate))
    const j = Math.floor(at), v = (side[j] ?? 0) * (1 - (at - j)) + (side[j + 1] ?? 0) * (at - j)
    low += (v - low) * 0.055 // a 6 cm speaker: little below 200 Hz
    high += (v - low - high) * 0.75
    wav[i] += high * Math.min(1, (wav.length - i) / rate)
  }
  const b = Buffer.alloc(44 + wav.length * 2)
  b.write('RIFF', 0), b.writeUInt32LE(36 + wav.length * 2, 4), b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(1, 22), b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28), b.writeUInt16LE(2, 32), b.writeUInt16LE(16, 34), b.write('data', 36), b.writeUInt32LE(wav.length * 2, 40)
  let peak = 0, sum = 0
  for (const [i, v] of wav.entries()) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2)
    peak = Math.max(peak, Math.abs(v)), (sum += v * v)
  }
  writeFileSync(join(out, id + '.wav'), b)
  console.log(id, 'side', (side.length / rate).toFixed(0) + ' s', 'made in', took.toFixed(0) + ' ms of work', 'peak', peak.toFixed(2), 'rms', Math.sqrt(sum / wav.length).toFixed(3))
}
