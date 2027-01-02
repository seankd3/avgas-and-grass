// @ts-ignore Node typings are omitted from the browser project.
import { writeFile } from 'node:fs/promises'
import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { screen } from '../../tests/screen'
import { altitude, strips } from '../land'

// A scripted flight that writes what drawing the land costs to artifacts/land-flight.txt:
//   LAND_FLIGHT=1 npx vitest run src/env/landFlight.test.ts
// Everything but the timings is the same on every run.
const env = import.meta.env as unknown as Record<string, string | undefined>
const variants = ['']

it.skipIf(!env.LAND_FLIGHT)('flies a valley, then crosses the ground low and slow', async () => {
  const real = performance.now.bind(performance)
  type Message = { id: number }
  const inbox: { onmessage?: (event: { data: object }) => Promise<void> } = {}
  let finished: object = {}
  vi.stubGlobal('self', Object.assign(inbox, { postMessage: (data: object) => { finished = data } }))
  await import('./tiles.worker')
  // Run the real worker's code between frames, outside the timings.
  const answers = new Map<string, object>()
  const workers: { asked: Message[]; onmessage: (event: { data: object }) => void }[] = []
  vi.stubGlobal('Worker', class {
    asked: Message[] = []
    onmessage = () => {}
    constructor() { workers.push(this) }
    postMessage(data: Message) { this.asked.push(data) }
    terminate() {}
  })
  async function work(worker: typeof workers[number], jobs: number) {
    for (; jobs > 0 && worker.asked.length; jobs--) {
      const { id, ...job } = worker.asked.shift()!, key = JSON.stringify(job)
      if (!answers.has(key)) {
        await inbox.onmessage!({ data: { ...job, id } })
        answers.set(key, finished)
      }
      worker.onmessage({ data: { ...structuredClone(answers.get(key)!), id } })
    }
  }
  vi.spyOn(performance, 'now').mockReturnValue(0)
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.45, 30000), sun = new T.OrthographicCamera(-60, 60, 60, -60, 1, 600)
  const [home, next] = strips, far = Math.hypot(next.x - home.x, next.z - home.z)
  const dx = (next.x - home.x) / far, dz = (next.z - home.z) / far
  function stand(metres: number, above: number) {
    const x = home.x + metres * dx, z = home.z + metres * dz
    camera.position.set(x, Math.max(2, altitude(x, z)) + above, z)
    camera.lookAt(x + 1000 * dx, camera.position.y - 50, z + 1000 * dz)
    sun.position.copy(camera.position).add(new T.Vector3(80, 200, 60))
    sun.lookAt(camera.position)
  }
  stand(0, 120)
  async function start(variant: string) {
    const { stream } = await import(/* @vite-ignore */ `./tiles${variant}.ts`) as typeof import('./tiles')
    const { glacialRiver } = await import(/* @vite-ignore */ `./river${variant}.ts`) as typeof import('./river')
    const scene = new T.Scene(), card = screen()
    const update = stream(scene, new T.MeshBasicMaterial(), glacialRiver(scene, new T.Texture(), altitude, false).createPool(), new T.MeshBasicMaterial(), () => {})
    update(camera.position)
    card.render(scene, camera)
    card.render(scene, sun, true)
    return { variant, scene, card, update, worker: workers.at(-1)! }
  }
  const games: Awaited<ReturnType<typeof start>>[] = []
  for (const variant of variants) games.push(await start(variant))
  const triangles = (draws: ReturnType<ReturnType<typeof screen>['render']>['draws']) =>
    draws.reduce((n, d) => n + ((d.object as T.Points).isPoints ? 0 : d.count / 3), 0)
  const report: string[] = []
  async function fly(name: string, from: number, updates: number, metres: number, above: number) {
    const rows = games.map((): number[][] => [])
    for (let k = 0; k < updates; k++) {
      stand(from + k * metres, above)
      for (let n = 0; n < games.length; n++) {
        // Take turns going first, so neither always finds the caches warm.
        const which = (n + k) % games.length, { scene, card, update, worker } = games[which]
        await work(worker, 2)
        const t0 = real()
        update(camera.position)
        const t1 = real()
        const view = card.render(scene, camera)
        const t2 = real()
        const shadow = card.render(scene, sun, true)
        // Choosing alone, from a fresh spot each time. The best of five leaves out what else the computer does.
        let choose = Infinity
        for (let again = 0; again < 5; again++) {
          camera.position.x += 0.001
          const before = real()
          card.render(scene, camera)
          choose = Math.min(choose, real() - before)
        }
        rows[which].push([view.bytes + shadow.bytes, triangles(view.draws), triangles(shadow.draws), view.draws.length, t1 - t0, t2 - t1, choose])
      }
    }
    games.forEach(({ variant }, g) => {
      const pick = (column: number, share: number) => rows[g].map(r => r[column]).sort((p, q) => p - q)[Math.min(updates - 1, Math.floor(updates * share))]
      const mean = (column: number) => rows[g].reduce((n, r) => n + r[column], 0) / updates
      expect(mean(1)).toBeGreaterThan(0)
      expect(mean(1)).toBeLessThan(Infinity)
      report.push(`${variant} ${name}, ${updates} updates
  uploaded MB: total ${(mean(0) * updates / 1e6).toFixed(2)}, mean ${(mean(0) / 1e6).toFixed(3)}, p95 ${(pick(0, 0.95) / 1e6).toFixed(3)}, worst ${(pick(0, 1) / 1e6).toFixed(2)}
  triangles: view mean ${Math.round(mean(1))}, shadow mean ${Math.round(mean(2))}, runs ${mean(3).toFixed(0)}
  update ms: median ${pick(4, 0.5).toFixed(3)}, p95 ${pick(4, 0.95).toFixed(3)}
  choose and upload ms: median ${pick(5, 0.5).toFixed(3)}, p95 ${pick(5, 0.95).toFixed(3)}
  choose alone, best of five, ms: median ${pick(6, 0.5).toFixed(3)}, p95 ${pick(6, 0.95).toFixed(3)}
`)
    })
  }
  await fly('valley at 60 m/s, 120 m up', 0, 160, 6, 120)
  await fly('low and slow, 3 m up', 960, 80, 0.6, 3)
  await writeFile('artifacts/land-flight.txt', report.join('\n'))
  expect(report.length).toBe(2 * variants.length)
}, 1200000)
