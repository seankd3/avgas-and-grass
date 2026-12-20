import type { DataArrayTexture, DataTexture } from 'three'

// Compare every byte of a deterministic material without storing a second
// copy of the generated texture in the repository.
export async function textureDigest(map: DataTexture | DataArrayTexture) {
  const pixels = map.image.data
  if (!(pixels instanceof Uint8Array)) throw Error('Expected a byte texture')
  const hash = await crypto.subtle.digest('SHA-256', pixels as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
}
