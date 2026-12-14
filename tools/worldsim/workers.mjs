// Reproduce the expensive parts of a stationary home stream on one CPU
// thread. Keep the actual worker kernels, including forest if integrated.
// Node thread time excludes contention from other builds and GPU readbacks.
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { build } from 'vite'

const entry = 'artifacts/worldsim-kernels'
await build({
  configFile:false, logLevel:'error',
  build:{
    outDir:entry, emptyOutDir:false, copyPublicDir:false,
    lib:{entry:'tools/worldsim/kernels.mjs',formats:['es'],fileName:()=> 'kernels.mjs'},
    rolldownOptions:{external:['three']},
  },
})
const api = {}
for (const mode of 'AB') api[mode] = await import('../../'+entry+'/kernels.mjs?'+mode)
await api.B.loadRegion(async (r,c)=>gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)))
const X=505, Z=650, Y=457.2
function time(fn) {
  const before = process.threadCpuUsage()
  const result = fn()
  const elapsed = process.threadCpuUsage(before)
  return {ms:(elapsed.user+elapsed.system)/1000,result}
}
function pass({altitude,patch,channelGeometry,plant,size,distantRoots}) {
  const tiles = []
  const height = Y-altitude(X,Z)
  // All children of split home-valley parents, across the four streamed LODs.
  function split(x,z,s) {
    const d = Math.hypot(Math.max(0,x-X,X-x-s),Math.max(0,z-Z,Z-z-s))
    if (Math.max(d,height/2)>1.28*s || s<=32) return
    for(const a of [x,x+s/2]) for(const b of [z,z+s/2]) {
      tiles.push([a,b,s/2])
      split(a,b,s/2)
    }
  }
  for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) split(i*4096,j*4096,4096)
  const patches = []
  const terrain = time(()=>{
    for(const tile of tiles) patches.push(patch(...tile))
    return patches.length
  })
  const water = time(()=>{
    let meshes=0,triangles=0
    for(const g of patches) {
      const w = channelGeometry(g,altitude)
      if (!w) continue
      meshes++
      triangles+=w.index.count/3
      w.dispose()
    }
    return {meshes,triangles}
  })
  for (const p of patches) p.dispose()
  const crowns = time(()=>{
    let count=0
    for(const [x,z,s] of tiles) if(s===1024) count+=distantRoots(x,z).roots.length/3
    return count
  })
  const plots = time(()=>{
    let trees=0
    for(let i=-9;i<=9;i++) for(let j=-9;j<=9;j++)
      if (i*i+j*j<=81) trees+=plant(Math.floor(X/size)+i,Math.floor(Z/size)+j).length
    return trees
  })
  return {terrain,water,crowns,plots}
}
for (const mode of 'AB') pass(api[mode])
for (const mode of 'ABBA'.repeat(3)) console.log(JSON.stringify({mode,...pass(api[mode])}))
