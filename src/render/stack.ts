import * as T from 'three'

/**
 * Puts maps of one size into the layers of a single texture, filtered and wrapped like the first.
 * WebGL 2 promises a fragment shader only sixteen textures, and the ground needs more maps than that.
 */
export function stack(maps: readonly T.DataTexture[]) {
  const [first] = maps, { width, height } = first.image
  const size = first.image.data!.length
  const data = new Uint8Array(size * maps.length)
  maps.forEach((map, k) => {
    if (map.image.width !== width || map.image.height !== height || map.image.data!.length !== size) throw Error('Stacked maps differ in size')
    data.set(map.image.data as Uint8Array, k * size)
  })
  const array = new T.DataArrayTexture(data, width, height, maps.length)
  array.format = first.format
  array.type = first.type
  array.wrapS = first.wrapS
  array.wrapT = first.wrapT
  array.minFilter = first.minFilter
  array.magFilter = first.magFilter
  array.generateMipmaps = first.generateMipmaps
  array.anisotropy = Math.max(...maps.map((m) => m.anisotropy))
  array.unpackAlignment = first.unpackAlignment
  array.needsUpdate = true
  return array
}
