import * as T from 'three'
import type { Stem } from './plant'

export const sprayRange = 168

// Pack yaw into the unused fractional part of the species index. Eight
// exceeds a full turn, so rounding to Float32 cannot change the species.
export function crownColor(color: T.Color, { id, angle, tint }: Stem) {
  return color.setRGB(id + angle / 8, tint.r, tint.g)
}

// A central impostor and three branch projections in one instance. The
// normal stores the local bearing of each spray. Keep the unit plane bounds
// so changing the crown never changes the stand's culling or draw budget.
export function crownGeometry() {
  const geometry = new T.BufferGeometry()
  const positions: number[] = [],
    bearings: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  for (let i = 0; i < 4; i++) {
    const angle = i * (2 * Math.PI / 3)
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      positions.push(u - 0.5, v - 0.5, 0)
      if (i === 0) bearings.push(0, 1, 0)
      else bearings.push(Math.sin(angle), 0, Math.cos(angle))
      uvs.push(u, v)
    }
    const j = i * 4
    indices.push(j, j + 1, j + 2, j, j + 2, j + 3)
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(bearings, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  return geometry.setIndex(indices)
}

// Only the first quad survives beyond sprayRange. Give that prefix a fixed
// view of the same buffers. Three keeps references to drawRange across draws,
// so changing the shared geometry's count would also change other stands.
export function crownRanges(cards: T.BufferGeometry) {
  const single = new T.BufferGeometry().setIndex(cards.index)
  for (const [name, attribute] of Object.entries(cards.attributes)) single.setAttribute(name, attribute)
  single.setDrawRange(0, 6)
  const release = () => {
    cards.removeEventListener('dispose', release)
    single.dispose()
  }
  cards.addEventListener('dispose', release)

  const eye = new T.Vector3()
  return (mesh: T.InstancedMesh) => {
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      // Use this pass's eye (including the water mirror) and the current
      // sphere after streaming or pool reuse. Pad for Float32 rounding.
      const bounds = mesh.boundingSphere
      eye.setFromMatrixPosition(camera.matrixWorld)
      mesh.geometry = bounds && eye.distanceToSquared(bounds.center) > (bounds.radius + sprayRange + 1) ** 2
        ? single : cards
    }
    // Scene teardown and asynchronous precompilation see the buffer owner.
    mesh.onAfterRender = () => { mesh.geometry = cards }
  }
}

// Four side views, a square top and a trunk-free branch layer. Both
// budgets share normalized UVs. Each cell starts on a block boundary at
// the coarsest allowed mip and keeps half a texel clear on all sides.
export const crownWidth = 96, crownHeight = 192, gutter = 8
export const stride = crownWidth + 2 * gutter, row = crownHeight + 2 * gutter
export const topRow = 4 * row, sprayRow = topRow + stride
export const atlasWidth = 16 * stride, atlasHeight = sprayRow + row

// Opposite hardwood sides are exact reflections. Fit the two distinct
// views of four trees into their old 448 × 832 region. Three stand upright
// on the left and five are transposed on the right. Both pitches remain
// multiples of 16, with the same eight-texel guard at every edge.
export const leafWidth = 144, leafHeight = 256
export const leafStride = leafWidth + 2 * gutter, leafRow = leafHeight + 2 * gutter
