import { writeFileSync } from 'node:fs'
import { altitude, bank, ice, noise, stripDistance, strips, worldBounds } from '../../src/land.ts'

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
