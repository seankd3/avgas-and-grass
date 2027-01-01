import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { placeShown } from './placing'

it('leaves hidden things out, and has them right in the first frame that shows them', () => {
  const scene = new T.Scene(), plane = new T.Group(), door = new T.Group(), latch = new T.Object3D()
  scene.add(plane.add(door.add(latch)))
  door.position.x = 2
  latch.position.y = 1
  door.visible = false
  const idle = vi.spyOn(latch, 'updateMatrix')
  plane.position.z = 50
  placeShown(scene)
  expect(idle).not.toHaveBeenCalled()
  // It was carried a long way out of sight, and shows once the airplane has come to rest.
  plane.position.z = 9000
  plane.matrixAutoUpdate = false
  plane.updateMatrix()
  for (let i = 0; i < 3; i++) placeShown(scene)
  door.visible = true
  placeShown(scene)
  expect(latch.matrixWorld.elements.slice(12, 15)).toEqual([2, 1, 9000])
})

it('places all that shows just as three does, bones, cameras and fixed things too', () => {
  const build = () => {
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(), fixed = new T.Mesh(), still = new T.Mesh()
    const bone = new T.Bone(), body = new T.SkinnedMesh(new T.BufferGeometry(), new T.MeshBasicMaterial())
    body.add(bone)
    body.bind(new T.Skeleton([bone]))
    const all = [new T.Group(), camera, fixed, still, body, bone]
    scene.add(all[0].add(camera, fixed, still, body))
    all.forEach((o, i) => o.position.set(i, 2 * i, -i))
    all[0].rotation.y = 1
    fixed.matrixAutoUpdate = fixed.matrixWorldAutoUpdate = false
    still.updateMatrix()
    still.position.x = 99
    still.matrixAutoUpdate = false
    return { scene, camera, body, all }
  }
  const ours = build(), theirs = build()
  placeShown(ours.scene)
  theirs.scene.updateMatrixWorld()
  ours.all.forEach((o, i) => expect(o.matrixWorld.elements, String(i)).toEqual(theirs.all[i].matrixWorld.elements))
  expect(ours.camera.matrixWorldInverse.elements).toEqual(theirs.camera.matrixWorldInverse.elements)
  expect(ours.body.bindMatrixInverse.elements).toEqual(theirs.body.bindMatrixInverse.elements)
})
