import { Vector3 } from 'three'

// Lens centres in aircraft coordinates, for systems lights and their beams.
export const anchors = {
  navLeft: new Vector3(-5.392, 1.136, -0.126),
  navRight: new Vector3(5.392, 1.136, -0.126),
  strobeLeft: new Vector3(-5.39, 1.136, -0.03),
  strobeRight: new Vector3(5.39, 1.136, -0.03),
  tail: new Vector3(0, 0.47, 4.69),
  landing: new Vector3(-3.98, 1.114, -0.81),
  landingLamps: [new Vector3(-3.9, 1.114, -0.808), new Vector3(-4.06, 1.114, -0.808)],
}
