import { sizes, type Mesh } from './sculpt'
import type { Mammal } from './behavior'

// The sculpted animals as they are stored in public/wildlife/animals.bin: a line that says what
// follows, then every mesh's arrays end to end. tools/wildlife/animals.mjs writes it.

/** From arm's length to the far side of a valley: how many triangles each skin has. */
export const skins = [24000, 7000, 2100, 620]
type Entry = { species: Mammal; level: number; vertices: number; indices: number; skin: number; low: number[]; high: number[] }

const parts = (level: number) => (Object.keys(sizes) as (keyof typeof sizes)[]).filter((key) => key !== 'position' && (level === 0 || key !== 'coat'))
const pad = (n: number) => (n + 3) & ~3

export function pack(animals: [Mammal, Mesh[]][]) {
  const entries: Entry[] = [], chunks: Uint8Array[] = []
  const add = (a: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) => {
    const chunk = new Uint8Array(pad(a.byteLength))
    chunk.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
    chunks.push(chunk)
  }
  // The far ones first: they are wanted first.
  for (let level = skins.length - 1; level >= 0; level--) for (const [species, meshes] of animals) {
    const mesh = meshes[level], { position, index, skin } = mesh, low = [0, 1, 2].map(() => Infinity), high = low.map(() => -Infinity)
    position.forEach((v, i) => {
      low[i % 3] = Math.min(low[i % 3], v)
      high[i % 3] = Math.max(high[i % 3], v)
    })
    entries.push({ species, level, vertices: position.length / 3, indices: index.length, skin, low, high })
    add(Uint16Array.from(position, (v, i) => Math.round(((v - low[i % 3]) / (high[i % 3] - low[i % 3])) * 65535)))
    for (const key of parts(level)) add(mesh[key])
    add(Uint16Array.from(index))
  }
  const text = JSON.stringify(entries), head = new TextEncoder().encode(text.padEnd(pad(text.length + 4) - 4)), all = new Uint8Array(4 + head.length + chunks.reduce((n, c) => n + c.length, 0))
  new DataView(all.buffer).setUint32(0, head.length, true)
  all.set(head, 4)
  let at = 4 + head.length
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.length
  }
  return all
}

export function* unpack(all: Uint8Array): Generator<{ species: Mammal; level: number; mesh: Mesh }> {
  const { buffer, byteOffset } = all, long = new DataView(buffer, byteOffset).getUint32(0, true)
  const entries: Entry[] = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + long)))
  let at = 4 + long
  const take = (bytes: number) => {
    const part = all.slice(at, at + bytes)
    at += pad(bytes)
    return part.buffer
  }
  for (const { species, level, vertices, indices, skin, low, high } of entries) {
    const position = Float32Array.from(new Uint16Array(take(vertices * 6)), (v, i) => low[i % 3] + (v / 65535) * (high[i % 3] - low[i % 3]))
    const mesh = { position, skin } as Mesh
    for (const key of parts(level)) Object.assign(mesh, { [key]: new (key === 'normal' ? Int8Array : Uint8Array)(take(vertices * sizes[key])) })
    mesh.index = Uint32Array.from(new Uint16Array(take(indices * 2)))
    yield { species, level, mesh }
  }
}
