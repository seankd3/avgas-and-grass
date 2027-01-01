import { expect, it, vi } from 'vitest'

type Sent = { id: number; kind: string; i: number; j: number; layer: number }
const sent: Sent[] = []
let page: { onmessage?: (e: { data: object }) => void; onerror?: () => void }
vi.stubGlobal('Worker', class {
  onmessage?: (e: { data: object }) => void
  onerror?: () => void
  constructor() { page = this }
  postMessage(m: Sent) { if (m.id) sent.push(m) }
  terminate() {}
})
const { nursery } = await import('./nursery')
const { landPlots } = await import('./plots')

it('asks once more for a plot the worker failed at, and then stops waiting for it', () => {
  const beds = nursery<{ n: number }>('grass', () => ({ n: 1 }), () => ({ n: 0 }), { pitch: () => 10, reach: () => 30, lost() {} })
  const plot = beds.lay(0, 0, 0)
  beds.send({ x: 5, z: 5 })
  expect(sent).toHaveLength(1)
  page.onmessage!({ data: { id: sent[0].id, failed: true } })
  expect(sent).toHaveLength(2)
  expect(beds.busy).toBe(true)
  page.onmessage!({ data: { id: sent[1].id, failed: true } })
  expect(sent).toHaveLength(2)
  expect(beds.busy).toBe(false)
  const other = beds.lay(1, 0, 0)
  beds.send({ x: 5, z: 5 })
  page.onmessage!({ data: { id: sent[2].id, failed: true } })
  page.onmessage!({ data: { id: sent[3].id, n: 6 } })
  expect([plot.n, other.n, beds.busy]).toEqual([0, 6, false])
  beds.close()
  sent.length = 0
})

it('asks for the nearest plots first, and again for one that was left behind before it was laid out', () => {
  let lost = 0
  const beds = nursery<{ n: number }>('grass', i => ({ n: 100 + i }), () => ({ n: 0 }), { pitch: () => 10, reach: () => 30, lost: () => { lost++ } })
  const plots = landPlots(10, 3, (i, j) => beds.lay(i, j, 0), Infinity, beds.stale)
  const seen = () => {
    const all = new Map<string, number>()
    plots(0, 0, ({ n }, i, j) => all.set(i + ' ' + j, n))
    return all
  }
  expect([...seen().values()].every(n => n === 0)).toBe(true)
  beds.send({ x: 5, z: 5 })
  expect(sent).toHaveLength(12)
  expect(sent.slice(0, 9).every(({ i, j }) => Math.max(Math.abs(i), Math.abs(j)) <= 1)).toBe(true)
  expect([sent[0].i, sent[0].j]).toEqual([0, 0])
  page.onmessage!({ data: { id: sent[0].id, n: 7 } })
  expect(seen().get('0 0')).toBe(7)
  expect(beds.fresh.has(0)).toBe(true)
  expect(beds.busy).toBe(true)

  // Off and back again before the worker got round to the rest.
  beds.send({ x: 5000, z: 5 })
  for (const { id } of sent.slice(1, 12)) page.onmessage!({ data: { id, n: 8 } })
  expect(sent).toHaveLength(12)
  expect(beds.busy).toBe(false)
  seen()
  // One word from the page, and the worker goes on until all is done.
  beds.send({ x: 5, z: 5 })
  for (let k = 12; k < sent.length; k++) page.onmessage!({ data: { id: sent[k].id, n: 9 } })
  expect([...seen().values()].every(n => n > 0)).toBe(true)
  expect(sent.length).toBe(49)

  // Without its worker the page does the work itself.
  page.onerror!()
  expect(lost).toBe(1)
  expect(beds.remote).toBe(false)
  expect(beds.lay(3, 0, 0)).toEqual({ n: 103 })
  beds.close()
})
