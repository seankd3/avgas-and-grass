import { describe, expect, it, vi } from 'vitest'
import { Gate, wav } from '../src/live'
import * as T from 'three'
import { CrewRadio, Inbox } from '../src/radio'
import { message, scroll } from '../src/radio/display'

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

describe('physical crew radio', () => {
  it('wraps words, advances to the last row and repeats long questions', () => {
    const q = message('REPLY BY VOICE', 'Check the 1234567890123456 on the right side?')
    expect(q.rows).toEqual(['CHECK THE', '1234567890123', '456 ON THE', 'RIGHT SIDE?'])
    expect(scroll(q, 1)).toBe(0)
    expect(scroll(q, q.duration - 0.1)).toBe(1)
    expect(scroll(q, q.duration)).toBe(0)
  })

  it('keeps a delayed read-out visible through speech and lets the pilot recall it', () => {
    const radio = new Inbox()
    const line = radio.receive(message('UPDATE LANDED', 'Light fixed'))
    radio.tick(0)
    radio.tick(8)
    expect(radio.raised).toBe(false)
    radio.speaking(line)
    radio.tick(8)
    expect(radio.raised).toBe(true)
    radio.speaking()
    radio.tick(0.1)
    expect(radio.raised).toBe(false)
    radio.toggle()
    expect(radio.raised).toBe(true)
    expect(radio.line).toBe(line)
    radio.toggle()
    expect(radio.raised).toBe(false)
  })

  it('prioritizes a blinking question and retires stale work while queued', () => {
    const radio = new Inbox()
    radio.working('Old')
    radio.ask('How does the grip feel?')
    const light = radio.brightness
    radio.tick(0.8)
    expect(radio.brightness).toBeLessThan(light)
    expect(radio.alert).toBe(true)
    radio.working('New')
    expect(radio.line.title).toBe('REPLY BY VOICE')
    radio.ask('')
    radio.tick(0.1)
    expect(radio.line.rows).toEqual(['NEW'])
    radio.working('')
    expect(radio.raised).toBe(false)
    expect(radio.alert).toBe(false)
  })

  it('lights only one reading cycle while held, speaking or awaiting an answer', () => {
    const radio = new Inbox()
    radio.toggle()
    radio.tick(0)
    expect(radio.brightness).toBe(0)
    const line = radio.receive(message('UPDATE LANDED', 'Light fixed'))
    radio.speaking(line)
    expect(radio.brightness).toBeGreaterThan(0)
    radio.tick(5)
    expect(radio.brightness).toBe(0)
    expect(radio.line).toBe(line)
    radio.speaking()
    radio.ask('Can you still read the entire last line of this question?')
    const question = radio.line
    radio.tick(question.duration - 0.2)
    expect(radio.row).toBe(question.rows.length - 3)
    expect(radio.brightness).toBeGreaterThan(0)
    radio.tick(0.3)
    expect(radio.brightness).toBe(0)
    expect(radio.line).toBe(question)
    expect(radio.raised).toBe(true)
    radio.ask('Another question?')
    expect(radio.brightness).toBeGreaterThan(0)
  })

  it('queues with full hands, reuses two draws across rigs and disposes only its own resources', () => {
    const ctx = {
      createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, fillText() {},
    }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
    try {
      const finishes = { glove: new T.MeshStandardMaterial(), env: new T.Texture() }
      const pilot = { viewRig: new T.Group(), handsFree: false, finishes }
      const plane = new T.Group()
      const radio = new CrewRadio(finishes)
      const line = radio.receive(message('UPDATE LANDED', 'First'))
      radio.frame(10, true, false, pilot, plane)
      radio.speaking(line)
      radio.speaking()
      radio.working('Second')
      expect(pilot.viewRig.children).toHaveLength(0)
      pilot.handsFree = true
      radio.frame(0.5, true, false, pilot, plane)
      expect(radio.line).toBe(line)
      const root = pilot.viewRig.children[0]
      expect(root.children).toHaveLength(2)
      const [body, lcd] = root.children as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]
      expect(lcd.material).toBeInstanceOf(T.MeshStandardMaterial)
      expect(lcd.material.fog && lcd.material.toneMapped && lcd.receiveShadow).toBe(true)
      expect(body.material.fog).toBe(true)
      const held = body.geometry.drawRange.count
      radio.ask('Read me?')
      radio.frame(0.1, true, false, pilot, plane)
      const version = lcd.material.map!.version
      radio.led = 0xff0000
      radio.frame(0.7, true, false, pilot, plane)
      expect(lcd.material.map!.version).toBe(version)
      radio.detach()
      pilot.viewRig = new T.Group()
      radio.frame(0.1, true, false, pilot, plane)
      expect(pilot.viewRig.children).toEqual([root])
      radio.frame(0.1, false, true, pilot, plane)
      expect(pilot.viewRig.children).toHaveLength(0)
      expect(plane.children).toEqual([root])
      expect(body.geometry.drawRange.count).toBeLessThan(held)
      expect(lcd.material.emissiveIntensity).toBeGreaterThan(0)
      radio.frame(5, false, true, pilot, plane)
      expect(lcd.material.emissiveIntensity).toBe(0)
      expect(lcd.material.map!.version).toBe(version)
      const release = vi.fn(), shared = vi.fn()
      for (const asset of [body.geometry, body.material, lcd.geometry, lcd.material, lcd.material.map!])
        asset.addEventListener('dispose', release)
      finishes.glove.addEventListener('dispose', shared)
      finishes.env.addEventListener('dispose', shared)
      radio.dispose()
      expect(plane.children).toHaveLength(0)
      expect(release).toHaveBeenCalledTimes(5)
      expect(shared).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
