import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runAbba, VIEWS } from './scorecard.mjs'

function mockBrowser(script) {
  let pageCount = 0
  return {
    async newPage() {
      const pageIndex = pageCount++
      let url = ''
      let viewIdx = 0
      return {
        on() {},
        async goto(u) {
          url = u
        },
        async waitForFunction() {},
        async evaluate(fn, arg) {
          const src = fn.toString()
          if (src.includes('record(false)')) {
            return script({ pageIndex, url, viewIdx: viewIdx++ })
          }
          if (src.includes('record(true)') || src.includes('waitFrames') || src.includes('launch') || src.includes('stage.lock')) {
            return undefined
          }
          return undefined
        },
        async close() {},
      }
    },
  }
}

const good = (gpuMs, cpuMs = 5, calls = 120) => ({
  gpuMs: [gpuMs, gpuMs, gpuMs],
  cpuMs: [cpuMs, cpuMs, cpuMs],
  calls,
  tris: 50000,
  scale: 0.5,
})
const empty = () => ({ gpuMs: [], cpuMs: [5], calls: 0, tris: 0, scale: 0.5 })

describe('scorecard runAbba retry and failure handling', () => {
  const dirs = []
  afterEach(async () => {
    process.exitCode = undefined
    while (dirs.length) await rm(dirs.pop(), { recursive: true, force: true })
  })

  it('recovers cleanly when the first attempt hits WebGL context loss and retry succeeds', async () => {
    const out = await mkdtemp(join(tmpdir(), 'gg-abba-'))
    dirs.push(out)
    let firstBaseAttempt = true
    const browser = mockBrowser(({ url }) => {
      if (url === 'http://base/' && firstBaseAttempt) {
        firstBaseAttempt = false
        return empty()
      }
      return url === 'http://base/' ? good(4.0, 6.0, 100) : good(4.2, 6.1, 98)
    })

    const report = await runAbba(browser, {
      base: 'http://base/',
      cand: 'http://cand/',
      out,
      views: ['A-cockpit'],
      width: 1920,
      height: 1080,
      scale: 0.5,
      frames: 10,
      warmup: 1,
      rounds: 1,
    })

    expect(report.valid).toBe(true)
    expect(report.failedLegs).toEqual([])
    expect(report.summary['A-cockpit'].deltaGpu50).toBe(0.2)
    expect(report.legs[0].attempts).toHaveLength(2)
    expect(report.legs[0].attempts[0].contextLost).toBe(true)
    expect(report.legs[0].attempts[1].contextLost).toBe(false)
    expect(process.exitCode).toBeUndefined()
  })

  it('invalidates single-view ABBA without reporting a bogus regression when retries are exhausted', async () => {
    const out = await mkdtemp(join(tmpdir(), 'gg-abba-'))
    dirs.push(out)
    let basePages = 0
    const browser = mockBrowser(({ url }) => {
      if (url === 'http://base/') {
        basePages++
        if (basePages <= 2) return empty()
        return good(8.0)
      }
      return good(8.0)
    })

    const report = await runAbba(browser, {
      base: 'http://base/',
      cand: 'http://cand/',
      out,
      views: ['A-cockpit'],
      width: 1920,
      height: 1080,
      scale: 0.5,
      frames: 10,
      warmup: 1,
      rounds: 1,
    })

    expect(report.valid).toBe(false)
    expect(report.failedLegs).toHaveLength(1)
    expect(report.summary['A-cockpit']).toBeNull()
    expect(process.exitCode).toBe(1)
    const disk = JSON.parse(await readFile(join(out, 'abba.json'), 'utf8'))
    expect(disk.valid).toBe(false)
    expect(disk.legs[0].attempts).toHaveLength(2)
  })

  it('handles multi-view retry exhaustion without throwing and writes failed-leg diagnostics', async () => {
    const out = await mkdtemp(join(tmpdir(), 'gg-abba-'))
    dirs.push(out)
    let basePages = 0
    const browser = mockBrowser(({ url }) => {
      if (url === 'http://base/') {
        basePages++
        if (basePages <= 2) return empty()
        return good(5.0)
      }
      return good(5.1)
    })

    const report = await runAbba(browser, {
      base: 'http://base/',
      cand: 'http://cand/',
      out,
      views: ['A-cockpit', 'B-exterior'],
      width: 1920,
      height: 1080,
      scale: 0.5,
      frames: 10,
      warmup: 1,
      rounds: 1,
    })

    expect(report.valid).toBe(false)
    expect(report.failedLegs).toHaveLength(1)
    expect(report.summary['A-cockpit']).toBeNull()
    expect(report.summary['B-exterior']).toBeNull()
    expect(process.exitCode).toBe(1)
    const disk = JSON.parse(await readFile(join(out, 'abba.json'), 'utf8'))
    expect(disk.valid).toBe(false)
    expect(disk.failedLegs[0].completedViews).toEqual(['A-cockpit'])
  })
})

it.each(['copper', 'otter', 'needle'])('holds the %s camera and air mass fixed as the sun rises', key => {
  const dawn = VIEWS[`G-${key}-dawn`], day = VIEWS[`G-${key}-day`]
  expect(dawn.hour).toBeLessThan(day.hour)
  expect(dawn.eye.every(Number.isFinite)).toBe(true)
  expect(dawn.weather.mist).toBeGreaterThan(.1)
  expect({ ...dawn, hour: day.hour }).toEqual(day)
})
