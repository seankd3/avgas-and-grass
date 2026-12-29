// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'

// Squares where a lake once hung over a hole in its own bank, by as much as 9 m.
const squares = ['-21_5', '-20_-3', '-20_5', '-17_-9', '-13_-10', '-6_9', '-2_-2', '-1_1', '1_0', '3_0']
const side = 881, count = side * side

it('holds every lake in by its banks', async () => {
  for (const name of squares) {
    const raw = gunzipSync(await readFile(`public/worldsim/${name}.bin`))
    const water = raw.subarray(2 * count, 3 * count), head = new Int32Array(count)
    for (let i = 0, k = 0; i < side; i++) for (let j = 0, run = 0; j < side; j++, k++) {
      const code = raw[k] | raw[count + k] << 8
      run += code >> 1 ^ -(code & 1)
      head[k] = run + (i ? head[k - side] : 0) & 65535
    }
    let worst = 0
    for (let i = 1; i < side - 1; i++) for (let j = 1; j < side - 1; j++) {
      const k = i * side + j
      if (!water[k] || water[k] > 220) continue
      for (const n of [-side - 1, -side, -side + 1, -1, 1, side - 1, side, side + 1])
        if (!water[k + n]) worst = Math.max(worst, head[k] - head[k + n])
    }
    expect(worst / 10, `metres from a lake down to its dry bank in ${name}`).toBeLessThan(0.95)
  }
}, 30000)
