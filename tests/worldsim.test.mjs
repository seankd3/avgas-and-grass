import { beforeAll, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { loadRegion, region, Region, touchesFreshwater, freshwaterKind } from '../src/worldsim'
import { altitude, localPoint, river, strips, watersheds, creek } from '../src/land'
import { placesFrom } from '../src/career/places'
import { homeLayout, awayLayout } from '../src/career/office'

beforeAll(async () => {
  await loadRegion(async (row, col) =>
    gunzipSync(await readFile(`public/worldsim/${row}-${col}.bin`)))
})

it('shares each survey plane without overlapping its neighbours or copying the surface', () => {
  const fields = ['head', 'flow', 'water', 'coast', 'freshwater', 'habitat']
  const buffer = new SharedArrayBuffer(fields.reduce((sum, key) => sum + region[key].byteLength, 0))
  const game = new Region(false, buffer)
  game.surface = Uint8Array.of(7)
  for (const [i, key] of fields.entries()) {
    game[key][0] = i + 1
    game[key][game[key].length - 1] = 20 + i
  }
  for (const chart of [true, false]) {
    const reader = new Region(chart, structuredClone(buffer))
    expect(reader.surface).toBeUndefined()
    for (const [i, key] of fields.entries()) {
      if (chart && key === 'habitat') {
        expect(reader.habitat.length).toBe(0)
        continue
      }
      expect(reader[key].length).toBe(region[key].length)
      expect([reader[key][0], reader[key].at(-1)]).toEqual([i + 1, 20 + i])
    }
  }
})

it('decodes wrapping head deltas and every byte plane at a four-tile seam', () => {
  const data = new Region()
  const side = 441, n = side * side, seam = 440 * 2201 + 440
  const tile = new Uint8Array(13 * n + 1).subarray(1)
  for (const [row, col] of [[1, 0], [0, 1], [1, 1], [0, 0]]) {
    tile.fill(0)
    const start = (1 - row) * 440 * side
    const k = start + (1 - col) * 440
    if (!col) {
      // 65535, then +2, then -1. Back to zero before the seam.
      tile.set([255, 2, 255], start)
      tile.set([255, 0, 255], start + n)
    }
    tile[k] = 0xcd
    tile[n + k] = 0xab
    for (let p = 2; p < 13; p++) tile[p * n + k] = 17 * p
    data.put(row, col, tile)
    expect(data.head[seam]).toBe(0xabcd)
    expect(data.flow[seam]).toBe(34)
    expect(data.water[seam]).toBe(51)
    for (let p = 0; p < 9; p++) expect(data.habitat[p * 2201 ** 2 + seam]).toBe(17 * (p + 4))
  }
  expect([...data.head.subarray(seam - 440, seam - 437)]).toEqual([65535, 1, 0])
  expect(data.head[seam + 2201]).toBe(0)
})

it.each(['missing', 'invalid', 'surface'])('stops scheduling survey downloads after a %s failure', async fault => {
  const previous = region
  const gate = Promise.withResolvers()
  const valid = gzipSync(new Uint8Array(13 * 441 ** 2))
  const request = vi.fn(async url => {
    if (url === '/worldsim/0-0.bin') {
      if (fault === 'missing') return new Response(null, { status: 503 })
      if (fault === 'invalid') return new Response(gzipSync(Uint8Array.of(1)))
    }
    return new Response(new ReadableStream({
      async start(controller) {
        await gate.promise
        controller.enqueue(valid)
        controller.close()
      },
    }))
  })
  const buffers = vi.spyOn(Response.prototype, 'arrayBuffer')
  vi.stubGlobal('fetch', request)
  try {
    const surface = fault === 'surface' ? Promise.reject(Error('Missing surface')) : undefined
    const message = { missing: 'Missing world survey data: 0-0', invalid: 'Invalid world tile', surface: 'Missing surface' }
    const loading = loadRegion(undefined, surface, true)
    const started = request.mock.calls.length
    expect(started).toBeGreaterThan(1)
    expect(started).toBeLessThan(25)
    await expect(loading).rejects.toThrow(message[fault])
    // Already-started tiles can finish after the first failure.
    gate.resolve()
    await Promise.all(buffers.mock.results.map(result => result.value))
    await new Promise(setImmediate)
    expect(request).toHaveBeenCalledTimes(started)
    expect(region).toBe(previous)
  } finally {
    gate.resolve()
    buffers.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('retains the ten strips, parking pads, fuel points and apron at grade', () => {
  expect(strips.map(s => [s.x,s.z])).toEqual([
    [0,-190], [110,-2470], [460,8620], [-7700,-11300], [-11250,-4750],
    [-8700,3500], [8700,-13200], [2950,-9400], [-14600,15800], [14200,6100],
  ])
  const places = placesFrom(strips)
  for (const [i,s] of strips.entries()) {
    const layout = i ? awayLayout(places[i]) : homeLayout(places[i])
    const points = [layout.fuel, ...Array.from({length:12}, (_,k) => layout.pad(k))]
    if (!i) points.push(layout.office)
    for (const across of [-s.width/2, 0, s.width/2])
      for (let k = -10; k <= 10; k++) points.push(localPoint(s,across,s.length*k/20))
    for (const p of points) expect(altitude(p.x,p.z),s.name).toBeCloseTo(s.y,4)
  }
})

it('keeps the tidal corridor and all six headwater forks submerged', () => {
  for (let z = watersheds[0].join; z < 22000; z += 7)
    if (altitude(river(z), z) >= 0) throw Error('Dry main stem at ' + z)
  for (const w of watersheds) for (const source of [w.main,w.fork])
    for (let z = source.z; z <= w.join; z += 4)
      if (altitude(creek(w,source,z).x,z) >= 0) throw Error('Dry fork at ' + z)
})

it('drains every baked cell downhill through flats and lakes to tide or a map edge', () => {
  const { head, water, flow } = region
  const n = 2201, next = [1,n+1,n,n-1,-1,-n-1,-n,1-n]
  const seen = new Uint8Array(head.length)
  let channels = 0, lakes = 0
  for (let start = 0; start < head.length; start++) {
    if (water[start] && water[start] <= 220) lakes++
    if (water[start] > 220 && water[start] < 255) channels++
    let i = start
    while (!seen[i]) {
      if (water[i] === 255 || i < n || i >= n*(n-1) || i%n === 0 || i%n === n-1) break
      const j = i + next[flow[i]&7]
      if (head[j] > head[i] || (flow[j]>>3) < (flow[i]>>3)) throw Error('Uphill or lost flow at ' + i)
      seen[i] = 1
      i = j
    }
    if (seen[i] === 1) throw Error('Pit at ' + i)
    i = start
    while (seen[i] === 1) {
      seen[i] = 2
      i += next[flow[i]&7]
    }
  }
  expect(channels).toBeGreaterThan(1000)
  expect(lakes).toBeGreaterThan(1000)
})

it('samples the complete succession and soil fields at corners, seams and across habitats', async () => {
  const { ecology } = await import('../src/land')
  const peaks = {}, ages = new Set()
  for (let z = -22000; z <= 22000; z += 200)
    for (let x = -22000; x <= 22000; x += 200) {
      const {burnAge,...fields} = ecology(x,z)
      ages.add(burnAge)
      for (const [name,value] of Object.entries(fields)) {
        if (!(value >= 0 && value <= 1)) throw Error(name + ' out of range')
        peaks[name] = Math.max(peaks[name] || 0, value)
      }
    }
  expect(Object.keys(peaks)).toHaveLength(16)
  expect(Math.min(...Object.values(peaks))).toBeGreaterThan(.01)
  expect(Math.min(...ages)).toBeLessThan(10)
  expect(Math.max(...ages)).toBe(255)
  expect(ages.size).toBeGreaterThan(4)
  expect(ecology(22001,0)).toBeUndefined()
  for (let x = -13200; x < 22000; x += 8800)
    expect(ecology(x-.001,65).canopy).toBeCloseTo(ecology(x+.001,65).canopy,3)
})

it('renders elevated lake surfaces and floats the wheels on them', async () => {
  const { Plane, neutral } = await import('../src/flight')
  const { contactHeight } = await import('../src/land')
  const { channelGeometry } = await import('../src/env/water/channel')
  const { patch } = await import('../src/env/patch')
  const n = 2201
  const i = region.water.findIndex((code,i) => {
    if (code < 30 || code > 220 || i < n*50 || Math.abs(i%n-1100) > 1050) return false
    return [1,-1,n,-n].every(d => region.water[i+d] > 30 && region.water[i+d] <= 220)
  })
  expect(i).toBeGreaterThan(0)
  const p = new Plane()
  p.x = (i%n-1100)*20
  p.z = (Math.floor(i/n)-1100)*20
  const level = contactHeight(p.x,p.z)
  expect(level).toBeGreaterThan(altitude(p.x,p.z)+2)
  const tile = patch(p.x,p.z,64)
  const water = channelGeometry(tile,altitude)
  expect(water.attributes.position.getY(0)).toBeCloseTo(level,2)
  water.dispose()
  tile.dispose()
  p.y = p.clearance+level
  p.ground = false
  // The lake is water, not ground: the wheels settle into it and the flight goes on.
  for (let t = 0; t < 1; t += 1/120) p.tick(neutral)
  expect(p.crash).toBe('')
  expect(p.ground).toBe(true)
  expect(p.y).toBeLessThan(p.clearance+level)
  expect(p.y).toBeGreaterThan(altitude(p.x,p.z))
})

it('keeps the other tidal courses and their fixed braid centers clear', async () => {
  const { braidCenters, easternRiver } = await import('../src/land')
  for (let z = watersheds[1].join; z <= 21000; z += 12)
    for (const x of braidCenters(z))
      if (altitude(x,z) >= 0) throw Error('Dry western braid at ' + z)
  for (let z = watersheds[2].join; z <= 21000; z += 12)
    if (altitude(easternRiver(z),z) >= 0) throw Error('Dry eastern course at ' + z)
})

it('narrows a plot to its actual water cells and includes the far side of a cell edge', () => {
  // A dry patch on final approach shares the broad survey block with a creek.
  expect(region.hasFreshwater(91, -1859, 18, 0)).toBe(true)
  expect(touchesFreshwater(100, -1850, 9)).toBe(false)
  expect(touchesFreshwater(84, -1944, 0)).toBe(false)
  expect(touchesFreshwater(84, -1944, 9)).toBe(true)
  // Cross cell and plot edges in both directions. A point classified as
  // freshwater must never be missed by its containing plot.
  for (const [x, z] of [[84, -1944], [8960, -8060], [-11250, -4750]]) {
    for (let u = x - 56; u <= x + 56; u += 8) for (let v = z - 56; v <= z + 56; v += 8) {
      if (touchesFreshwater(u, v, 9)) continue
      for (const dx of [-9, 0, 9]) for (const dz of [-9, 0, 9]) {
        if (freshwaterKind(u + dx, v + dz)) throw Error(`Missed freshwater near ${u}, ${v}`)
      }
    }
  }
})

it('places a continuous bank between mesh vertices on the shallow glacier fan', async () => {
  const { patch } = await import('../src/env/patch')
  const { channelGeometry } = await import('../src/env/water/channel')
  const { signedInland, inland } = await import('../src/worldsim')
  const { contactHeight } = await import('../src/land')
  const x = 8960, z = -8060
  const tile = patch(x,z,64)
  const mesh = channelGeometry(tile,altitude)
  const { position, flow } = mesh.attributes
  const sample = dx => {
    const k = Array.from({length:position.count},(_,k)=>k)
      .find(k=>position.getX(k)===x+dx && position.getZ(k)===z && flow.getW(k)>=0)
    expect(k).toBeDefined()
    const d = flow.getZ(k)
    expect(d).toBeCloseTo(signedInland(x+dx,z),5)
    expect(position.getY(k)).toBeCloseTo(altitude(x+dx,z)+d,4)
    expect(contactHeight(x+dx,z)).toBeCloseTo(altitude(x+dx,z)+Math.max(0,d),4)
    return d
  }
  const wet = sample(12), dry = sample(16)
  expect(wet).toBeGreaterThan(0)
  expect(dry).toBeLessThan(0)
  const edge = 12+4*wet/(wet-dry)
  expect(edge).toBeGreaterThan(13)
  expect(Math.abs(signedInland(x+edge,z))).toBeLessThan(.003)
  expect(inland(x+16,z)).toBe(0)
  // On the finer grid both ends of this crossing are under 5 cm.
  // The water mesh still needs the edge shared with the next dry vertex.
  const fine = patch(x,z,32)
  const shallow = channelGeometry(fine,altitude)
  const vertices = shallow.attributes.position
  const indices = shallow.index.array
  let crossing = false
  for (let i=0; i<indices.length; i+=3) {
    const edge = [...indices.slice(i,i+3)].filter(k=>vertices.getZ(k)===z).map(k=>vertices.getX(k)-x)
    if (edge.includes(14) && edge.includes(16)) crossing = true
  }
  expect(crossing).toBe(true)
  shallow.dispose()
  fine.dispose()
  mesh.dispose()
  tile.dispose()
})

it('keeps the freshwater index conservative at seams and the chart free of habitat data', async () => {
  const chart = new Region(true)
  chart.put(0,0,gunzipSync(await readFile('public/worldsim/0-0.bin')))
  expect(chart.habitat.byteLength).toBe(0)
  expect(chart.head[4422]).toBe(region.head[4422])
  expect(chart.water[4422]).toBe(region.water[4422])
  let checked = 0
  for (let z=-22000; z<=22000; z+=160) for (let x=-22000; x<=22000; x+=160) {
    const code = region.water[(z/20+1100)*2201+x/20+1100]
    if (!code || code===255) continue
    if (!region.hasFreshwater(x-64,z-64,32,0)) throw Error('Missing wet neighbour at '+x+','+z)
    checked++
  }
  expect(checked).toBeGreaterThan(50)
  expect(region.hasFreshwater(23000,0,128,0)).toBe(false)
})

it('does not wrap coast halo or water lookups across region boundaries', async () => {
  const { signedInland, elevation, runoff } = await import('../src/worldsim')
  const synthetic = new Region(true)
  // Put coast (255) on the west edge of row 10 (x=0, z=80); east edge of row 9 must stay 0.
  synthetic.water[80 * 2201 + 0] = 255
  synthetic.indexWater()
  expect(synthetic.nearTide(-22000, -22000 + 80 * 20)).toBe(2)
  expect(synthetic.nearTide(21999, -22000 + 72 * 20)).toBe(0)
  expect(synthetic.nearTide(-23000, 0)).toBe(0)
  expect(synthetic.nearTide(23000, 0)).toBe(0)
  expect(Number.isFinite(signedInland(-21999, -21999, synthetic))).toBe(true)
  expect(Number.isFinite(signedInland(21999, 21999, synthetic))).toBe(true)
  expect(Number.isFinite(elevation(synthetic, 22000, 22000))).toBe(true)
  expect(runoff(22000, 0, true)).toBeUndefined()
  // Channel on west edge of row 5 must not bleed into east edge of row 4 via channelRow wrap.
  synthetic.water[5 * 2201 + 0] = 235
  synthetic.water[5 * 2201 + 1] = 235
  synthetic.water[4 * 2201 + 2200] = 235
  const east = signedInland(21995, -22000 + 4 * 20 + 10, synthetic)
  const control = new Region(true)
  control.water[4 * 2201 + 2200] = 235
  expect(east).toBeCloseTo(signedInland(21995, -22000 + 4 * 20 + 10, control), 6)
})
