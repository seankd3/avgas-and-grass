#!/usr/bin/env node
// Generates a compact home-horizon height/cover slice (public/worldsim/horizon-home.bin)
// covering ±68 km around Spruce Creek (0, 0) from chart.bin + far.bin.
// Allows instant frame-0 distant mountains (~60 KB) while full-Alaska chart.bin + far.bin stream in.

import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'

const survey = JSON.parse(readFileSync('src/survey.json', 'utf8'))
const { cols, rows, cell, west, north } = survey.map

const chartBytes = new Uint8Array(gunzipSync(readFileSync('public/worldsim/chart.bin')))
const farBytes = new Uint8Array(gunzipSync(readFileSync('public/worldsim/far.bin')))

const n = cols * rows
if (chartBytes.length !== 5 * n || farBytes.length !== 8 * n) {
  throw new Error('Unexpected chart.bin or far.bin dimensions')
}

// Decode full far (2*cols x 2*rows at cell/2 = 100 m)
const farCols = 2 * cols
const farRows = 2 * rows
const far = new Uint16Array(farCols * farRows)
{
  const above = new Uint16Array(farCols)
  const all = farCols * farRows
  for (let z = 0, k = 0; z < farRows; z++) {
    for (let x = 0, run = 0; x < farCols; x++, k++) {
      const code = farBytes[k] | (farBytes[k + all] << 8)
      run += (code >>> 1) ^ -(code & 1)
      far[z * farCols + x] = above[x] = above[x] + run
    }
  }
}

// Cover [-68000, +68000] around home (60 km horizon + margin) at 400 m spacing (stride = 2 chart cells = 4 far cells).
const stride = 2 // 400 m cell
const halfSpan = 68000
const c0 = Math.max(0, Math.floor((-halfSpan - west) / cell))
const c1 = Math.min(cols - 1, Math.ceil((halfSpan - west) / cell))
const r0 = Math.max(0, Math.floor((-halfSpan - north) / cell))
const r1 = Math.min(rows - 1, Math.ceil((halfSpan - north) / cell))

const outCols = Math.floor((c1 - c0) / stride) + 1
const outRows = Math.floor((r1 - r0) / stride) + 1
const outWest = west + c0 * cell
const outNorth = north + r0 * cell
const outCell = cell * stride
const count = outCols * outRows

// Header (24 bytes): magic "GGHZ" (4), cols (u32), rows (u32), cell (f32), west (f32), north (f32)
// Payload: delta-encoded far height u16 split low/high bytes (2*count), lake (count), canopy (count), ice (count)
const headerSize = 24
const out = new Uint8Array(headerSize + 5 * count)
const dv = new DataView(out.buffer)
out[0] = 0x47; out[1] = 0x47; out[2] = 0x48; out[3] = 0x5a // GGHZ
dv.setUint32(4, outCols, true)
dv.setUint32(8, outRows, true)
dv.setFloat32(12, outCell, true)
dv.setFloat32(16, outWest, true)
dv.setFloat32(20, outNorth, true)

// Wrung-encode the sampled far heights (u16)
const above = new Uint16Array(outCols)
for (let z = 0, k = 0; z < outRows; z++) {
  const sr = r0 + z * stride
  const fr = Math.min(farRows - 1, sr * 2)
  let prevDelta = 0
  for (let x = 0; x < outCols; x++, k++) {
    const sc = c0 + x * stride
    const fc = Math.min(farCols - 1, sc * 2)
    const val = far[fr * farCols + fc]
    const diff = (val - above[x]) & 0xffff
    above[x] = val
    const run = (diff - prevDelta) & 0xffff
    prevDelta = diff
    const s = run >= 0x8000 ? run - 0x10000 : run
    const code = (s << 1) ^ (s >> 31)
    out[headerSize + k] = code & 0xff
    out[headerSize + count + k] = (code >>> 8) & 0xff
    const srcIdx = sr * cols + sc
    out[headerSize + 2 * count + k] = chartBytes[2 * n + srcIdx]
    out[headerSize + 3 * count + k] = chartBytes[3 * n + srcIdx]
    out[headerSize + 4 * count + k] = chartBytes[4 * n + srcIdx]
  }
}

const gz = gzipSync(out, { level: 9 })
writeFileSync('public/worldsim/horizon-home.bin', gz)
console.log(
  `Wrote public/worldsim/horizon-home.bin: ${outCols}x${outRows} @ ${outCell}m, ` +
  `west=${outWest}, north=${outNorth}, raw=${(out.length / 1024).toFixed(1)} KB, gz=${(gz.length / 1024).toFixed(1)} KB`,
)
