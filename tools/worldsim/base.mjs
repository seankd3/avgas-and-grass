import { writeFileSync } from 'node:fs'
import { altitude, bank, creek, glacierAxis, watersheds, ice, noise, stripDistance, strips, worldBounds } from '../../src/land.ts'

const step = 20
const { minX, maxX, minZ, maxZ } = worldBounds
const n = (maxX - minX) / step + 1
const fields = Array.from({length: 5}, () => new Float32Array(n * n))
const [base, shore, frozen, protect, faults] = fields
let k = 0
for (let z = minZ; z <= maxZ; z += step) {
  for (let x = minX; x <= maxX; x += step, k++) {
    base[k] = altitude(x,z)
    shore[k] = bank(x,z)
    frozen[k] = ice(x,z)
    protect[k] = Math.min(...strips.map(s => stripDistance(s,x,z)))
    // Oblique rock belts follow the long axis of the coastal range.
    faults[k] = noise((x + z * .37) / 2130, z / 7140)
  }
}
if (k !== n*n) throw Error('Expected square region')
writeFileSync('artifacts/base.f32', Buffer.concat(fields.map(a => Buffer.from(a.buffer))))

const glacier = watersheds.find(w => w.main.kind === 'glacier')
const {join,main,fork} = glacier
const axis = Array.from({length:n},(_,j) => glacierAxis(minZ+j*step))
const outlets = [main,fork].map(source => ({
  ...source,
  path: Array.from({length:n},(_,j) => creek(glacier,source,minZ+j*step).x),
}))
writeFileSync('artifacts/ice.json',JSON.stringify({axis,join,outlets}))
