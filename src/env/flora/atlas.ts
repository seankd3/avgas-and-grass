import * as T from 'three'

// Every plant in the valley is cut from one sheet of scanned leaves, needles,
// moss, grass and bark. tools/flora/pack-flora.py lays it out.
export const tile = {
  white: 0,
  black: 1,
  birch: 2,
  aspen: 3,
  bark: 4,
  paper: 5,
  alder: 6,
  willow: 7,
  grass: 8,
  sedge: 9,
  dwarf: 10,
  berry: 11,
  fireweed: 12,
  moss: 13,
  lichen: 14,
  reindeer: 15,
} as const

type Sheets = Record<'leaves' | 'relief' | 'shoots' | 'shootsRelief', ImageBitmap>
let sheets: Sheets | undefined
// Straight alpha keeps the leaf colour that the packer spreads past each edge,
// so a mip never blends a leaf with black.
const decoding: ImageBitmapOptions = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

async function sheet(name: string, full: boolean, width = 1536, height = width) {
  const response = await fetch(`/textures/flora/${name}.webp`)
  if (!response.ok) throw Error(`Plant sheet ${name}: ${response.status}`)
  const blob = await response.blob()
  if (full) return createImageBitmap(blob, decoding)
  return createImageBitmap(blob, { ...decoding, resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
}

/** Decode the plant sheets before the forest is planted. */
export async function loadPlants(full: boolean) {
  const [leaves, relief, shoots, shootsRelief] = await Promise.all([sheet('leaves', full), sheet('relief', full),
    sheet('shoots', full, 1024, 512), sheet('shoots-relief', full, 1024, 512)])
  sheets = { leaves, relief, shoots, shootsRelief }
}

function pair(color?: ImageBitmap, bumps?: ImageBitmap) {
  const map = new T.Texture(color), relief = new T.Texture(bumps)
  map.colorSpace = T.SRGBColorSpace
  for (const texture of [map, relief]) {
    // An ImageBitmap is already flipped and straight.
    texture.flipY = false
    texture.anisotropy = 4
    texture.needsUpdate = !!sheets
  }
  return { map, relief }
}

export const closeAtlas = () => pair(sheets?.leaves, sheets?.relief)

/** Single spruce shoots over a strip of twig bark that repeats along the twig (tools/flora/spruce.py). */
export function shootAtlas() {
  const { map, relief } = pair(sheets?.shoots, sheets?.shootsRelief)
  map.wrapS = relief.wrapS = T.RepeatWrapping
  return { map, relief }
}

// Brush beyond the walking ring: bark, tussock, dwarf birch and fireweed in
// one row under half the sheet's height, so the packed UVs stay below .5.
export function brushAtlas() {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  // Chrome can hand back a blank canvas from GPU memory when the card runs
  // short, which strips the brush off the whole valley. Keep it in main memory.
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  if (sheets) {
    const { leaves } = sheets, cell = leaves.width / 4
    for (const [i, id] of [tile.bark, tile.sedge, tile.dwarf, tile.fireweed].entries()) {
      c.save()
      c.translate(i * 512, 1024)
      c.scale(1, -1)
      c.drawImage(leaves, (id % 4) * cell, (3 - Math.floor(id / 4)) * cell, cell, cell, 0, 0, 512, 512)
      c.restore()
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.anisotropy = 2
  map.colorSpace = T.SRGBColorSpace
  return map
}
