// Works out where animals wear trails into the land and writes public/wildlife/trails.bin.
//   node tools/wildlife/trails.mjs [THREADS]
// Run it again whenever the land changes: after tools/alaska has written public/worldsim, or when
// a strip, town or cabin in src/survey.json has moved. It takes some ten minutes of six threads. The same land
// always gives the same bytes, however many threads. src/wildlife/trails.test.ts fails when the trails no longer fit.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { gunzipSync, gzipSync } from 'node:zlib'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const { ready, run } = (await runnerImport(join(root, 'tools/wildlife/trails.ts'))).module
const read = async (name) => gunzipSync(await readFile(join(root, `public/worldsim/${name}.bin`)))

if (!isMainThread) {
  const hand = await ready(read)
  parentPort.on('message', async ({ n, job }) => parentPort.postMessage({ n, done: await hand(job) }))
  parentPort.postMessage('ready')
} else {
  // Every thread holds 44 km of land and the steps about it.
  const most = Math.max(1, Math.min(6, availableParallelism() - 2, Math.floor(freemem() / 2.5e9)))
  const threads = await Promise.all(Array.from({ length: Number(process.argv[2]) || most }, () => new Promise((start, fail) => {
    const thread = new Worker(fileURLToPath(import.meta.url))
    thread.once('error', fail).once('message', () => start(thread))
  })))
  console.log(threads.length, 'threads')
  const all = (jobs) => new Promise((finish, fail) => {
    const done = []
    let next = 0, left = jobs.length
    if (!left) finish(done)
    for (const thread of threads) {
      const give = () => { if (next < jobs.length) thread.postMessage({ n: next, job: jobs[next++] }) }
      thread.removeAllListeners('message').removeAllListeners('error')
      thread.on('error', fail).on('message', (answer) => {
        done[answer.n] = answer.done
        if (!--left) finish(done)
        else give()
      })
      give()
    }
  })
  const out = join(root, 'public/wildlife/trails.bin'), bytes = gzipSync(await run(read, console.log, undefined, all), { level: 9 })
  await Promise.all(threads.map((thread) => thread.terminate()))
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, bytes)
  console.log(`${bytes.length} bytes`)
}
