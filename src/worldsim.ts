// A tile includes the east and south edge of its neighbour. Assemble a single
// lattice before constructing the world so synchronous collision and worker
// samples agree, even on an LOD boundary.
const side = 441
const count = side * side
const width = 2201
const cells = width * width
const limit = 22000

export class Region {
  head = new Uint16Array(cells)
  flow = new Uint8Array(cells)
  water = new Uint8Array(cells)
  habitat = new Uint8Array(9 * cells)

  put(row: number, col: number, bytes: Uint8Array) {
    if (bytes.length !== 13 * count) throw Error('Invalid world tile')
    let k = 0
    for (let z = 0; z < side; z++) {
      let h = 0
      let i = (row * (side - 1) + z) * width + col * (side - 1)
      for (let p = 0; p < 9; p++) {
        const offset = (4 + p) * count + k
        this.habitat.set(bytes.subarray(offset, offset + side), p * cells + i)
      }
      for (let x = 0; x < side; x++, i++, k++) {
        h = (h + bytes[k] + (bytes[k + count] << 8)) & 65535
        this.head[i] = h
        this.flow[i] = bytes[k + 2 * count]
        this.water[i] = bytes[k + 3 * count]
      }
    }
  }
}

export let region: Region | undefined

export async function loadRegion(read: (row: number, col: number) => Promise<Uint8Array>) {
  const data = new Region()
  await Promise.all(Array.from({ length: 25 }, async (_, k) => {
    const row = Math.floor(k / 5), col = k % 5
    data.put(row, col, await read(row, col))
  }))
  region = data
}

const requested = typeof location !== 'undefined' && (typeof document === 'undefined'
  ? self.name === 'world-sim'
  : new URLSearchParams(location.search).get('world') === 'sim')

export const worldReady = requested ? loadRegion(async (row, col) => {
  const response = await fetch(`/worldsim/${row}-${col}.bin`, { cache: 'force-cache' })
  if (!response.ok || !response.body) throw Error(`Missing world tile ${row}-${col}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}) : undefined

// 255 denotes the tidal system, whose precise banks still come from land.ts.
// 1..220 are lake depths in dm, 221..254 are channel depths in dm + 220.
function depth(code: number) {
  return code === 255 ? 0 : code > 220 ? code - 220 : code
}

function bed(data: Region, i: number) {
  return data.head[i] - depth(data.water[i])
}

export function elevation(data: Region, x: number, z: number) {
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.floor(u), b = Math.floor(v)
  const i = b * width + a, tx = u - a, tz = v - b
  return ((1 - tz) * ((1 - tx) * bed(data, i) + tx * bed(data, i + 1))
    + tz * ((1 - tx) * bed(data, i + width) + tx * bed(data, i + width + 1))) * 0.1
}

export function inland(x: number, z: number) {
  if (!region || Math.abs(x) >= limit || Math.abs(z) >= limit) return 0
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.floor(u), b = Math.floor(v)
  const i = b * width + a, tx = u - a, tz = v - b
  const w = region.water
  return ((1 - tz) * ((1 - tx) * depth(w[i]) + tx * depth(w[i + 1]))
    + tz * ((1 - tx) * depth(w[i + width]) + tx * depth(w[i + width + 1]))) * 0.1
}

export function runoff(x: number, z: number) {
  if (!region || Math.abs(x) > limit || Math.abs(z) > limit) return
  const i = Math.round((z + limit) / 20) * width + Math.round((x + limit) / 20)
  const flow = region.flow[i], water = region.water[i]
  return { angle: (flow & 7) * Math.PI / 4, area: 2 ** ((flow >> 3) / 2), stream: water > 220 && water < 255 }
}

// Bilinear lookup in the same lattice as terrain. Two square-root densities
// share a byte. Interpolate after decoding so cover is linear across seams.
export function ecology(x: number, z: number) {
  if (!region || Math.abs(x) > limit || Math.abs(z) > limit) return
  const u = (x + limit) / 20, v = (z + limit) / 20
  const a = Math.min(width - 2, Math.floor(u)), b = Math.min(width - 2, Math.floor(v))
  const i = b * width + a, tx = u - a, tz = v - b
  const data = region.habitat
  function sample(field: number) {
    const k = i + (field >> 1) * cells
    const shift = (field & 1) * 4
    const nw = (data[k] >> shift) & 15, ne = (data[k + 1] >> shift) & 15
    const sw = (data[k + width] >> shift) & 15, se = (data[k + width + 1] >> shift) & 15
    return ((1 - tz) * ((1 - tx) * nw * nw + tx * ne * ne)
      + tz * ((1 - tx) * sw * sw + tx * se * se)) / 225
  }
  return {
    blackSpruce: sample(0), whiteSpruce: sample(1), birch: sample(2), aspen: sample(3),
    balsamPoplar: sample(4), willow: sample(5), alder: sample(6), dwarfBirch: sample(7),
    tussock: sample(8), heath: sample(9), scree: sample(10), canopy: sample(11),
    moisture: sample(12), wetness: sample(13), soil: sample(14), permafrost: sample(15),
    burnAge: data[i + (tx < 0.5 ? 0 : 1) + (tz < 0.5 ? 0 : width) + 8 * cells],
  }
}
