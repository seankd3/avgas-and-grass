import { describe, expect, it } from 'vitest'
import { Gate, wav } from '../src/live'

describe('crew radio audio', () => {
  it('encodes 16 kHz mono 16-bit WAV from 48 kHz blocks', async () => {
    const block = new Float32Array(4800).fill(0.5)
    const blob = wav([block, block], 48000)
    const view = new DataView(await blob.arrayBuffer())
    const tag = (at: number) => String.fromCharCode(...new Uint8Array(view.buffer, at, 4))
    expect([tag(0), tag(8), tag(36)]).toEqual(['RIFF', 'WAVE', 'data'])
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(40, true)).toBe(3200 * 2) // 0.2 s of samples
    expect(view.getInt16(44 + 1000 * 2, true)).toBe(Math.round(0.5 * 0x7fff - 0.5))
  })

  it('opens on speech over steady engine noise and not on the noise itself', () => {
    const gate = new Gate()
    for (let i = 0; i < 300; i++) gate.voiced(0.03) // engine drone starts; the floor adapts in ~3 s
    let opened = false
    for (let i = 0; i < 500; i++) opened ||= gate.voiced(0.03).start
    expect(opened).toBe(false)
    const speech = [0.2, 0.25, 0.22].map((rms) => gate.voiced(rms))
    expect(speech.at(-1)!.start).toBe(true)
  })

  it('needs three loud blocks in a row, so a click does not open it', () => {
    const gate = new Gate()
    for (let i = 0; i < 50; i++) gate.voiced(0.002)
    expect([0.3, 0.002, 0.3, 0.002].some((rms) => gate.voiced(rms).start)).toBe(false)
  })
})
