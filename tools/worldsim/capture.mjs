import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { buildWorldUrl } from '../capture/eye.mjs'

const views = {
  home: [505,457.2,650, 25,4,-980],
  glacier: [8380,1510,-11025, 8790,965,-13400],
  outwash: [9020,625,-6680, 8750,35,-8110],
  east: [21500,570,5330, 24500,335,4690],
  gulf: [-2350,810,21850, -600,250,25900],
}
const dir = process.env.OUT ?? 'artifacts/flight'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  args: ['--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface',
    '--enable-gpu','--ignore-gpu-blocklist'],
})
const reports = []
try {
  for (const mode of process.argv.slice(2)) {
    const sim = mode === 'sim'
    const page = await browser.newPage({viewport:{width:1920,height:1080}, colorScheme:'dark'})
    const errors = []
    const workers = []
    page.on('worker', w => workers.push(w))
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
    // Keep the menu simulation paused but let tiles stream and render at full
    // resolution. Only the Playwright response is instrumented.
    await page.route('**/src/main.ts*', async route => {
      const response = await route.fetch()
      const source = await response.text()
      assert(source.includes('freeze && frozen'))
      const body = source.replace('freeze && frozen','false && frozen')
        .replace('world.update(camera,', 'window.survey?.(camera); window.surveyRenderer=renderer; world.update(camera,')
        .replace('live?.afterRender()', `window.surveyFrames?.push([now,performance.now()-frameStart,gpuMs,renderer.info.render.calls]); live?.afterRender()`)
      await route.fulfill({response,body})
    })
    const start = Date.now()
    const base = process.env.BASE_URL ?? ('http://localhost:' + (sim ? 5392 : 5391) + '/')
    await page.goto(buildWorldUrl(base, sim ? 'sim' : 'analytic'),{timeout:180000})
    await page.waitForFunction(() => !!window.__gg && window.surveyRenderer?.info.programs.length > 0, null, {timeout:180000})
    const startup = Date.now()-start
    await page.addStyleTag({content:'body > :not(#view){ display:none!important }'})
    const info = await page.evaluate(async () => {
      const gl = document.querySelector('#view').getContext('webgl2')
      if (!gl || gl.isContextLost()) throw Error('WebGL context lost during survey load')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const moduleUrl = path => performance.getEntriesByType('resource').find(entry =>
        new URL(entry.name).pathname === path)?.name ?? path
      const sim = await import(moduleUrl('/src/worldsim.ts'))
      await sim.worldReady
      const {altitude} = await import(moduleUrl('/src/land.ts'))
      let checksum = 0
      const costs = []
      for (let pass=0;pass<5;pass++) {
        const start = performance.now()
        for (let i=0; i<100000; i++)
          checksum += altitude((i*127)%42000-21000,(i*83)%42000-21000)
        costs.push(performance.now()-start)
      }
      const fields = window.surveyRenderer.info.programs.some(p =>
        p.getUniforms().map.hydro && p.getUniforms().map.surface)
      return {renderer:gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), loaded:!!sim.region, fields, costs, checksum}
    })
    for (const worker of workers) {
      if (!/tiles.worker|stands.worker/.test(worker.url())) continue
      const state = await worker.evaluate(async () => {
        const url = performance.getEntriesByType('resource').find(entry =>
          new URL(entry.name).pathname === '/src/worldsim.ts')?.name
        const sim = await import(url ?? '/src/worldsim.ts')
        await sim.worldReady
        return {name: self.name, loaded: !!sim.region}
      })
      console.log(worker.url(),state)
      if (worker.url().includes('tiles.worker')) assert.equal(state.loaded,sim)
    }
    console.log(mode,startup,info)
    assert.equal(info.loaded,sim)
    assert.equal(info.fields,sim,'Expected both terrain survey samplers in simulated mode only')
    assert.match(info.renderer,/NVIDIA/)
    for (const [name,view] of Object.entries(views)) {
      if (process.env.VIEWS && !process.env.VIEWS.split(',').includes(name)) continue
      await page.evaluate(view => {
        window.survey = camera => {
          camera.clearViewOffset()
          camera.fov = 55
          camera.position.set(...view.slice(0,3))
          camera.lookAt(...view.slice(3))
          camera.updateProjectionMatrix()
        }
        window.surveyFrames = []
      },view)
      await page.waitForFunction(() => window.surveyFrames.length > 125,null,{timeout:120000})
      for (const [width,height] of process.env.SINGLE ? [[1920,1080]] : [[1920,1080],[1832,1145]]) {
        await page.setViewportSize({width,height})
        await page.evaluate(() => { window.surveyFrames = [] })
        await page.waitForFunction(() => window.surveyFrames.length > 70,null,{timeout:120000})
        const frames = await page.evaluate(() => {
          if (window.surveyRenderer.getContext().isContextLost()) throw Error('Lost WebGL context')
          return window.surveyFrames.slice(-60)
        })
        const path = dir+'/'+name+'-'+mode+'-'+width
        await page.screenshot({path:path+'.png'})
        await writeFile(path+'.json',JSON.stringify({startup,info,view,frames,errors}))
        const values = i => frames.map(row=>row[i]).sort((a,b)=>a-b)
        console.log(path, 'fps',59000/(frames.at(-1)[0]-frames[0][0]),'cpu95',values(1)[56],'gpu50',values(2)[30],'calls',values(3)[30])
      }
    }
    reports.push(errors)
    if (errors.length) console.warn(mode,errors)
    await page.close()
  }
  if (reports.length === 2) assert.deepEqual(reports[1],reports[0])
} finally {
  await browser.close()
}
