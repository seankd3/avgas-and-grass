// Executed inside the analytic page after the workers have drained.
// Keep vegetation, time of day, materials, camera and render targets paired.
// Rebuild only the terrain and water geometry of resident, visible patches.
export async function pairTerrain() {
  const scene = window.surveyScene
  const imported = path => import(performance.getEntriesByType('resource')
    .find(r=>new URL(r.name).pathname===path)?.name ?? path)
  const { loadRegion, region } = await imported('/src/worldsim.ts')
  if (region) throw Error('Start the paired survey on analytic terrain')
  const { patch, cells } = await imported('/src/env/patch.ts')
  const { channelGeometry } = await imported('/src/env/water/channel.ts')
  const { connectCrests } = await imported('/src/env/alpine/crest.ts')
  const { altitude } = await imported('/src/land.ts')
  await loadRegion(async (r,c) => {
    const data = await fetch('/worldsim/'+r+'-'+c+'.bin')
    const stream = data.body.pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  })
  const terrain = scene.children.filter(o=>o.visible && o.isMesh && o.geometry.hasAttribute('biome'))
  const water = o => o.children.find(c=>c.isMesh && c.geometry.hasAttribute('flow'))
  const example = terrain.map(water).find(Boolean)
  if (!terrain.length || !example) throw Error('Missing terrain or channel meshes')
  let count = 0
  const patches = terrain.map(mesh=>{
    const a = mesh.geometry
    const p = a.getAttribute('position')
    const size = (p.getX(1)-p.getX(0))*cells
    const b = patch(p.getX(0),p.getZ(0),size)
    const wet = water(mesh)
    const wa = wet?.geometry
    const wb = channelGeometry(b,altitude)
    if (size<=1024) connectCrests(b,size)
    b.computeBoundingSphere()
    if (wb) wb.computeBoundingSphere()
    let child=wet
    if (!child && wb) {
      child=example.clone(false)
      child.onBeforeRender=example.onBeforeRender
      mesh.add(child)
    }
    if (wa!==undefined || wb!==undefined) count++
    return sim=>{
      mesh.geometry=sim?b:a
      if (child) {
        const geometry=sim?wb:wa
        child.visible=!!geometry
        if (geometry) child.geometry=geometry
      }
    }
  })
  window.setTerrain = sim=>patches.forEach(change=>change(sim))
  return {patches:patches.length,water:count}
}
