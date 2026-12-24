import { Vector4 } from 'three'
import type { Lining } from '../audio/rooms'

type Point = { x: number; y: number; z: number }
/** A roofed room: an upright box turned by `yaw` about its centre. Heights are in metres MSL. */
export type Roof = {
  kind: 'hangar' | 'shelter' | 'cabin'
  x: number
  z: number
  yaw: number
  halfX: number
  halfZ: number
  floor: number
  /** Under the ridge, which runs along the room's own x. */
  top: number
  /** Metres the roof drops for each metre out from the ridge. */
  pitch?: number
  /** A built shelter keeps its own air. */
  airTempC?: number
  /** What it is lined with, for how it sounds. */
  lining?: { walls: Lining; roof: Lining; floor: Lining }
}

// The body, the ears, falling rain and wet surfaces all ask the same boxes.
export const roofSlots = 4
const reach = 90

export function under(roof: Roof, at: Point) {
  if (at.y <= roof.floor || at.y >= roof.top) return false
  const dx = at.x - roof.x, dz = at.z - roof.z
  const cos = Math.cos(roof.yaw), sin = Math.sin(roof.yaw)
  const out = Math.abs(dx * sin + dz * cos)
  return Math.abs(dx * cos - dz * sin) < roof.halfX && out < roof.halfZ && at.y < roof.top - (roof.pitch ?? 0) * out
}

/** Every roof in the world. `built` is asked afresh, since the player raises and moves shelters. */
export class Shelters {
  fixed: readonly Roof[] = []
  built: () => readonly Roof[] = () => []
  /** The nearest roofs for the shaders: centre and turn, then half widths, floor and top. */
  readonly uniforms = {
    wxRoofPlace: { value: Array.from({ length: roofSlots }, () => new Vector4()) },
    wxRoofSize: { value: Array.from({ length: roofSlots }, () => new Vector4()) },
    wxRoofPitch: { value: new Float32Array(roofSlots) },
    wxRoofs: { value: 0 },
  }

  at(point: Point): Roof | undefined {
    for (const roof of this.fixed) if (under(roof, point)) return roof
    for (const roof of this.built()) if (under(roof, point)) return roof
  }

  /** Load the roofs nearest the viewer. */
  update(at: { x: number; z: number }) {
    const place = this.uniforms.wxRoofPlace.value, size = this.uniforms.wxRoofSize.value
    const pitch = this.uniforms.wxRoofPitch.value
    const built = this.built()
    let count = 0
    for (let i = 0; i < this.fixed.length + built.length; i++) {
      const roof = i < this.fixed.length ? this.fixed[i] : built[i - this.fixed.length]
      const d = Math.hypot(roof.x - at.x, roof.z - at.z)
      if (d > reach) continue
      let slot = Math.min(count, roofSlots - 1)
      if (count < roofSlots) count++
      else if (distance(place[slot], at) <= d) continue
      for (; slot > 0 && distance(place[slot - 1], at) > d; slot--) {
        place[slot].copy(place[slot - 1])
        size[slot].copy(size[slot - 1])
        pitch[slot] = pitch[slot - 1]
      }
      place[slot].set(roof.x, roof.z, Math.cos(roof.yaw), Math.sin(roof.yaw))
      size[slot].set(roof.halfX, roof.halfZ, roof.floor, roof.top)
      pitch[slot] = roof.pitch ?? 0
    }
    this.uniforms.wxRoofs.value = count
  }
}
const distance = (place: Vector4, at: { x: number; z: number }) => Math.hypot(place.x - at.x, place.y - at.z)

// `under` for the shaders: 1 inside a roofed room.
export const roofed = /* glsl */ `
  uniform vec4 wxRoofPlace[${roofSlots}], wxRoofSize[${roofSlots}];
  uniform float wxRoofPitch[${roofSlots}];
  uniform int wxRoofs;
  float wxRoofed(vec3 world){
    for(int i=0;i<${roofSlots};i++){
      if(i>=wxRoofs) break;
      vec4 place=wxRoofPlace[i], size=wxRoofSize[i];
      vec2 d=vec2(world.x-place.x,world.z-place.y);
      vec2 local=abs(vec2(d.x*place.z-d.y*place.w,d.x*place.w+d.y*place.z));
      if(local.x<size.x && local.y<size.y && world.y>size.z && world.y<size.w-wxRoofPitch[i]*local.y) return 1.;
    }
    return 0.;
  }
`
