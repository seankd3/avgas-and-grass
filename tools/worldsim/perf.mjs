// Run against a dev build containing both worldsim and forest. Reproduce
// the original fixed 1500 ft survey, separating streaming from steady state.
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { buildWorldUrl } from '../capture/eye.mjs'
import { pairTerrain } from './pair.mjs'
import { instrumentScript } from '../perf/instrument.mjs'

const dir = process.env.OUT ?? 'artifacts/perf/worldsim'
await mkdir(dir,{recursive:true})
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
  args: ['--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface',
    '--enable-gpu','--ignore-gpu-blocklist','--enable-precise-memory-info'],
})
const frames = Number(process.env.FRAMES ?? 150)
const url = process.env.BASE_URL ?? 'http://127.0.0.1:5391/'
const paired = Number(process.env.PAIRED ?? 0)
const sequence = paired ? 'A' : process.env.ORDER ?? 'ABBA'
const percentile = (a,q=.5) => a.length ? +([...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*q)]).toFixed(3) : null
function summary(r) {
  return { n:r.cpuMs.length, intervals:r.frameIntervals.length, fps:percentile(r.frameIntervals.map(t=>1000/t)),
    throughput:1000*r.frameIntervals.length/r.frameIntervals.reduce((a,b)=>a+b,0),
    workerMs:Object.fromEntries(Object.entries(r.workerMs).map(([kind,a])=>[kind,{n:a.length,p50:percentile(a),p95:percentile(a,.95)}])),
    cpu:percentile(r.cpuMs), cpu95:percentile(r.cpuMs,.95), workerJobs:r.jobs,
    sceneUpdate:percentile(r.update), draws:percentile(r.calls), tris:percentile(r.tris),
    instances:percentile(r.instancedCalls), uploads:percentile(r.bufUploads), textures:percentile(r.texUploads),
    gpuN:r.totalGpuMs.length, gpu:percentile(r.totalGpuMs), maxGap:Math.max(...r.frameIntervals),
    gpuPass:Object.fromEntries(Object.entries(r.perPassGpuMs).map(([pass,v])=>[pass,percentile(v)])) }
}

try {
  for (const [idx,mode] of [...sequence].entries()) {
    const sim = mode === 'B'
    const page = await browser.newPage({viewport:{width:1832,height:1145}, colorScheme:'dark'})
    const errors = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
    await page.addInitScript({content:instrumentScript})
    await page.addInitScript(() => {
      window.jobs = {tiles:0,stands:0,pending:0}
      window.workerMs = {tiles:[],stands:[]}
      window.lastJob = 0
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (msg,...args) {
        if (msg?.id !== undefined && ('brush' in msg || 'j' in msg)) {
          const kind = 'brush' in msg ? 'tiles':'stands'
          window.jobs[kind]++
          window.lastJob = window.updates.length
          window.jobs.pending++
          if (!this.tracked) {
            this.tracked = true
            this.addEventListener('message', ({data}) => {
              window.jobs.pending--
              if (data.elapsed !== undefined) window.workerMs[kind].push(data.elapsed)
            })
          }
        }
        return post.call(this,msg,...args)
      }
      window.updates = []
      window.survey = (camera,renderer,scene) => {
        window.surveyScene = scene
        camera.clearViewOffset()
        camera.fov = 55
        camera.position.set(505,457.2,650)
        camera.lookAt(25,4,-980)
        camera.updateProjectionMatrix()
        if (window.inventory) return
        window.inventory = {}
        const render = renderer.renderBufferDirect
        renderer.renderBufferDirect = function (camera,scene,geometry,material,object,group) {
          const kind = geometry.hasAttribute('flow') ? 'water' : geometry.hasAttribute('biome') ? 'land'
            : object.isPoints ? 'points' : object.isInstancedMesh ? 'instances' : 'other'
          const item = window.inventory[kind] ??= {draws:0,instances:0}
          item.draws++
          item.instances += object.isInstancedMesh ? object.count : 0
          return render.call(this,camera,scene,geometry,material,object,group)
        }
      }
    })
    // Time the worker handler up to transfer, including any first-job
    // survey wait. Worker clocks are wall clocks and include descheduling.
    await page.route(/\/src\/env\/(tiles|stands)\.worker\.ts/,async route=>{
      const response = await route.fetch()
      const body = await response.text() + `
        const begins = new Map()
        const handle = self.onmessage, reply = self.postMessage.bind(self)
        self.onmessage = event => {
          begins.set(event.data.id,performance.now())
          return handle(event)
        }
        self.postMessage = (data,...args) => {
          data.elapsed = performance.now() - begins.get(data.id)
          begins.delete(data.id)
          reply(data,...args)
        }
      `
      await route.fulfill({response,body})
    })
    await page.route('**/src/main.ts*',async route=>{
      const response = await route.fetch()
      const source = await response.text()
      assert(source.includes('freeze && frozen') && source.includes('world.update(camera,'))
      const body = source.replace('freeze && frozen','false && frozen')
        .replace('world.update(camera,','window.survey(camera,renderer,scene); const beforeWorld = performance.now(); world.update(camera,')
        .replace('const heard =','window.updates.push(performance.now()-beforeWorld); const heard =')
      await route.fulfill({response,body})
    })
    const start = Date.now()
    await page.goto(buildWorldUrl(url, sim ? 'sim' : 'analytic'),{timeout:180000})
    await page.waitForFunction(()=>!!window.__gg,null,{timeout:180000,polling:250})
    const startup = Date.now()-start
    console.log(idx,mode,'loaded',startup)
    await page.addStyleTag({content:'body > :not(#view){ display:none!important }'})
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable',{timeDomain:'threadTicks'})
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const phases = ['stream','settled',...'ABBA'.repeat(paired)]
    for(const [step,phase] of phases.entries()){
      if (step>=2) {
        if (step===2) console.log('paired',await page.evaluate(pairTerrain))
        await page.evaluate(sim=>{
          window.setTerrain(sim)
          window.updates=[]
        },phase==='B')
        await page.waitForFunction(()=>window.updates.length>=8,null,{polling:100,timeout:120000})
      }
      if(phase==='settled'){
        // Require idle worker queues over consecutive game frames, including
        // applying responses. Do not add another RAF during a timing window.
        await page.waitForFunction(()=>window.jobs.pending===0 && window.updates.length-window.lastJob>=20,null,{polling:250,timeout:120000})
      }
      const before=await metrics()
      const raw = await page.evaluate(async ({phase,frames}) => {
        const jobs = {...window.jobs}
        window.inventory = {}
        window.updates = []
        window.lastJob = 0
        window.workerMs = {tiles:[],stands:[]}
        const deadline = performance.now()+180000
        window.__perf.start(phase)
        while(window.updates.length < frames) {
          if (performance.now() > deadline) throw Error('No progress from the renderer')
          await new Promise(resolve=>setTimeout(resolve,40))
        }
        const result = window.__perf.stop()
        return {...result,workerMs:window.workerMs,update:window.updates,inventory:window.inventory,
          jobs:{tiles:window.jobs.tiles-jobs.tiles,stands:window.jobs.stands-jobs.stands,pending:window.jobs.pending}}
      },{phase,frames:phase==='stream'?90:frames})
      const after=await metrics()
      assert(raw.cpuMs.length && raw.drawingBuffer.width, 'No WebGL frames, check for GPU context loss')
      raw.threadMs = 1000*(after.TaskDuration-before.TaskDuration)/raw.cpuMs.length
      const result = {startup,...summary(raw),threadMs:raw.threadMs, inventory:raw.inventory}
      const name = step>=2 ? 'pair-'+(step-2)+'-'+phase : idx+'-'+mode+'-'+phase
      console.log(name,JSON.stringify(result))
      await writeFile(`${dir}/${name}.json`,JSON.stringify({result,raw,errors}))
      assert.match(raw.rendererInfo,/NVIDIA/)
    }
    if(idx<2) await page.screenshot({path:`${dir}/${mode}.png`})
    await page.close()
  }
} finally {
  await browser.close()
}
