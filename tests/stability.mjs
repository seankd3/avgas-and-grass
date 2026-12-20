// Read back the game's actual WebGPU surface. Screenshots of a compositor
// without a display surface may be blank. The readback stalls the GPU, so
// these samples are for detecting flashes only, never for measuring FPS.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { waitForScene } from '../tools/capture/readiness.mjs'
import { stageView, VIEWS } from '../tools/capture/scorecard.mjs'
import { launch, root } from './webgpu.mjs'

// More pixels resolve finer ripples and thinner cloud edges. Replay the
// same camera and time steps at the XPS's actual CSS size and pixel ratio.
const xps = process.argv.includes('--xps')
const output = xps ? 'artifacts/stability-3456' : 'artifacts'
const browser = await launch()
try {
  const page = await browser.newPage({
    viewport: xps ? { width: 2160, height: 1350 } : { width: 1280, height: 800 },
    deviceScaleFactor: xps ? 1.6 : 1,
    colorScheme: 'dark',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  // Check all three consumers, including the chart which terminates after
  // posting its first image. A page-only resource list misses worker fetches.
  const surveyRequests = []
  page.context().on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/worldsim/')) surveyRequests.push(path)
  })
  await page.addInitScript(() => {
    if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return
    const readers = window.surveyReaders = { maps: new Set(), replies: 0, chart: false }
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (job, ...rest) {
      if (job?.survey instanceof SharedArrayBuffer) {
        readers.maps.add(job.survey)
        this.addEventListener('message', ({ data }) => {
          readers.replies++
          if (job.chartOnly) readers.chart = data.sheet?.width > 0 && data.water?.width > 0
        }, { once: true })
      }
      return send.call(this, job, ...rest)
    }
  })
  // Compile the river while diffuse and normal still share one placeholder.
  // On a warm cache the bug can be masked by both images arriving early.
  let release
  const decode = new Promise(resolve => { release = resolve })
  await page.route('**/textures/water/*.webp', async route => {
    await decode
    await route.continue()
  })
  await page.goto(root.href, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 100000 })
  // Loading scenery on the title screen must not run the simulation,
  // submit another image, or count as a new rendered frame.
  const title = () => {
    const { renderer, world, ready, plane } = window.__gg
    return {
      pending: world.pendingScenery(),
      frozen: [renderer.info.render.calls, renderer.info.render.drawCalls, ready().frames, world.weather.time, plane.x, plane.y, plane.z],
    }
  }
  const boot = await page.evaluate(title)
  await page.waitForFunction(() => window.__gg.world.pendingScenery() === 0, undefined, { timeout: 60000 })
  const apron = await page.evaluate(title)
  console.log('Title scenery jobs', boot.pending, 'to', apron.pending)
  assert.ok(apron.frozen[1] > 0, 'A skipped frame erased the draw counters')
  assert.deepEqual(apron.frozen, boot.frozen, 'Loading scenery changed the frozen title screen')
  if (await page.evaluate(() => !!window.surveyReaders && window.__gg.ready().surveyLoaded)) {
    await page.waitForFunction(() => window.surveyReaders.replies >= 3)
    const survey = await page.evaluate(() => {
      const { maps, replies, chart } = window.surveyReaders
      return { maps: maps.size, replies, chart }
    })
    console.log('Shared survey', survey, 'requests', surveyRequests.length)
    assert.deepEqual(survey, { maps: 1, replies: 3, chart: true })
    assert.ok(surveyRequests.length > 0)
    assert.equal(surveyRequests.length, new Set(surveyRequests).size, 'A worker fetched another copy of the map')
  }
  await page.evaluate(() => {
    const game = window.__gg
    game.launch(0, false, 'running')
    // The chase camera grazes a spruce here. Bending an instanced branch
    // by its world altitude used to stretch it across the entire frame.
    let pose
    window.sampleIndex = 0
    game.stage.lock({
      mode: 'flight', cockpit: false, preset: 'clear', hour: 14, gaze: [0.3, 0.27, 80], fixedDt: 1 / 60,
      holdPlane(plane) {
        Object.assign(plane, {
          x: 70, y: 22, z: -256, heading: 0, pitch: -14 * Math.PI / 180, roll: 0,
          speed: 69 * 0.514444, vy: 0, ground: false, crash: false,
        })
        game.world.weather.time = 40 + window.sampleIndex / 60
      },
      afterCamera(camera) {
        if (!pose) pose = camera.clone()
        camera.position.copy(pose.position)
        camera.quaternion.copy(pose.quaternion)
        camera.updateMatrixWorld()
      },
    })
  })
  await waitForScene(page, { warmup: 24 })
  async function sampleSurface(options) {
    const { renderer } = window.__gg
    const { device } = renderer.backend
    const { frames, region } = typeof options === 'number' ? { frames: options } : options
    const { width: w, height: h } = renderer.domElement
    const [left, top, right, bottom] = region ?? [0, 0, 1, 1]
    const origin = [Math.floor(left * w), Math.floor(top * h)]
    const width = Math.floor(right * w) - origin[0], height = Math.floor(bottom * h) - origin[1]
    const surface = renderer.domElement.getContext('webgpu')
    const bytesPerRow = Math.ceil(width * 4 / 256) * 256
    const read = device.createBuffer({
      size: bytesPerRow * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const count = width * height
    const previous = new Uint8Array(count)
    const earlier = new Uint8Array(count)
    const rows = []
    // This limit covers the CPU reads of the whole sequence too.
    const deadline = performance.now() + (count > 2_000_000 ? 120000 : 30000)
    try {
      while (rows.length < frames) {
        // Mapping can take multiple frames. Only read a texture produced
        // in this callback, never a new, unwritten swapchain texture.
        const calls = renderer.info.render.calls
        await new Promise(requestAnimationFrame)
        if (performance.now() > deadline) throw Error('No new frame during stability test')
        if (renderer.info.render.calls === calls) continue
        // A readback can span several callbacks. Advance the propeller
        // one exposure per sample regardless of the speed of the host.
        if (window.propView) window.propView.fixedDt = 0
        const image = surface.getCurrentTexture()
        const blueFirst = image.format.startsWith('bgra')
        const encoder = device.createCommandEncoder()
        encoder.copyTextureToBuffer({ texture: image, origin }, { buffer: read, bytesPerRow }, [width, height])
        device.queue.submit([encoder.finish()])
        await read.mapAsync(GPUMapMode.READ)
        const data = new Uint8Array(read.getMappedRange())
        let sum = 0, squares = 0, changed = 0, flash = 0, shimmer = 0, violet = 0
        for (let y = 0, i = 0; y < height; y++) {
          for (let x = 0, p = y * bytesPerRow; x < width; x++, i++, p += 4) {
            const r = data[p + (blueFirst ? 2 : 0)], g = data[p + 1], b = data[p + (blueFirst ? 0 : 2)]
            const luma = (54 * r + 183 * g + 19 * b + 128) >> 8
            if (b > g + 22 && r > g + 5) violet++
            sum += luma
            squares += luma * luma
            const delta = luma - previous[i]
            const before = earlier[i] - previous[i]
            if (rows.length && Math.abs(delta) > 25) changed++
            // Count pixels that went bright then dark (or the reverse).
            if (rows.length > 1 && ((delta > 12 && before > 12) || (delta < -12 && before < -12))) shimmer++
            if (rows.length > 1 && ((delta > 48 && before > 48) || (delta < -48 && before < -48))) flash++
            earlier[i] = previous[i]
            previous[i] = luma
          }
        }
        read.unmap()
        const mean = sum / count
        rows.push({ mean, contrast: Math.sqrt(squares / count - mean * mean), changed, flash, shimmer, violet })
        window.sampleIndex++
        if (window.propView) window.propView.fixedDt = 1 / 60
      }
    } finally {
      read.destroy()
    }
    return { width, height, rows }
  }
  const samples = await page.evaluate(sampleSurface, 16)
  // Repeat the same gust phase under the same light. A calm day should
  // move small shoots without swinging the entire crown at storm speed.
  await page.evaluate(() => {
    window.sampleIndex = 0
    window.__gg.world.weather.set({ wx: 7, wz: 3.5, gust: 4 }, 0)
  })
  await waitForScene(page, { warmup: 8 })
  const windy = await page.evaluate(sampleSurface, 16)
  release()
  await mkdir(output, { recursive: true })
  await writeFile(`${output}/stability.json`, JSON.stringify({ ...samples, windy, errors }, null, 2))
  assert.deepEqual(errors, [])
  const { rows, width, height } = samples
  assert.deepEqual([width, height], xps ? [3456, 2160] : [1280, 800], 'Unexpected WebGPU surface size')
  const peak = key => Math.max(...rows.map(row => row[key]))
  const low = key => Math.min(...rows.map(row => row[key]))
  assert.ok(low('contrast') > 12 && low('mean') > 10 && peak('mean') < 225, 'Empty or washed-out frames')
  assert.ok(peak('mean') - low('mean') < 2, 'Sudden exposure change in a static view')
  const windyPeak = key => Math.max(...windy.rows.map(row => row[key]))
  for (const measure of [peak, windyPeak]) {
    assert.ok(measure('changed') < width * height * 0.06, 'Large object swept across the camera')
    assert.ok(measure('flash') < width * height * 0.008, 'Repeated flashes across the camera')
  }
  console.log('Spruce wind samples', { width, height, changes: peak('changed'), reversals: peak('flash'),
    gustChanges: windyPeak('changed'), gustReversals: windyPeak('flash') })
  assert.ok(peak('changed') < windyPeak('changed') * 0.5, 'Calm trees are moving as much as in a gust')

  // Fly high enough that the worker has to add brush to existing ground
  // tiles on descent. Track the actual transferred positions without
  // holding onto the arrays after plots disappear.
  await page.evaluate(() => {
    const generated = window.brushPositions = new WeakSet()
    const workers = new WeakSet()
    const post = Worker.prototype.postMessage
    window.restorePost = () => { Worker.prototype.postMessage = post }
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.detail === 'brush' && !workers.has(this)) {
        workers.add(this)
        this.addEventListener('message', ({ data }) => {
          if (data?.brush && !data.land) {
            const positions = data.brush.attributes.find(([name]) => name === 'position')
            generated.add(positions[1])
          }
        })
      }
      return post.call(this, message, ...args)
    }
    window.__gg.stage.lock({
      mode: 'flight', cockpit: false, hour: 7, preset: 'clear', gaze: [0, 0, 84], fixedDt: 1 / 60,
      holdPlane(p) { Object.assign(p, { x: 108, y: 505, z: -1727, pitch: 0, heading: 0 }) },
    })
  })
  await waitForScene(page, { warmup: 8 })

  // Relocating also streams new stands into existing buffers.
  await page.evaluate(() => {
    const game = window.__gg
    game.stage.lock({
      mode: 'flight', cockpit: false, hour: 7, preset: 'clear', gaze: [0, 0, 84], fixedDt: 1 / 60,
      holdPlane(p) {
        Object.assign(p, { x: 108, y: 45, z: -1727, pitch: -Math.PI / 60, heading: -Math.PI / 180 })
      },
    })
  })
  await waitForScene(page, { warmup: 8 })
  const plots = await page.evaluate(() => {
    window.restorePost()
    const point = window.__gg.camera.position.clone()
    let batches = 0, vertices = 0
    window.__gg.scene.traverseVisible(mesh => {
      if (mesh.name !== 'Ground cover plot') return
      const { attributes, boundingSphere } = mesh.geometry
      if (!window.brushPositions.has(attributes.position.array)) return
      if (!mesh.frustumCulled || !boundingSphere) throw Error('Missing brush bounds')
      for (let i = 0; i < attributes.position.count; ++i) {
        point.fromBufferAttribute(attributes.position, i)
        if (point.distanceTo(boundingSphere.center) > boundingSphere.radius + 1e-5) {
          throw Error('Brush outside draw bounds')
        }
      }
      batches++
      vertices += attributes.position.count
    })
    return { batches, vertices }
  })
  assert.ok(plots.vertices > 0, 'No ground cover transferred on descent')
  console.log('Ground cover on descent', plots)
  const stands = await page.evaluate(async () => {
    const { renderer, scene, stage } = window.__gg
    const drawn = new Set()
    const previous = new Map()
    scene.traverseVisible(mesh => {
      if (mesh.name !== 'Streamed tree stand') return
      previous.set(mesh, mesh.onAfterRender)
      mesh.onAfterRender = function (...args) {
        previous.get(mesh).apply(this, args)
        drawn.add(mesh)
      }
    })
    try {
      await stage.waitFrames(8)
    } finally {
      for (const [mesh, callback] of previous) mesh.onAfterRender = callback
    }
    // Compare live instances only. Capacity beyond mesh.count is unused.
    let trees = 0, stale = 0
    for (const mesh of drawn) {
      const mismatch = new Set()
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor]) {
        const bytes = mesh.count * attr.itemSize * attr.array.BYTES_PER_ELEMENT
        const gpu = new Float32Array(await renderer.getArrayBufferAsync(attr, null, 0, bytes))
        for (let i = 0; i < mesh.count * attr.itemSize; i++) {
          if (gpu[i] !== attr.array[i]) mismatch.add(Math.floor(i / attr.itemSize))
        }
      }
      trees += mesh.count
      stale += mismatch.size
    }
    return { batches: drawn.size, trees, stale }
  })
  await writeFile(`${output}/stands.json`, JSON.stringify(stands))
  console.log('Streamed stands', stands)
  assert.ok(stands.trees > 0, 'No streamed trees drawn')
  assert.equal(stands.stale, 0, 'Visible trees differ from the collision and shadow data')

  // Look across a gravel bank in daylight. A normal texture used as
  // albedo paints a large purple stripe across the middle of this view.
  await page.evaluate(() => {
    window.__gg.stage.lock({
      mode: 'flight', cockpit: false, hour: 38, preset: 'clear', gaze: [0, 0, 80], fixedDt: 1 / 60,
      holdPlane(p) { Object.assign(p, { x: 124, y: 11.54, z: -1924, pitch: 0, heading: 0, roll: 0 }) },
      afterCamera(c) {
        c.position.set(130, 1.54, -1966)
        c.rotation.set(-0.43, -0.65, 0, 'YXZ')
        c.updateMatrixWorld()
      },
    })
  })
  await page.waitForFunction(() => {
    let decoded = false
    window.__gg.scene.traverseVisible(o => {
      if (o.material?.userData?.uniforms?.pebblesReady?.value) decoded = true
    })
    return decoded
  })
  await waitForScene(page, { warmup: 20 })
  const shore = await page.evaluate(sampleSurface, 3)
  const violet = Math.max(...shore.rows.map(r => r.violet))
  console.log('Riverbank samples', { violet, pixels: shore.width * shore.height })
  assert.ok(shore.rows.every(r => r.contrast > 12 && r.mean > 10), 'Empty riverbank')
  assert.ok(violet < shore.width * shore.height * 0.005, 'Normal map visible along the shoreline')

  // Low across the rapids, the reflected bank used to sparkle at every
  // crest. Advance the water one frame per read, independent of GPU stalls.
  await page.evaluate(() => {
    const { stage, world } = window.__gg
    window.sampleIndex = 0
    stage.lock({
      mode: 'flight', cockpit: false, hour: 38, preset: 'clear', gaze: [0, 0.01, 84], fixedDt: 1 / 60,
      holdPlane(p) {
        Object.assign(p, { x: 149, y: 16.5, z: -1908, heading: 0, roll: 0, pitch: 0, speed: 30, vy: 0, crash: false, ground: false })
        world.weather.time = 40 + window.sampleIndex / 60
      },
      afterCamera(c) {
        c.position.set(155, 6.5, -1920)
        c.rotation.set(-0.07, 0.13, 0, 'YXZ')
        c.updateMatrixWorld()
      },
    })
  })
  await waitForScene(page, { warmup: 24 })
  const rapids = await page.evaluate(sampleSurface, 8)
  await writeFile(`${output}/rapids.json`, JSON.stringify(rapids))
  assert.deepEqual([rapids.width, rapids.height], [width, height], 'Water replay changed resolution')
  const crossings = rapids.rows.slice(2)
  const shimmer = crossings.reduce((n, row) => n + row.shimmer, 0) / crossings.length
  const flowing = Math.min(...crossings.map(row => row.changed))
  console.log('River reflections', { shimmer, flowing, pixels: rapids.width * rapids.height })
  assert.ok(crossings.every(r => r.contrast > 12 && r.mean > 10), 'Empty rapids')
  assert.ok(flowing > rapids.width * rapids.height * 0.00005, 'Water stopped moving')
  assert.ok(shimmer < rapids.width * rapids.height * 0.00044, 'Rapidly reversing river reflections')

  // Stand on the shaded side of a granite block. Read both images from
  // the same pose, changing only the ground-cover shadow casters.
  await page.evaluate(() => {
    const { stage, world } = window.__gg
    stage.lock({
      mode: 'flight', cockpit: false, hour: 39.2, preset: 'clear', gaze: [0, 0, 80], fixedDt: 1 / 60,
      holdPlane(p) {
        Object.assign(p, { x: 42, y: 19, z: -1934, heading: 0, pitch: 0, roll: 0 })
        world.weather.time = 40
      },
      afterCamera(c) {
        c.position.set(48, 9, -1946)
        c.rotation.set(-0.4, 1.94, 0, 'YXZ')
        c.updateMatrixWorld()
      },
    })
  })
  await waitForScene(page, { warmup: 18 })
  const shadow = await page.evaluate(sampleSurface, 2)
  const cast = async enabled => page.evaluate(async enabled => {
    const { scene, stage, world } = window.__gg
    scene.traverseVisible(o => {
      if (o.name === 'Ground cover plot') o.castShadow = enabled
    })
    world.weather.sun.shadow.needsUpdate = true
    await stage.waitFrames(4)
  }, enabled)
  await cast(false)
  const exposed = await page.evaluate(sampleSurface, 2)
  await cast(true)
  const darkening = exposed.rows.at(-1).mean - shadow.rows.at(-1).mean
  console.log('Light blocked by ground cover', darkening)
  assert.ok(darkening > 0.5, 'Solid ground cover failed to cast shadows')

  // Inside the rain preset's 260–1960 m stratus layer a ray looking up
  // should lose almost all sky radiance, even far from the valley mist.
  await page.evaluate(() => {
    const { stage } = window.__gg
    stage.lock({
      mode: 'flight', cockpit: true, hour: 14, preset: 'rain', gaze: [0, 0, 84], fixedDt: 1 / 60,
      holdPlane(p) { Object.assign(p, { x: 108, y: 820, z: -1727, pitch: Math.PI / 6, heading: 0 }) },
    })
  })
  await waitForScene(page, { warmup: 24 })
  const cloud = await page.evaluate(async () => {
    const { renderer, world } = window.__gg
    const target = world.clouds.volumetric.skyTexture.renderTarget
    const row = await renderer.readRenderTargetPixelsAsync(target, Math.floor(target.width / 2) - 16, Math.floor(target.height / 2), 32, 1)
    // Alpha is transmitted light in RGBA16F. 0x2800 represents 1/32.
    const raw = new Uint16Array(row.buffer, row.byteOffset, 32 * 4)
    let opaque = 0, lit = 0
    for (let i = 0; i < raw.length; i += 4) {
      if (raw[i + 3] < 0x2800) opaque++
      if (raw[i + 1] > 0 && raw[i + 1] < 0x7c00) lit++
    }
    return { opaque, lit }
  })
  console.log('Midday stratus samples', cloud)
  assert.ok(cloud.opaque >= 30 && cloud.lit >= 30, 'The overcast layer disappeared or rendered black')

  // Load two disjoint sets of tiles twice. Vertex counts can stay flat
  // while the renderer keeps a binding and the retired arrays for every
  // old draw. Count the live GPU resources after the same return flight.
  async function returnToLake() {
    await stageView(page, VIEWS['D-divide'], 12)
    await stageView(page, VIEWS['L-lake'], 12)
    return page.evaluate(async () => {
      const { renderer } = window.__gg
      await renderer.backend.device.queue.onSubmittedWorkDone()
      return renderer.info.memory.uniformBuffers
    })
  }
  const first = await returnToLake()
  const second = await returnToLake()
  console.log('Live uniform buffers after each return to the lake', first, second)
  // Allow small variations in visible stands and shadow casters.
  assert.ok(first > 0 && second > 0 && second <= first * 1.05, 'Scenery draws accumulated on the return flight')

  // A cloud crossing a ridge 9 km away used to blink with each
  // depth bin. Move by less than a centimetre per actual readback.
  await page.evaluate(() => {
    const { plane, stage, world } = window.__gg
    window.sampleIndex = 0
    stage.lock({
      mode: 'flight', preset: 'clear', hour: 38, cockpit: false, gaze: [0, 0.01, 84], fixedDt: 1 / 60,
      holdPlane() {
        Object.assign(plane, {
          x: 54, y: 18, z: -2008 - 0.008 * window.sampleIndex,
          heading: 0, pitch: 0, bank: 0, speed: 30, vy: 0, crash: false, ground: false,
        })
        world.weather.time = 40 + window.sampleIndex / 60
      },
      afterCamera(camera) {
        camera.position.set(60, 8, -2020 - 0.008 * window.sampleIndex)
        camera.rotation.set(-0.066, -0.315, 0, 'YXZ')
        camera.updateMatrixWorld()
      },
    })
  })
  await waitForScene(page, { warmup: 32 })
  const ridge = await page.evaluate(sampleSurface, { frames: 8, region: [0.4, 0.2, 0.6, 0.3] })
  await writeFile(`${output}/ridge.json`, JSON.stringify(ridge))
  const blink = Math.max(...ridge.rows.map(row => row.shimmer))
  console.log('Ridge cloud', { blink, pixels: ridge.width * ridge.height })
  assert.ok(ridge.rows.every(row => row.mean > 15 && row.contrast > 5), 'Empty ridge view')
  assert.ok(blink < ridge.width * ridge.height * 0.001, 'Distant cloud flashes on the ridge')

  // Hold the engine at idle. The old sharp sectors in the blur disc
  // repeatedly flashed over the entire cowling in this walkaround view.
  await page.evaluate(() => {
    const g = window.__gg
    g.launch(0, false, 'running')
    const { plane, aircraftModel, systems, world } = g
    const { x, y, z, heading, pitch } = plane
    const hub = aircraftModel.root.getObjectByName('Propeller blades').parent
    hub.rotation.z = 0.8
    window.sampleIndex = 0
    window.propView = {
      mode: 'flight', cockpit: false, hour: 38, preset: 'clear', gaze: [0, 0.01, 84], fixedDt: 0,
      holdPlane(p) {
        systems.read.rpm = 650
        systems.read.running = true
        Object.assign(p, { x, y, z, heading, pitch, bank: 0, speed: 0, ground: true, crash: false })
        world.weather.time = 40
      },
      afterCamera(camera) {
        const root = aircraftModel.root
        const target = hub.position.clone().applyQuaternion(root.quaternion).add(root.position)
        camera.position.copy(target)
        camera.position.x -= 1.55
        camera.position.y += 0.57
        camera.position.z -= 3
        camera.lookAt(target)
        camera.updateMatrixWorld()
      },
    }
    g.stage.lock(window.propView)
  })
  await waitForScene(page, { warmup: 30 })
  const prop = await page.evaluate(sampleSurface, 10)
  await writeFile(`${output}/propeller.json`, JSON.stringify(prop))
  const idle = prop.rows.slice(2)
  const flashes = Math.max(...idle.map(row => row.shimmer))
  console.log('Propeller at idle', { flashes, pixels: prop.width * prop.height })
  assert.ok(idle.every(row => row.contrast > 20 && row.mean > 15), 'Empty propeller view')
  assert.ok(idle.some(row => row.changed > 0), 'Idle view stayed frozen')
  assert.ok(flashes < prop.width * prop.height * 0.00065, 'Propeller flashes at idle')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
