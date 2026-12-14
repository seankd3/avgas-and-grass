import { expect, it } from 'vitest'
import { altitude, bank, barren, worldBounds } from '../src/land'
import { exteriorTile, terrainPatch } from '../src/env/perimeter'
import { row } from '../src/env/patch'
import { distantRoots } from '../src/env/treeline'
import { plant } from '../src/env/plant'

it('continues all four edges without cliffs at the survey seam or a wall in the gulf', () => {
  expect(worldBounds).toEqual({minX:-22000,maxX:22000,minZ:-22000,maxZ:22000})
  for (const [dx,dz] of [[1,0],[-1,0],[0,-1],[0,1]]) {
    let high = 0, low = Infinity, ocean = 0, land = 0
    for (let t=-21000;t<=21000;t+=240) {
      const x=22000*dx+t*dz, z=22000*dz+t*dx
      const inside=altitude(x-dx*.01,z-dz*.01), outside=altitude(x+dx*.01,z+dz*.01)
      if (!(Math.abs(inside-outside)<.2)) throw Error('Discontinuous survey at '+x+','+z)
      for (let r=3500;r<14500;r+=256) {
        const u=x+dx*r,v=z+dz*r
        const h=altitude(u,v)
        if (!Number.isFinite(h) || (h>0)!==(bank(u,v)>0)) throw Error('Invalid shore at '+u+','+v)
        if (h<=0) ocean++
        else {
          high=Math.max(h,high)
          low=Math.min(h,low)
          land++
        }
      }
    }
    expect(high-low).toBeGreaterThan(900)
    if (dz===1) {
      expect(ocean).toBeGreaterThan(1200)
      expect(land).toBeGreaterThan(1200)
    }
  }
})

it('shades forests and treeline beyond the map without placing trees there', () => {
  expect(exteriorTile(21504,5120,1024)).toBe(false)
  expect(exteriorTile(22528,5120,1024)).toBe(true)
  expect(barren(23100,5440)).toBe(true)
  expect(distantRoots(22528,5120).roots.length).toBe(0)
  expect(plant(117,26)).toHaveLength(0)
  let wooded=0, rock=0
  for (const z of [-8192,0,4096,8192]) {
    const terrain = terrainPatch(24576,z,4096)
    const { position, biome } = terrain.attributes
    for (let k=0;k<row*row;k++) {
      const cover = biome.getZ(k)
      if (cover>.3) wooded++
      if (position.getY(k)>425) {
        if (cover) throw Error('Trees above the treeline')
        rock++
      }
    }
    terrain.dispose()
  }
  expect(wooded).toBeGreaterThan(10)
  expect(rock).toBeGreaterThan(50)
})
