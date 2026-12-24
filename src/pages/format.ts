// The pages tools/alaska/pages.py writes. Every node of every level lies on one
// 16 m lattice through home, so node (i, j) of level L stands at
// (i * 16 * 2^L, j * 16 * 2^L) whichever page it was read from.

export const formatVersion = 1
export const pageCells = 256, pageBorder = 4
/** Nodes along a page: both edges and four more on each side. */
export const pageNodes = pageCells + 2 * pageBorder + 1
/** Streamed levels: 16, 32 and 64 m. */
export const pageLevels = 3
/** The whole map, always loaded, at 256 m. */
export const coarseLevel = 4
export const stepOf = (level: number) => 16 * 2 ** level
export const sizeOf = (level: number) => pageCells * stepOf(level)
/** Heights are rounded to a decimetre, so none is further than this from the bake. */
export const heightError = 0.05
export const metres = (code: number) => code * 0.1 - 1000

const headBytes = 64
const magic = 0x47504747 // "GGPG"

export interface PageAddress { level: number; col: number; row: number }

/** Why a page could not be used. The loader tries again whatever the reason. */
export class PageError extends Error {}

const halved = (n: number) => (n + 1) / 2
/** Bytes a sheet takes in memory, rounded up so the next one stays aligned. */
export function sheetBytes(cols: number, rows: number) {
  return (3 * cols * rows + 15 * halved(cols) * halved(rows) + 7) & ~7
}
export const pageBytes = sheetBytes(pageNodes, pageNodes)

/** One rectangle of nodes: a page, or the whole map at 256 m. */
export class Sheet {
  /** Ground, or fresh water over it, in decimetres from 1000 m below the sea. Under the sea, the bed. */
  readonly head: Uint16Array
  /** 0 dry, 1 to 220 lake depth in dm, 221 to 254 river depth + 220, 255 the sea. */
  readonly water: Uint8Array
  /** From here on every second node. Decimetres to the sea, negative in it. */
  readonly shore: Int16Array
  readonly flow: Uint8Array
  readonly glacier: Uint8Array
  /** Nine planes in a row, packed as in worldsim.ts. */
  readonly habitat: Uint8Array
  readonly gravel: Uint8Array
  readonly snow: Uint8Array
  readonly broadCols: number
  readonly broadRows: number
  /** The lattice node of the first column and row, in steps of this level. */
  left = 0
  top = 0
  constructor(buffer: ArrayBufferLike, offset: number, readonly cols: number, readonly rows: number, readonly step: number) {
    const n = cols * rows, wide = this.broadCols = halved(cols), few = wide * (this.broadRows = halved(rows))
    this.head = new Uint16Array(buffer, offset, n)
    this.shore = new Int16Array(buffer, offset + 2 * n, few)
    let at = offset + 2 * n + 2 * few
    const plane = (count: number) => new Uint8Array(buffer, (at += count) - count, count)
    this.water = plane(n)
    this.flow = plane(few)
    this.glacier = plane(few)
    this.habitat = plane(9 * few)
    this.gravel = plane(few)
    this.snow = plane(few)
  }
}

export type Plane = 'shore' | 'flow' | 'glacier' | 'gravel' | 'snow'

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc(bytes: Uint8Array, from: number, to: number, sum: number) {
  for (let i = from; i < to; i++) sum = table[(sum ^ bytes[i]) & 255] ^ (sum >>> 8)
  return sum
}

export interface PageHead extends PageAddress {
  cols: number
  rows: number
  /** Lowest and highest node, metres. */
  low: number
  high: number
  /** Furthest any stored node is from the bake. */
  rounding: number
  /** Furthest the ground between these nodes strays from the 16 m nodes, metres. */
  error: number
}

/** Check that these bytes are whole, of this world and the page asked for. */
export function readHead(bytes: Uint8Array, world: string, want: PageAddress, cols = pageNodes, rows = pageNodes): PageHead {
  if (bytes.length < headBytes) throw new PageError('Page cut short')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== magic) throw new PageError('Not a page')
  if (view.getUint16(4, true) !== formatVersion) throw new PageError('Page of another version')
  if (bytes.length !== headBytes + view.getUint32(36, true)) throw new PageError('Page cut short')
  const sum = ~crc(bytes, headBytes, bytes.length, crc(bytes, 0, 60, ~0))
  if (sum >>> 0 !== view.getUint32(60, true)) throw new PageError('Damaged page')
  let id = ''
  for (let i = 8; i < 16; i++) id += bytes[i].toString(16).padStart(2, '0')
  if (id !== world) throw new PageError('Page of another world')
  const head: PageHead = {
    level: bytes[16], col: view.getInt32(20, true), row: view.getInt32(24, true),
    cols: view.getUint16(28, true), rows: view.getUint16(30, true),
    low: metres(view.getUint16(40, true)), high: metres(view.getUint16(42, true)),
    rounding: view.getFloat32(44, true), error: view.getFloat32(48, true),
  }
  if (head.level !== want.level || head.col !== want.col || head.row !== want.row || head.cols !== cols || head.rows !== rows)
    throw new PageError('Another page than the one asked for')
  return head
}

async function inflate(bytes: Uint8Array, length: number) {
  const out = new Uint8Array(length)
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > length) {
      void reader.cancel()
      throw new PageError('Page too long')
    }
    out.set(value, at)
    at += value.length
  }
  if (at !== length) throw new PageError('Page cut short')
  return out
}

// Undo pages.py `predict`: running sums along the rows, then down them.
function restore(raw: Uint8Array, at: number, out: Uint16Array | Int16Array, cols: number) {
  const n = out.length
  for (let i = 0, along = 0; i < n; i++) {
    if (i % cols === 0) along = 0
    along += raw[at + i] | (raw[at + n + i] << 8)
    out[i] = i < cols ? along : along + out[i - cols]
  }
}

/** Unpack a file into `into`, laid out as a Sheet. Rejects with PageError. */
export async function decodePage(
  bytes: Uint8Array, world: string, want: PageAddress,
  cols = pageNodes, rows = pageNodes, into: ArrayBufferLike = new ArrayBuffer(sheetBytes(cols, rows)),
) {
  const head = readHead(bytes, world, want, cols, rows)
  const sheet = new Sheet(into, 0, cols, rows, stepOf(want.level))
  const n = cols * rows, few = sheet.shore.length
  const raw = await inflate(bytes.subarray(headBytes), 3 * n + 15 * few)
  restore(raw, 0, sheet.head, cols)
  restore(raw, 2 * n, sheet.shore, sheet.broadCols)
  // The byte planes lie one after another, on disk as in memory.
  new Uint8Array(into, sheet.water.byteOffset, n + 13 * few).set(raw.subarray(2 * n + 2 * few))
  return { head, sheet, bytes: into }
}

interface Block { col: number; row: number; cols: number; rows: number; have: string }
export interface WorldSheet {
  version: number
  id: string
  /** West, north, east and south edge, metres from home. */
  box: number[]
  coarse: { col: number; row: number; cols: number; rows: number }
  levels: Block[]
}

/** Which pages the world has. Open sea far from land has none. */
export class Atlas {
  readonly id: string
  private bits: Uint8Array[]
  constructor(readonly sheet: WorldSheet) {
    if (sheet.version !== formatVersion || sheet.levels.length !== pageLevels) throw new PageError('World of another version')
    this.id = sheet.id
    this.bits = sheet.levels.map(l => Uint8Array.from(atob(l.have), c => c.charCodeAt(0)))
  }
  has(level: number, col: number, row: number) {
    const block = this.sheet.levels[level], c = col - block.col, r = row - block.row
    if (c < 0 || r < 0 || c >= block.cols || r >= block.rows) return false
    const k = r * block.cols + c
    return ((this.bits[level][k >> 3] >> (k & 7)) & 1) === 1
  }
}
