import { Vector3 } from 'three'
import { leadingZ, section, span, tipZ } from './planform'

const tipY = section(span, 0, 1).y - 0.016
const lampY = section(3.98, 0, 1).y - 0.006
// Lens centres in aircraft coordinates, for systems lights and their beams.
export const anchors = {
  navLeft: new Vector3(-(span + 0.02), tipY, tipZ - 0.036),
  navRight: new Vector3(span + 0.02, tipY, tipZ - 0.036),
  strobeLeft: new Vector3(-(span + 0.018), tipY, tipZ + 0.06),
  strobeRight: new Vector3(span + 0.018, tipY, tipZ + 0.06),
  tail: new Vector3(0, 0.47, 4.69),
  landing: new Vector3(-3.98, lampY, leadingZ - 0.032),
  landingLamps: [new Vector3(-3.9, lampY, leadingZ - 0.03), new Vector3(-4.06, lampY, leadingZ - 0.03)],
}
