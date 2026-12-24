// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import {
  Atlas, PageError, Sheet, coarseLevel, decodePage, heightError, metres, pageBorder, pageBytes, pageCells, pageLevels, pageNodes,
  readHead, sheetBytes, sizeOf, stepOf, type PageAddress, type WorldSheet,
} from './format'
import { PageLoader, type PageSource } from './loader'
import { LocalOrigin } from './origin'
import { RollingMaps, type Patch } from './rolling'
import { Sampler } from './sampler'
import { coarseSheet, remotePages, servePages } from './source'
import { PageStore } from './store'

vi.setConfig({ testTimeout: 60000 })

// Written by `python tools/alaska/pages.py synthetic src/pages/fixture`.
const root = 'src/pages/fixture'
const world = JSON.parse(await readFile(`${root}/world.json`, 'utf8')) as WorldSheet
const atlas = new Atlas(world)
const file = async (name: string) => new Uint8Array(await readFile(`${root}/${world.id}/${name}.page`))
const baked: PageAddress[] = []
for (let level = 0; level < pageLevels; level++)
  for (let row = -2; row < 3; row++) for (let col = -3; col < 2; col++) if (atlas.has(level, col, row)) baked.push({ level, col, row })
const pages = await Promise.all(baked.map(async p => ({ ...p, ...await decodePage(await file(`${p.level}/${p.col}_${p.row}`), world.id, p) })))
const { col, row, cols, rows } = world.coarse
const coarse = coarseSheet(world, (await decodePage(await file('coarse'), world.id, { level: coarseLevel, col, row }, cols, rows)).bytes)

// A chance source that gives the same numbers every run.
const dice = (seed: number) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const at = (s: Sheet, i: number, j: number) => s.head[(j - s.top) * s.cols + i - s.left]
const flat = (h: number) => {
  const sheet = new Sheet(new ArrayBuffer(sheetBytes(3, 3)), 0, 3, 3, stepOf(coarseLevel))
  sheet.head.fill(Math.round((h + 1000) * 10))
  return sheet
}

describe('page files', () => {
  it('agree node for node wherever they overlap, on every level and on the whole map', () => {
    let shared = 0
    for (const p of pages) {
      p.sheet.left = p.col * pageCells - pageBorder
      p.sheet.top = p.row * pageCells - pageBorder
    }
    const sheets = [...pages.map(p => p.sheet), coarse]
    for (const a of sheets) for (const b of sheets) {
      if (a === b || a.step > b.step) continue
      const k = b.step / a.step
      for (let j = b.top; j < b.top + b.rows; j++) for (let i = b.left; i < b.left + b.cols; i++) {
        const u = i * k - a.left, v = j * k - a.top
        if (u < 0 || v < 0 || u >= a.cols || v >= a.rows) continue
        shared++
        if (at(a, i * k, j * k) !== at(b, i, j)) throw Error(`Seam at ${i * b.step}, ${j * b.step}`)
      }
    }
    expect(shared).toBeGreaterThan(20000)
  })
  it('keeps every height within half a decimetre of the bake', () => {
    for (const { head } of pages) {
      expect(head.rounding).toBeGreaterThan(0)
      expect(head.rounding).toBeLessThanOrEqual(heightError + 1e-6)
    }
    // Between shared nodes a coarse page strays no further than it says.
    const fine = pages.find(p => p.level === 0 && p.col === -1 && p.row === 0)!, broad = pages.find(p => p.level === 1)!
    const store = new PageStore(6, false)
    store.put(1, broad.col, broad.row, broad.bytes)
    const sampler = new Sampler(store, coarse)
    let worst = 0
    for (let j = 0; j <= 200; j++) for (let i = 0; i <= 200; i++) {
      const x = (fine.sheet.left + 20 + i) * 16, z = (fine.sheet.top + 20 + j) * 16
      const sheet = sampler.sheet(x, z)
      const u = x / 32 - sheet.left, v = z / 32 - sheet.top, a = Math.floor(u), b = Math.floor(v), k = b * sheet.cols + a, h = sheet.head
      const y = (1 - v + b) * ((1 - u + a) * h[k] + (u - a) * h[k + 1]) + (v - b) * ((1 - u + a) * h[k + sheet.cols] + (u - a) * h[k + sheet.cols + 1])
      worst = Math.max(worst, Math.abs(metres(y) - metres(at(fine.sheet, x / 16, z / 16))))
    }
    expect(worst).toBeGreaterThan(1)
    expect(worst).toBeLessThanOrEqual(broad.head.error + 0.01)
  })
  it('carries water, plants, ice and surface as well as height', () => {
    const { sheet } = pages.find(p => p.level === 2)!
    expect(new Set(sheet.water)).toContain(255)
    expect(sheet.water.some(w => w > 0 && w <= 220)).toBe(true)
    expect(Math.min(...sheet.shore)).toBe(-3000)
    expect(Math.max(...sheet.shore)).toBe(3000)
    for (const plane of [sheet.glacier, sheet.gravel, sheet.snow, sheet.habitat, sheet.flow]) expect(plane.some(v => v > 0)).toBe(true)
  })
  it('refuses damage, a cut, another world and another page', async () => {
    const p = baked[0], good = await file(`${p.level}/${p.col}_${p.row}`)
    expect(readHead(good, world.id, p).high).toBeGreaterThan(100)
    for (let k = 0; k < 64; k++) {
      const bad = good.slice()
      bad[Math.floor(k / 63 * (bad.length - 1))] ^= 1
      await expect(decodePage(bad, world.id, p)).rejects.toThrow(PageError)
    }
    for (const n of [0, 63, 64, good.length - 1]) await expect(decodePage(good.subarray(0, n), world.id, p)).rejects.toThrow(PageError)
    await expect(decodePage(good, '0'.repeat(16), p)).rejects.toThrow('another world')
    await expect(decodePage(good, world.id, { ...p, col: p.col + 1 })).rejects.toThrow('Another page')
    await expect(decodePage(new TextEncoder().encode('<!doctype html>'.repeat(9)), world.id, p)).rejects.toThrow('Not a page')
  })
})

describe('store', () => {
  const blank = (code: number) => {
    const bytes = new ArrayBuffer(pageBytes)
    new Sheet(bytes, 0, pageNodes, pageNodes, 16).head.fill(code)
    return bytes
  }
  it('never reads a reused slot as the page it held before', () => {
    const store = new PageStore(6, false)
    const old = store.put(0, 1, 1, blank(1))
    expect(store.sheet(old)!.head[0]).toBe(1)
    const next = store.put(0, 7, 1, blank(2)) // the same slot
    expect(next % store.slots).toBe(old % store.slots)
    expect(store.alive(old)).toBe(false)
    expect(store.sheet(old)).toBeUndefined()
    expect(store.copy(old)).toBeUndefined()
    expect(store.find(0, 1, 1)).toBe(0)
    expect(store.sheet(next)!.head[0]).toBe(2)
    // The first page coming back is a new page, not the old handle.
    expect(store.put(0, 1, 1, blank(1))).not.toBe(old)
    expect(store.alive(old)).toBe(false)
  })
  it('will not give away the page underfoot, even to a caller that asks', () => {
    const store = new PageStore(6, false)
    store.hold(5000, -5000)
    const handle = store.put(0, 1, -2, blank(3))
    expect(store.put(0, 7, -2, blank(4))).toBe(0)
    expect(store.alive(handle)).toBe(true)
    store.hold(5000 + 6 * 4096, -5000)
    expect(store.put(0, 7, -2, blank(4))).toBeGreaterThan(0)
  })
  it('shows a worker the same pages when shared, and sends copies when not', () => {
    const store = new PageStore(5, true), other = PageStore.attach(store.shared!)
    const handle = store.put(2, -3, 4, blank(9))
    expect(other.find(2, -3, 4)).toBe(handle)
    expect(other.sheet(handle)!.head[7]).toBe(9)
    // A page half written is not a page.
    const state = new Int32Array(store.shared!.state)
    state[(handle % store.slots) * 3]++
    expect(other.find(2, -3, 4)).toBe(0)
    expect(other.alive(handle)).toBe(false)

    const alone = new PageStore(5, false), mirror = new PageStore(5, false)
    expect(alone.shared).toBeUndefined()
    const mine = alone.put(0, 0, 0, blank(6))
    mirror.put(0, 0, 0, alone.copy(mine)!)
    alone.put(0, 5, 0, blank(7))
    expect(mirror.sheet(mirror.find(0, 0, 0))!.head[0]).toBe(6)
  })
  it('changes its stamp when a page the sampler could read there changes', () => {
    const store = new PageStore(6, false)
    const before = store.stamp(100, 100, 900, 900)
    store.put(0, 1, 0, blank(1)) // a neighbour changes how the edge eases
    const after = store.stamp(100, 100, 900, 900)
    expect(after).not.toBe(before)
    store.put(0, 3, 3, blank(1))
    expect(store.stamp(100, 100, 900, 900)).toBe(after)
  })
})

describe('sampler', () => {
  const load = (some = pages) => {
    const store = new PageStore(6, false)
    for (const p of some) store.put(p.level, p.col, p.row, p.bytes)
    return new Sampler(store, coarse)
  }
  it('matches one large array at random points, whatever order the pages came in', () => {
    // Every fine node laid out in one array, as the reference.
    const n = 512, big = new Float64Array((n + 1) ** 2).fill(NaN)
    for (const p of pages) if (!p.level)
      for (let j = 0; j <= pageCells; j++) for (let i = 0; i <= pageCells; i++)
        big[(p.row * pageCells + j) * (n + 1) + p.col * pageCells + n + i] = metres(at(p.sheet, p.col * pageCells + i, p.row * pageCells + j))
    const roll = dice(4), orders = [load(), load(pages.slice().reverse())]
    let near = 0, count = 0
    for (let k = 0; k < 200000; k++) {
      // Half of them within a cell of the seams.
      const x = k & 1 ? -4096 + (roll() - 0.5) * 32 : -8192 + 8192 * roll(), z = k & 2 ? 4096 + (roll() - 0.5) * 32 : 8192 * roll()
      const u = x / 16 + n, v = z / 16, a = Math.min(n - 1, Math.floor(u)), b = Math.min(n - 1, Math.floor(v)), i = b * (n + 1) + a, tx = u - a, tz = v - b
      const y = (1 - tz) * ((1 - tx) * big[i] + tx * big[i + 1]) + tz * ((1 - tx) * big[i + n + 1] + tx * big[i + n + 2])
      if (Number.isNaN(y)) continue // the page of open sea that is left out
      count++
      if (Math.abs(x + 4096) < 16) near++
      const ground = orders[0].ground(x, z)
      if (Math.abs(ground - y) > 1e-9) throw Error(`${ground} is not ${y} at ${x}, ${z}`)
      if (orders[1].ground(x, z) !== ground) throw Error(`Load order matters at ${x}, ${z}`)
    }
    expect(count).toBeGreaterThan(100000)
    expect(near).toBeGreaterThan(20000)
  })
  it('gives one answer from pages and from the coarse map at the nodes they share', () => {
    const all = load(), none = load([])
    for (let z = 512; z <= 7680; z += 256) for (let x = -7680; x <= -512; x += 256)
      expect(all.height(x, z)).toBeCloseTo(none.height(x, z), 9)
  })
  it('has no step anywhere, whichever pages are here', () => {
    const roll = dice(9)
    for (let round = 0; round < 12; round++) {
      const some = load(pages.filter(() => roll() < 0.6))
      let step = 0, stride = 0
      // Cross every border at many places, a millimetre at a time.
      for (const edge of [-8192, -4096, 0, 4096, 8192])
        for (let k = 0; k < 400; k++) {
          const along = roll() * 8192, e = 0.001
          for (const [x, z, u, v] of [[edge - e, along, edge + e, along], [-along, edge - e, -along, edge + e]])
            step = Math.max(step, Math.abs(some.height(x, z) - some.height(u, v)))
        }
      // And walk through the band where one level turns into the next.
      let last = some.height(-6000, 10)
      for (let z = 10.25; z < 8182; z += 0.25) {
        const y = some.height(-6000, z)
        stride = Math.max(stride, Math.abs(y - last))
        last = y
      }
      expect(step).toBeLessThan(0.08)
      expect(stride).toBeLessThan(3)
    }
  })
  it('never moves the ground of physics when a neighbour arrives', () => {
    const store = new PageStore(6, false), sampler = new Sampler(store, coarse)
    expect(sampler.ground(-4100, 100)).toBeNaN()
    const mine = pages.find(p => p.level === 0 && p.col === -2 && p.row === 0)!
    store.put(0, -2, 0, mine.bytes)
    const y = sampler.ground(-4100, 100)
    for (const p of pages) if (p !== mine) store.put(p.level, p.col, p.row, p.bytes)
    expect(sampler.ground(-4100, 100)).toBe(y)
  })
  it('eases cover like height', () => {
    const some = load()
    expect(some.cover('shore', -100, 100)).toBe(3000)
    expect(some.cover('shore', -8000, 8000)).toBe(-3000)
    for (let k = 0; k < 100; k++) expect(some.cover('snow', -4096.001, k * 80)).toBeCloseTo(some.cover('snow', -4095.999, k * 80), 1)
  })
})

/** A network with its own clock. `delay` gives seconds, or Infinity for an answer that never comes. */
class SlowSource implements PageSource {
  now = 0
  peak = 0
  asked: (PageAddress & { again: boolean })[] = []
  aborted = 0
  private flying: { due: number; go(): void }[] = []
  constructor(private delay: (page: PageAddress) => number, private broken: (page: PageAddress, nth: number) => boolean = () => false) {}
  private bytes = new ArrayBuffer(pageBytes)
  load(page: PageAddress, signal: AbortSignal, again: boolean) {
    this.asked.push({ ...page, again })
    const nth = this.asked.filter(a => a.level === page.level && a.col === page.col && a.row === page.row).length
    return new Promise<ArrayBufferLike>((resolve, reject) => {
      const job = { due: this.now + this.delay(page), go: () => (this.broken(page, nth) ? reject(new PageError('Damaged page')) : resolve(this.bytes)) }
      this.flying.push(job)
      this.peak = Math.max(this.peak, this.flying.length)
      signal.addEventListener('abort', () => {
        this.aborted++
        this.flying = this.flying.filter(j => j !== job)
        reject(new PageError('Cancelled'))
      })
    })
  }
  async step(now: number) {
    this.now = now
    const due = this.flying.filter(j => j.due <= now)
    if (!due.length) return
    this.flying = this.flying.filter(j => j.due > now)
    for (const j of due) j.go()
    for (let k = 0; k < 6; k++) await Promise.resolve()
  }
}
const everywhere = () => true

describe('loader', () => {
  const fly = async (source: SlowSource, loader: PageLoader, from: number, seconds: number, path: (t: number) => number[], each?: (t: number, x: number, z: number) => void) => {
    for (let t = from; t < from + seconds; t += 0.25) {
      const [x, z] = path(t), [u, v] = path(t + 0.01)
      loader.update(t, x, z, (u - x) * 100, (v - z) * 100)
      each?.(t, x, z)
      await source.step(t)
    }
    return from + seconds
  }
  const still = (x: number, z: number) => () => [x, z]

  it('keeps ahead of a fast flight from corner to corner on a slow network, in fixed memory', async () => {
    const roll = dice(2), source = new SlowSource(() => 2.5 + 3 * roll())
    const store = new PageStore(6, false), loader = new PageLoader(store, source, everywhere), size = store.bytes
    const start = [-139000, -224000], end = [66000, 77000]
    const now = await fly(source, loader, 0, 90, still(start[0], start[1]))
    expect(loader.settled(start[0], start[1])).toBe(true)
    const long = Math.hypot(end[0] - start[0], end[1] - start[1]), speed = 100
    const path = (t: number) => [0, 1].map(k => start[k] + (end[k] - start[k]) * (t - now) * speed / long)
    let least = Infinity
    await fly(source, loader, now, long / speed, path, (_, x, z) => {
      const here = [0, 1, 2].every(level => store.find(level, Math.floor(x / sizeOf(level)), Math.floor(z / sizeOf(level))))
      if (!here) throw Error(`Outran the ground at ${x}, ${z}`)
      // How far the fine ground reaches ahead.
      let reach = 0
      const dx = (end[0] - start[0]) / long, dz = (end[1] - start[1]) / long
      while (reach < 8000 && store.find(0, Math.floor((x + reach * dx) / 4096), Math.floor((z + reach * dz) / 4096))) reach += 100
      least = Math.min(least, reach)
    })
    expect(least).toBeGreaterThan(3000)
    expect(store.bytes).toBe(size)
    expect(store.bytes).toBe(108 * pageBytes)
    expect(source.peak).toBeLessThanOrEqual(3)
    expect(loader.stats.peakWaiting).toBeLessThanOrEqual(75)
  })

  it('drops requests that a turn has made useless, and fetches the ground underfoot first', async () => {
    const source = new SlowSource(() => 5), store = new PageStore(6, false), loader = new PageLoader(store, source, everywhere)
    await fly(source, loader, 0, 2, still(100, 100))
    expect(source.asked[0]).toMatchObject({ level: 0, col: 0, row: 0 })
    expect(loader.flying).toBe(3)
    loader.update(2, 90000, 90000, 0, 0)
    expect(source.aborted).toBe(3)
    expect(loader.stats.cancelled).toBe(3)
    expect(source.asked[3]).toMatchObject({ level: 0, col: 21, row: 21 })
    await fly(source, loader, 2, 240, still(90000, 90000))
    expect(loader.settled(90000, 90000)).toBe(true)
    expect(store.find(0, 0, 0)).toBe(0)
    expect(loader.flying).toBe(0)
  })

  it('keeps one lane free for the nearest ground while far pages are slow', async () => {
    // Every coarse page takes ages. The fine ones must not queue behind them.
    const source = new SlowSource(p => (p.level ? 15 : 1)), store = new PageStore(6, false), loader = new PageLoader(store, source, everywhere)
    let now = await fly(source, loader, 0, 20, still(2000, 2000))
    for (let step = 1; step < 8; step++) {
      const x = 2000 + 4096 * step
      now = await fly(source, loader, now, 7, still(x, 2000))
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) expect(store.find(0, step + i, j)).toBeGreaterThan(0)
    }
  })

  it('tries a damaged page again past the cache, then leaves the coarser ground in its place', async () => {
    const once = new SlowSource(() => 0.2, (p, nth) => p.level === 0 && p.col === 0 && nth === 1)
    const first = new PageLoader(new PageStore(6, false), once, everywhere)
    await fly(once, first, 0, 30, still(100, 100))
    expect(first.store.find(0, 0, 0)).toBeGreaterThan(0)
    expect(once.asked.filter(p => p.level === 0 && p.col === 0 && p.row === 0).map(p => p.again)).toEqual([false, true])

    const always = new SlowSource(() => 0.2, p => p.level === 0 && p.col === 0 && p.row === 0)
    const store = new PageStore(6, false), loader = new PageLoader(store, always, everywhere)
    const now = await fly(always, loader, 0, 30, still(100, 100))
    expect(store.find(0, 0, 0)).toBe(0)
    expect(loader.settled(100, 100)).toBe(true)
    expect(new Sampler(store, flat(250)).ground(100, 100)).toBeNaN()
    expect(new Sampler(store, flat(250)).sheet(100, 100).step).toBe(32)
    const count = () => always.asked.filter(p => p.level === 0 && p.col === 0 && p.row === 0).length
    expect(count()).toBe(3)
    await fly(always, loader, now, 60, still(100, 100))
    expect(count()).toBe(5)
  })

  it('never hangs on answers that never come', async () => {
    const source = new SlowSource(p => (p.row === 0 ? Infinity : 0.5)), loader = new PageLoader(new PageStore(6, false), source, everywhere)
    // Nine pages that never answer, three tries of twenty seconds each.
    await fly(source, loader, 0, 900, still(100, 100))
    expect(loader.settled(100, 100)).toBe(true)
    for (const level of [0, 1, 2]) expect(loader.store.find(level, 1, 1)).toBeGreaterThan(0)
    expect(source.peak).toBeLessThanOrEqual(3)
  })

  it('does not ask for open sea the world leaves out, and lives through a source that throws', async () => {
    const source = new SlowSource(() => 0.2), loader = new PageLoader(new PageStore(6, false), source, (_l, c) => c < 0)
    await fly(source, loader, 0, 40, still(100, 100))
    expect(loader.settled(100, 100)).toBe(true)
    expect(source.asked.every(p => p.col < 0)).toBe(true)

    const rude = new PageLoader(new PageStore(6, false), { load() { throw Error('no') } }, everywhere)
    for (let t = 0; t < 400; t++) {
      rude.update(t, 0, 0, 0, 0)
      await new Promise<void>(r => queueMicrotask(r))
    }
    expect(rude.settled(0, 0)).toBe(true)
  })

  it('answers every job sent to a worker, and passes cancellation on', async () => {
    const { port1, port2 } = new MessageChannel()
    let stopped = 0
    servePages(port2, {
      async load(page, signal) {
        if (page.col === 1) throw Error('no')
        if (page.col === 2) return new Promise((_, no) => signal.addEventListener('abort', () => { stopped++; no(Error('stop')) }))
        return new Uint8Array([page.row]).buffer
      },
    })
    port1.start()
    port2.start()
    const source = remotePages(port1), never = new AbortController().signal
    expect(new Uint8Array(await source.load({ level: 0, col: 0, row: 7 }, never, false))).toEqual(new Uint8Array([7]))
    await expect(source.load({ level: 0, col: 1, row: 0 }, never, false)).rejects.toThrow(PageError)
    const stop = new AbortController(), job = source.load({ level: 0, col: 2, row: 0 }, stop.signal, false)
    stop.abort()
    await expect(job).rejects.toThrow(PageError)
    await expect.poll(() => stopped).toBe(1)
    port1.close()
  })
})

describe('rolling ground maps', () => {
  const total = (maps: RollingMaps) => {
    let texels = 0
    maps.take(Infinity, p => (texels += (p.x1 - p.x0) * (p.z1 - p.z0)))
    return texels
  }
  it('asks only for the strips a step brings into view', () => {
    const maps = new RollingMaps(1024, [20])
    maps.move(0, 0)
    expect(total(maps)).toBe(1024 ** 2)
    maps.move(5, 5)
    expect(maps.waiting).toBe(0)
    maps.move(320, 320)
    expect(maps.waiting).toBe(32512)
    expect(total(maps)).toBe(32512)
    maps.move(90000, 0)
    expect(maps.waiting).toBe(1024 ** 2)
  })
  it('always holds the right ground inside its valid box, across zero, turns, stalls and jumps', () => {
    const side = 64, cells = [20, 40], maps = new RollingMaps(side, cells)
    const store = cells.map(() => new Array<string>(side * side))
    const roll = dice(7), key = (i: number, j: number) => `${i},${j}`
    let biggest = 0, seen = 0
    const fill = (p: Patch) => {
      biggest = Math.max(biggest, (p.x1 - p.x0) * (p.z1 - p.z0))
      expect(p.u + p.x1 - p.x0).toBeLessThanOrEqual(side)
      expect(p.v + p.z1 - p.z0).toBeLessThanOrEqual(side)
      for (let j = p.z0; j < p.z1; j++) for (let i = p.x0; i < p.x1; i++) store[p.level][(p.v + j - p.z0) * side + p.u + i - p.x0] = key(i, j)
    }
    let x = -3000, z = 2000
    for (let k = 0; k < 300; k++) {
      x += (roll() - 0.45) * 700
      z += (roll() - 0.55) * 700
      if (k % 90 === 89) x -= 50000
      maps.move(x, z)
      if (k % 50 > 10) maps.take(2500, fill)
      if (k % 40 === 0) maps.refresh(x - 200, z - 200, x + 200, z + 200)
      cells.forEach((cell, level) => {
        const box = maps.valid(level)
        if (!box) return
        seen++
        for (let j = box.minZ / cell; j <= box.maxZ / cell; j++) for (let i = box.minX / cell; i <= box.maxX / cell; i++)
          if (store[level][(((j % side) + side) % side) * side + ((i % side) + side) % side] !== key(i, j)) throw Error(`Stale texel ${key(i, j)} at step ${k}`)
      })
    }
    expect(biggest).toBeLessThanOrEqual(2500)
    expect(seen).toBeGreaterThan(200)
    maps.take(Infinity, fill)
    expect(maps.valid(0)!.maxX - maps.valid(0)!.minX).toBe(63 * 20)
  })
})

describe('local origin', () => {
  // The four corners of the map, and well past them.
  const corners = [[-140480, -225770], [67520, -225770], [-140480, 78230], [67520, 78230], [300000, -300000]]
  it('keeps a quarter of a millimetre at the far corners, where world floats lose eight', () => {
    const origin = new LocalOrigin(), roll = dice(3)
    let raw = 0, local = 0
    for (const [cx, cz] of corners) {
      origin.follow(cx, cz)
      for (let k = 0; k < 2000; k++) {
        const x = cx + (roll() - 0.5) * 2000, z = cz + (roll() - 0.5) * 2000
        raw = Math.max(raw, Math.abs(Math.fround(z) - z))
        local = Math.max(local, Math.abs(Math.fround(x - origin.x) + origin.x - x), Math.abs(Math.fround(z - origin.z) + origin.z - z))
      }
    }
    expect(raw).toBeGreaterThan(0.007)
    expect(local).toBeLessThan(0.00025)
  })
  it('moves in whole steps, says how far, and does not flicker on a line', () => {
    const origin = new LocalOrigin()
    let moves = 0, x = 0, local = 0
    for (let k = 0; k < 400; k++) {
      x = 2048 + 900 * Math.sin(k)
      if (origin.follow(x, 0)) moves++
    }
    expect(moves).toBe(0)
    for (; x < 60000; x += 37) {
      local = x - origin.x
      if (origin.follow(x, -x)) {
        expect(origin.dx).toBe(4096)
        expect(origin.dz).toBe(-4096)
        expect(origin.x % 4096).toBe(0)
        expect(x - origin.x).toBe(local - origin.dx)
      }
      expect(Math.abs(x - origin.x)).toBeLessThanOrEqual(3072)
    }
  })
  it('keeps patterns and ground maps in place when it moves', () => {
    const origin = new LocalOrigin(), maps = new RollingMaps(1024, [20, 40])
    const x = -140003.5, phase = (n: number) => ((n % 1) + 1) % 1
    const pattern = () => phase((x - origin.x + origin.offset('x', 37)) / 37)
    const uv = () => phase((x - origin.x) / (20 * 1024) + maps.offset(0, origin.x, origin.z).u)
    const before = [pattern(), uv()]
    origin.follow(x, 0)
    expect(pattern()).toBeCloseTo(before[0], 9)
    expect(uv()).toBeCloseTo(before[1], 9)
    expect(uv() * 1024).toBeCloseTo(phase((x / 20 + 0.5) / 1024) * 1024, 6)
  })
})
