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

type Sheets = { leaves: ImageBitmap; relief?: ImageBitmap }
let sheets: Sheets | undefined
let reliefPromise: Promise<ImageBitmap> | undefined
const reliefTargets = new Set<T.Texture>()
// Straight alpha keeps the leaf colour that the packer spreads past each edge,
// so a mip never blends a leaf with black.
const decoding: ImageBitmapOptions = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

async function sheet(name: string, full: boolean) {
  const url = `${import.meta.env.BASE_URL}textures/flora/${name}${full ? '' : '-med'}.webp`
  let response = await fetch(url)
  let preScaled = !full
  if (!response.ok && !full) {
    response = await fetch(`${import.meta.env.BASE_URL}textures/flora/${name}.webp`)
    preScaled = false
  }
  if (!response.ok) throw Error(`Plant sheet ${name}: ${response.status}`)
  const blob = await response.blob()
  if (full || preScaled) return createImageBitmap(blob, decoding)
  const size = 1536
  return createImageBitmap(blob, { ...decoding, resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
}

/** Decode the plant leaf sheet before the forest is planted; relief streams asynchronously. */
export async function loadPlants(full: boolean) {
  const leavesPromise = sheet('leaves', full)
  reliefPromise = sheet('relief', full)
  reliefPromise
    .then((relief) => {
      if (sheets) sheets.relief = relief
      for (const tex of reliefTargets) {
        tex.image = relief
        tex.needsUpdate = true
      }
      reliefTargets.clear()
    })
    .catch(() => {
      // Keep flat neutral relief fallback if relief sheet fails to load.
    })
  const leaves = await leavesPromise
  sheets = { leaves, relief: sheets?.relief }
}

export function closeAtlas() {
  const map = new T.Texture(sheets?.leaves)
  const relief = sheets?.relief
    ? new T.Texture(sheets.relief)
    : new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
  map.colorSpace = T.SRGBColorSpace
  for (const texture of [map, relief]) {
    // An ImageBitmap is already flipped and straight.
    texture.flipY = false
    texture.anisotropy = 4
    texture.needsUpdate = texture === relief ? true : !!sheets
  }
  if (!sheets?.relief && reliefPromise) {
    reliefTargets.add(relief)
    relief.addEventListener('dispose', () => reliefTargets.delete(relief))
  }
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
