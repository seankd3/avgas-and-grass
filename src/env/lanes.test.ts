import { afterEach, expect, it, vi } from 'vitest'
import { lanes, serve } from './lanes'

afterEach(() => vi.unstubAllGlobals())

it('keeps to its lanes and hands a finished answer to whoever asked', () => {
  const sent: { id: number; name: string }[] = []
  const work = lanes<string>({ postMessage: (m: { id: number; name: string }) => sent.push(m) }, 2)
  expect(work.send('a', { name: 'a' })).toBe(true)
  expect(work.send('a', { name: 'a' })).toBe(false)
  expect(work.send('b', { name: 'b' })).toBe(true)
  expect(work.send('c', { name: 'c' })).toBe(false)
  expect(work.settle({ id: sent[0].id })).toBe('a')
  expect(work.settle({ id: sent[0].id })).toBeUndefined()
  expect(work.send('c', { name: 'c' })).toBe(true)
  expect(sent.map(m => m.name)).toEqual(['a', 'b', 'c'])
})

it('frees the lane after a failure, tries again and then lets the piece go', () => {
  const sent: { id: number }[] = []
  const work = lanes<string>({ postMessage: (m: { id: number }) => sent.push(m) }, 1)
  for (let k = 0; k < 2; k++) {
    expect(work.hopeless('a')).toBe(false)
    expect(work.send('a', {})).toBe(true)
    expect(work.settle({ id: sent[k].id, failed: true })).toBeUndefined()
    expect(work.size).toBe(0)
  }
  expect(work.hopeless('a')).toBe(true)
  // Flying away and coming back is a fresh start.
  work.drop('a')
  expect(work.hopeless('a')).toBe(false)
})

it('never lets abandoned work pile up in the worker', () => {
  const sent: { id: number }[] = []
  const work = lanes<number>({ postMessage: (m: { id: number }) => sent.push(m) }, 8)
  // A fast pass over land that is out of range before any of it is ready.
  for (let k = 0; k < 500; k++) {
    work.send(k, {})
    work.drop(k)
  }
  expect(sent).toHaveLength(8)
  for (const { id } of sent) expect(work.settle({ id })).toBeUndefined()
  expect(work.size).toBe(0)
  expect(work.send(500, {})).toBe(true)
})

it('answers a request whose work throws', async () => {
  const replies: unknown[] = []
  const worker = { onmessage: undefined as unknown as (e: { data: { id: number } }) => Promise<void>, postMessage: (m: unknown) => replies.push(m) }
  vi.stubGlobal('self', worker)
  const complain = vi.spyOn(console, 'error').mockImplementation(() => {})
  serve(async ({ id }) => {
    if (id === 1) throw Error('no land here')
    return { result: { land: id }, transfer: [] }
  })
  await worker.onmessage({ data: { id: 1 } })
  await worker.onmessage({ data: { id: 2 } })
  expect(replies).toEqual([{ id: 1, failed: true }, { id: 2, land: 2 }])
  expect(complain).toHaveBeenCalledOnce()
  complain.mockRestore()
})
