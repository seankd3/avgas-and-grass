import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { createTerrainFields } from '../src/env/fields'
import { ecology, loadRegion, region } from '../src/worldsim'
import { ice } from '../src/land'

it('keeps analytic materials texture-free and aligns both survey maps with ecology and ice', async () => {
  expect(createTerrainFields()).toBeUndefined()
  const plane = async name => gunzipSync(await readFile('public/worldsim/'+name+'.bin'))
  await loadRegion((j,i)=>plane(j+'-'+i),plane('surface'))
  const { hydro, surface, dispose } = createTerrainFields()
  let disposed = 0
  for (const texture of [hydro,surface]) {
    expect(texture.image.width).toBe(1101)
    expect(texture.image.height).toBe(1101)
    expect(texture.flipY).toBe(false)
    expect(texture.generateMipmaps).toBe(true)
    texture.addEventListener('dispose', () => disposed++)
  }
  const h = hydro.image.data, s = surface.image.data
  const maxima = Array(8).fill(0)
  for (let j=0; j<=1100; j+=11) for(let i=0; i<=1100; i+=11) {
    const k = 4*(j*1101+i), x = i*40-22000, z = j*40-22000
    const site = ecology(x,z)
    if (Math.abs(h[k+1]/255-site.moisture) > .002 || Math.abs(h[k+2]/255-site.soil) > .002 ||
      Math.abs(s[k+2]/255-site.scree) > .002 ||
      Math.abs(s[k+3]/255-Math.max(0,1-site.burnAge/42)) > .002 ||
      h[k] < Math.round((region.flow[(j*2201+i)*2]>>>3)*255/31))
      throw Error('Survey misalignment at '+x+','+z)
    for (let c=0;c<4;c++) {
      maxima[c]=Math.max(maxima[c],h[k+c])
      maxima[c+4]=Math.max(maxima[c+4],s[k+c])
    }
  }
  expect(Math.min(...maxima)).toBeGreaterThan(60)
  expect(ice(8700,-13200)).toBeGreaterThan(.9)
  expect(s[4*(220*1101+768)+1]).toBeGreaterThan(240)
  dispose()
  expect(disposed).toBe(2)
})
