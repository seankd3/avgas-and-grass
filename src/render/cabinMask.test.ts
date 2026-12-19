import * as T from 'three'
import { expect, it } from 'vitest'
import { cabinMask } from './cabinMask'
import { contactRadius } from './post/occlusion'

function fixture() {
  const aircraft = new T.Group()
  const panel = new T.Mesh(new T.PlaneGeometry(1, .5).toNonIndexed(), new T.MeshStandardMaterial())
  panel.material.userData.convexOccluder = true
  panel.position.z = -1
  aircraft.add(panel)
  const camera = new T.PerspectiveCamera(90, 1.6, .45, 17000)
  const mask = cabinMask(aircraft)!
  function update(sun = new T.Vector3(0, 1, -1), width = 3456, height = 2160) {
    aircraft.updateMatrixWorld()
    camera.updateMatrixWorld()
    return mask.update(camera, sun, width, height)
  }
  return { aircraft, panel, mask, camera, update }
}

it('leaves the full contact footprint behind the panel at different zooms and oblique angles', () => {
  const { aircraft, mask, camera, update } = fixture()
  const points = mask.mesh.geometry.attributes.position
  expect(mask.mesh.material.colorWrite).toBe(false)
  expect(mask.mesh.visible).toBe(false)
  expect(points.count).toBe(4)
  for (const zoom of [1, 2]) {
    camera.zoom = zoom
    camera.updateProjectionMatrix()
    camera.rotation.y = .28
    expect(update()).toBe(true)
    // Every point within the filter radius of a mask vertex must still hit the panel.
    const ray = new T.Raycaster()
    for (let i = 0; i < points.count; i++) for (let k = 0; k < 16; k++) {
      const angle = k * Math.PI / 8
      const uv = new T.Vector2(
        points.getX(i) + (contactRadius + 6) * Math.cos(angle) / 1728,
        points.getY(i) + (contactRadius + 6) * Math.sin(angle) / 1080,
      )
      ray.setFromCamera(uv, camera)
      expect(ray.intersectObject(aircraft)).toHaveLength(1)
    }
  }
  mask.dispose()
})

it('skips the mask for glare, clipping, hidden panels, cutouts and damaged geometry', () => {
  const { aircraft, panel, update, mask } = fixture()
  expect(update(new T.Vector3(0, 0, -1))).toBe(false)
  expect(update(undefined, 320, 200)).toBe(false)
  panel.position.z = -.01
  expect(update()).toBe(false)
  panel.position.z = -1
  aircraft.visible = false
  expect(update()).toBe(false)
  aircraft.visible = true
  panel.material.alphaTest = .2
  expect(update()).toBe(false)
  panel.material.alphaTest = 0
  expect(update()).toBe(true)
  panel.geometry.attributes.position.needsUpdate = true
  expect(update()).toBe(false)
  mask.dispose()
})
