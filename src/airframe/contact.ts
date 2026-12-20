import * as T from 'three'

// Tundra tires spread out on the ground. The contact solver already moves
// each axle, so expand the shoulder towards the patch without moving the
// lowest point a second time. Work only on indexed tire vertices and only
// when the load changes enough to move the sidewall by about a millimetre.
export function contactPatch(g: T.BufferGeometry, radius: number, threePoint: number) {
  const vertices = g.getAttribute('position') as T.BufferAttribute
  // Keep this surface out of the fixed paint batches. Three's WebGPU
  // backend uploads DynamicDrawUsage on every draw, even in level flight.
  vertices.setUsage(T.StreamDrawUsage)
  const cos = Math.cos(threePoint),
    sin = Math.sin(threePoint)
  const lower: { i: number; x: number; y: number; z: number; height: number }[] = []
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      y = vertices.getY(i),
      z = vertices.getZ(i)
    const height = y * cos - z * sin + radius
    if (height < radius * 0.42) lower.push({ i, x, y, z, height })
  }
  let last = 0
  return (compression: number) => {
    const load = Math.round(T.MathUtils.clamp(compression, 0, 1.45) * 32) / 32
    if (load === last) return
    last = load
    for (const { i, x, y, z, height } of lower) {
      const flex = load * (1 - T.MathUtils.smoothstep(height / radius, 0.07, 0.42))
      const drop = Math.min(height, 0.073 * radius * flex)
      vertices.setXYZ(i, x * (1 + 0.095 * flex), y - drop * cos, z + drop * sin)
    }
    vertices.needsUpdate = true
    g.computeVertexNormals()
    g.computeBoundingSphere()
  }
}
