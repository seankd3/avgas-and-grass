import { jointPixels } from './alpine/joints'
import { groundPixels } from './tundra'

// One cold-start bake. Transfer ownership of the finished 9 MiB to the scene.
const bed = groundPixels()
const joints = jointPixels()
self.postMessage({ bed, joints }, { transfer: [bed.buffer, joints.buffer] })
