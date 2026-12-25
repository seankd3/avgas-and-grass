const block = 4096

/**
 * The point that shaders and physics count from. World positions stay doubles.
 * Only what is left after taking this away is handed to anything that works in
 * 32 bits, where a point 200 km out would jump in steps of 16 mm.
 */
export class LocalOrigin {
  x = 0
  z = 0
  /** How far it moved last time. Take this from every local position. */
  dx = 0
  dz = 0

  /** Follow the player in steps of 4096 m. True when it moved. */
  follow(x: number, z: number) {
    // Move once well past the halfway line, so circling over it costs nothing.
    const far = 0.75 * block
    if (Math.abs(x - this.x) <= far && Math.abs(z - this.z) <= far) return false
    const nextX = Math.round(x / block) * block, nextZ = Math.round(z / block) * block
    this.dx = nextX - this.x
    this.dz = nextZ - this.z
    this.x = nextX
    this.z = nextZ
    return true
  }

  /** What a shader adds to a local coordinate so a pattern `period` metres wide stays put. */
  offset(axis: 'x' | 'z', period: number) {
    return ((this[axis] % period) + period) % period
  }
}
