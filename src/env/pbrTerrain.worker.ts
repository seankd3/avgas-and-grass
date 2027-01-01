// Decodes and channel-packs terrain PBR WebP strips off the main thread so boot
// and early flight frames never stall on a 14M-pixel sRGB-to-linear loop.

const PBR_LAYERS = 7
const SRGB_TO_LINEAR = new Uint8Array(256)
for (let i = 0; i < 256; i++) {
  const s = i / 255
  const lin = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  SRGB_TO_LINEAR[i] = Math.round(Math.max(0, Math.min(1, lin)) * 255)
}

async function decodeStrip(url: string, fallbackUrl: string | null, scaleIfFallback: number) {
  let res = await fetch(url)
  let scale = 1
  if (!res.ok && fallbackUrl) {
    res = await fetch(fallbackUrl)
    scale = scaleIfFallback
  }
  if (!res.ok) throw Error(`Failed to load terrain texture ${url}: ${res.status}`)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('Unable to acquire OffscreenCanvas 2D context')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    return { width, height, data }
  } finally {
    bitmap.close()
  }
}

self.onmessage = async ({ data }: MessageEvent<{ base: string; full: boolean }>) => {
  try {
    const { base, full } = data
    const aUrl = `${base}textures/terrain/${full ? 'albedo' : 'albedo-med'}.webp`
    const nUrl = `${base}textures/terrain/${full ? 'normal' : 'normal-med'}.webp`
    const [aStrip, nStrip] = await Promise.all([
      decodeStrip(aUrl, full ? null : `${base}textures/terrain/albedo.webp`, 0.5),
      decodeStrip(nUrl, full ? null : `${base}textures/terrain/normal.webp`, 0.5),
    ])
    const size = aStrip.width
    if (
      size <= 0 ||
      aStrip.height !== size * PBR_LAYERS ||
      nStrip.width !== size ||
      nStrip.height !== size * PBR_LAYERS
    ) {
      throw Error(`Unexpected terrain PBR strip dimensions ${aStrip.width}x${aStrip.height}`)
    }
    const total = size * size * PBR_LAYERS
    const aBytes = new Uint8Array(total * 4)
    const nBytes = new Uint8Array(total * 4)
    const aSrc = aStrip.data
    const nSrc = nStrip.data
    for (let i = 0; i < total; i++) {
      const o = i * 4
      const cavity = nSrc[o + 2]
      aBytes[o] = SRGB_TO_LINEAR[aSrc[o]]
      aBytes[o + 1] = SRGB_TO_LINEAR[aSrc[o + 1]]
      aBytes[o + 2] = SRGB_TO_LINEAR[aSrc[o + 2]]
      aBytes[o + 3] = cavity
      nBytes[o] = nSrc[o]
      nBytes[o + 1] = nSrc[o + 1]
      nBytes[o + 2] = cavity
      nBytes[o + 3] = (54 * aBytes[o] + 183 * aBytes[o + 1] + 19 * aBytes[o + 2] + 128) >> 8
    }
    self.postMessage({ ok: true, size, aBytes, nBytes }, { transfer: [aBytes.buffer, nBytes.buffer] })
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
