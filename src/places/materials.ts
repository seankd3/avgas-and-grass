import * as T from 'three'

// The top three rows hold full panels. The fourth holds painted signs.
// Keep a gutter inside each panel so distant mips pick up its own edges.
export const finish = {
  plain: 0,
  ply: 1,
  tin: 2,
  roof: 3,
  logs: 4,
  rust: 5,
  tar: 6,
  glass: 7,
  boards: 8,
  tarp: 9,
  paint: 10,
  gravel: 11,
  hangar: 12,
  fuel: 13,
  school: 14,
  clinic: 15,
  store: 16,
  mine: 17,
  lodge: 18,
  village: 19,
  warning: 20,
  tail: 21,
  curtain: 22,
  lamp: 23,
  diffuser: 24,
  chrome: 25,
  lens: 26,
  bark: 27,
  drum: 28,
  blueDrum: 29,
  lid: 30,
  endGrain: 31,
  packing: 32,
  cloth: 33,
  rubber: 34,
  bayGlass: 35,
  porch: 36,
  // Painted walls, fresh and long neglected, then split cedar for roofs.
  lap: 37,
  lapOld: 38,
  batten: 39,
  battenOld: 40,
  shake: 41,
  // Painted boards that stand a little off a wall: window surrounds, corners and doors.
  frame: 42,
  // Corrugated tin on a wall that may face any way.
  clad: 43,
  // Vehicle enamel, clean and splashed up from the foot of the panel, then bare aluminium.
  body: 44,
  muddy: 45,
  alloy: 46,
  // Blasted rock tipped in a heap, and one block of it.
  spoil: 47,
  rock: 48,
  // Painted fabric and sheet of an airplane: chalked and oily, never rusted.
  dope: 49,
  // One stick of solid timber, its grain along it. Its UVs are metres along and across.
  beam: 50,
  // Clear glass in a cab, drawn on its own so that what is behind it shows.
  pane: 51,
  // Seine web, open wherever it lies thin.
  net: 52,
  // The inside of a lit hall behind an open door.
  hall: 53,
}
export function panelUV(id: number, uv: T.BufferAttribute | T.InterleavedBufferAttribute) {
  if (id === finish.beam) return
  if (id === finish.net) id = finish.cloth
  if (id === finish.hall) id = finish.glass
  if (id === finish.porch || id === finish.lap || id === finish.lapOld) id = finish.boards
  if (id === finish.batten || id === finish.battenOld) id = finish.ply
  if (id === finish.shake) id = finish.plain
  if (id === finish.frame || id === finish.body || id === finish.muddy || id === finish.alloy) id = finish.paint
  // The shader lays the stones. One plain texel keeps a panel's grain from stretching down the heap.
  if (id === finish.spoil || id === finish.rock) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, 0.5)
    id = finish.plain
  }
  if (id === finish.clad) id = finish.tin
  if (id === finish.bayGlass) id = finish.glass
  if (id === finish.rubber || id === finish.dope) id = finish.plain
  if (id >= finish.drum) {
    const wrap = id < finish.lid
    const x = wrap ? 4 : 4 + ((id - finish.lid) % 2)
    const y = wrap ? id - finish.drum : 2 + Math.floor((id - finish.lid) / 2)
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        (x + (wrap ? 2 : 1) * (0.009 + uv.getX(i) * 0.982)) / 6,
        1 - (y + 0.991 - uv.getY(i) * 0.982) / 4,
      )
    return
  }
  if (id === finish.curtain) id = finish.glass
  if (id >= finish.lamp) id = finish.plain
  const sign = id >= 12
  const w = sign ? 0.5 : 0.25,
    h = sign ? 0.05 : 0.25
  const x = (id % (sign ? 2 : 4)) * w
  const y = sign ? 0.75 + Math.floor((id - 12) / 2) * h : Math.floor(id / 4) * h
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, ((x + (0.02 + uv.getX(i) * 0.96) * w) * 2) / 3, 1 - y - (0.98 - uv.getY(i) * 0.96) * h)
}

function pixel(r: number, g: number, b: number) {
  const texture = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1)
  texture.needsUpdate = true
  return texture
}

// Keep the same shader defines while the three atlas images stream in.
export function siding(): T.MeshStandardMaterial {
  const map = pixel(215, 215, 215)
  map.colorSpace = T.SRGBColorSpace
  const normalMap = pixel(128, 128, 255)
  const orm = pixel(255, 201, 0)
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    map,
    normalMap,
    normalScale: new T.Vector2(1, 1),
    roughness: 1,
    roughnessMap: orm,
    metalness: 1,
    metalnessMap: orm,
  })
  material.userData.snowCap = 'true'
  const bitmaps: ImageBitmap[] = []
  let disposed = false
  material.addEventListener('dispose', () => {
    if (disposed) return
    disposed = true
    material.map?.dispose()
    material.normalMap?.dispose()
    material.roughnessMap?.dispose()
    for (const bitmap of bitmaps) bitmap.close()
  })

  async function load(name: 'albedo' | 'normal' | 'orm', placeholder: T.Texture) {
    try {
      const response = await fetch(`/textures/places/${name}.webp`)
      if (!response.ok || disposed) return
      // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap sources.
      const bitmap = await createImageBitmap(await response.blob(), {
        imageOrientation: 'flipY',
        colorSpaceConversion: 'none',
      })
      if (disposed) return bitmap.close()
      bitmaps.push(bitmap)
      const texture = new T.Texture(bitmap)
      texture.colorSpace = placeholder.colorSpace
      texture.flipY = true
      texture.generateMipmaps = true
      texture.minFilter = T.LinearMipmapLinearFilter
      texture.magFilter = T.LinearFilter
      texture.anisotropy = 4
      texture.needsUpdate = true
      if (name === 'albedo') material.map = texture
      else if (name === 'normal') material.normalMap = texture
      else material.roughnessMap = material.metalnessMap = texture
      placeholder.dispose()
    } catch {
      // A missing or undecodable atlas leaves its neutral texel bound.
    }
  }

  material.userData.ready =
    typeof document !== 'undefined' && typeof createImageBitmap === 'function' && typeof fetch === 'function'
      ? Promise.all([load('albedo', map), load('normal', normalMap), load('orm', orm)]).then(() => {})
      : Promise.resolve()
  return material
}
