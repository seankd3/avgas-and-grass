import * as T from 'three'

/**
 * Sends big maps to the graphics card a strip at a time, one strip a frame, so
 * that none of them holds up a frame. `done` gets the finished textures.
 */
export function pourer(renderer: T.WebGLRenderer, strips = 24) {
  type Job = { maps: { texture: T.DataTexture | T.DataArrayTexture; data: Uint8Array | Uint16Array }[]; done: () => void }
  const jobs: Job[] = []
  let map = 0, layer = 0, strip = 0
  const at = new T.Vector3()
  return {
    pour: (job: Job) => void jobs.push(job),
    get busy() { return jobs.length > 0 },
    update() {
      const job = jobs[0]
      if (!job) return
      const { texture, data } = job.maps[map]
      const { width, height } = texture.image, layers = (texture.image as { depth?: number }).depth ?? 1
      if (!strip && !layer) {
        // Make room on the card. The empty image itself is never sent.
        texture.source.dataReady = false
        texture.needsUpdate = true
        renderer.initTexture(texture)
        texture.generateMipmaps = false
      }
      const from = Math.floor(strip * height / strips), to = Math.floor((strip + 1) * height / strips)
      const texel = data.length / (width * height * layers), start = (layer * height + from) * width * texel
      const part = new T.DataTexture(data.subarray(start, start + (to - from) * width * texel) as T.TypedArray & ArrayBufferView<ArrayBuffer>, width, to - from, texture.format as T.PixelFormat, texture.type)
      part.needsUpdate = true
      const last = strip === strips - 1 && layer === layers - 1
      if (last) texture.generateMipmaps = true
      renderer.copyTextureToTexture(part, texture, null, at.set(0, from, layer))
      part.dispose()
      if (++strip < strips) return
      strip = 0
      if (++layer < layers) return
      layer = 0
      if (++map < job.maps.length) return
      map = 0
      jobs.shift()
      job.done()
    },
  }
}
