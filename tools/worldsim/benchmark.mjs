// Use process CPU alongside wall time because this machine also runs other jobs.
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { loadRegion } from '../../src/worldsim.ts'
import { altitude, random } from '../../src/land.ts'
const samples = 100000
const rng = random(1997)
const xy = Float64Array.from({length:2*samples}, () => (rng()-.5)*44000)
function measure() {
  const cpu = process.cpuUsage(), start = performance.now()
  let checksum = 0
  for (let i = 0; i < xy.length; i += 2) checksum += altitude(xy[i],xy[i+1])
  const elapsed = process.cpuUsage(cpu)
  return {wallMs: performance.now()-start, cpuMs: (elapsed.user+elapsed.system)/1000, checksum}
}
function run() {
  measure()
  measure()
  return Array.from({length:7},measure)
}
const analytic = run()
await loadRegion(async (row,col) => gunzipSync(await readFile(`public/worldsim/${row}-${col}.bin`)))
const sim = run()
console.log(JSON.stringify({samples,analytic,sim},null,2))
