import { bakeShade, jobKey, type ShadeJob } from './shadeBake'

// The aircraft is built by code, so its shade only changes when the code does. Keep the last bake.
onmessage = async ({ data }: MessageEvent<ShadeJob>) => {
  const url = '/baked/cabin-shade/' + jobKey(data)
  // No cache in a private window: bake it again.
  const cache = await globalThis.caches?.open('cabin-shade').catch(() => undefined)
  const kept = await cache?.match(url).catch(() => undefined)
  const shade = kept ? new Uint8Array(await kept.arrayBuffer()) : bakeShade(data)
  if (cache && !kept) {
    for (const old of await cache.keys()) await cache.delete(old)
    await cache.put(url, new Response(shade as Uint8Array<ArrayBuffer>)).catch(() => {})
  }
  postMessage(shade, { transfer: [shade.buffer] })
}
