import * as T from 'three'
import { expect } from 'vitest'

// Measure each digit independently in the hardware frame. A negative
// distance means the leather has compressed into the nominal surface.
export function contacts(hand: T.Object3D, frame: T.Object3D, distance: (p: T.Vector3) => number) {
  const skin = hand.getObjectByName('Articulated leather') as T.Mesh
  skin.updateWorldMatrix(true, false)
  frame.updateWorldMatrix(true, false)
  const transform = frame.matrixWorld.clone().invert().multiply(skin.matrixWorld)
  const pos = skin.geometry.attributes.position
  const p = new T.Vector3()
  const gaps = Array<number>(5).fill(Infinity)
  for (let i = 0; i < pos.count; i++) {
    const digit = Math.floor(i * 5 / pos.count)
    gaps[digit] = Math.min(gaps[digit], distance(p.fromBufferAttribute(pos, i).applyMatrix4(transform)))
  }
  return gaps
}

export function expectContact(gaps: number[]) {
  for (const gap of gaps) {
    expect(gap).toBeGreaterThan(-0.002)
    expect(gap).toBeLessThan(0.002)
  }
}
