import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { altitude, bank, creek, glacierAxis, headwaters, watersheds, ice, noise, stripDistance, strips, worldBounds } from '../../src/land.ts'

// The game's own modules omit the extension, which Node requires.
registerHooks({ resolve: (name, context, next) =>
  next(name.startsWith('.') && !/\.\w+$/.test(name) ? name + '.ts' : name, context) })
const { generateSites } = await import('../../src/wilderness/sites.ts')

const step = 20
const { minX, maxX, minZ, maxZ } = worldBounds
const n = (maxX - minX) / step + 1
const fields = Array.from({length: 6}, () => new Float32Array(n * n))
const [base, shore, frozen, protect, faults, corridor] = fields
let k = 0
for (let z = minZ; z <= maxZ; z += step) {
  for (let x = minX; x <= maxX; x += step, k++) {
    base[k] = altitude(x,z)
    shore[k] = bank(x,z)
    frozen[k] = ice(x,z)
    protect[k] = Math.min(...strips.map(s => stripDistance(s,x,z)))
    // Runways, final approaches and the graded cuts beside them.
    corridor[k] = Math.min(1e4, ...strips.map(s => {
      const dx = x - s.x, dz = z - s.z
      return Math.max(Math.abs(dx * s.cos + dz * s.sin) - 92, Math.abs(dz * s.cos - dx * s.sin) - s.length / 2 - 780)
    }))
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

// The high tarn holds the sunken floatplane in the surveyed world.
// Named wrecks and the analytic cataracts have fixed positions on the slope.
writeFileSync('artifacts/fixed.json',JSON.stringify({
  sites: [...generateSites().map(({x,z}) => ({x,z})), {x: 12764, z: -6192, tarn: true}],
  falls: headwaters.filter(s => s.rise).map(s => ({x: s.x, z0: s.z - s.radius - 1050, z1: s.z - s.radius + 152})),
}))
