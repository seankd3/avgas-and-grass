import * as T from 'three'
import { clamp } from '../land'

// The outside view: behind the airplane as it is drawn, between two physics steps. Reading the
// flight model's own position instead shook the airplane in the frame by up to a step's travel.
const nose = new T.Vector3()
export function chaseView(camera: T.PerspectiveCamera, root: T.Object3D, look: number, elevation: number, zoom: number, ground: (x: number, z: number) => number) {
  const p = root.position
  nose.set(0, 0, -1).applyQuaternion(root.quaternion)
  const heading = Math.atan2(nose.x, -nose.z)
  const a = heading + look,
    d = 15.2 * zoom,
    b = clamp(0.245 - elevation - Math.asin(clamp(nose.y, -1, 1)) * 0.5, -0.95, 1.37)
  camera.fov = 56
  camera.position.set(p.x - d * Math.sin(a) * Math.cos(b), p.y + d * Math.sin(b), p.z + d * Math.cos(a) * Math.cos(b))
  camera.position.y = Math.max(camera.position.y, ground(camera.position.x, camera.position.z) + 1)
  camera.lookAt(p.x + 2 * Math.sin(heading), p.y + 0.78, p.z - 2 * Math.cos(heading))
}
