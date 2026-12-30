// Light inside a shelter. A hut's walls keep the open sky out, so inside one the scene's sky fill
// is replaced by what really gets in: daylight through each opening, and the lamps and fires that
// are burning. Every source, a doorway or a lamp's lens, is one glowing rectangle with a flux; a
// surface takes its share of each by distance and angle, plus one even fill for the light that has
// bounced off the walls. No rays and no textures: a box test and at most four sources a pixel, on
// the few materials that are ever indoors. The direct sun keeps its own shadow map.

import * as T from 'three'

/** Rooms lit at once (the nearest), and the sources each may have; the rest only join the fill. */
export const MAX_ROOMS = 4, MAX_GLOWS = 4
/** Share of light a lining of bare ply and sheet gives back at each bounce. */
const REFLECTANCE = 0.5
const BOUNCE_TINT = new T.Color(1, 0.93, 0.84)
/** Colours of a halogen lamp and a wood fire, linear, brightest channel 1. */
const HALOGEN = new T.Color(1, 0.76, 0.48), FIRELIGHT = new T.Color(1, 0.42, 0.13)
/** Visible light an open wood fire gives for its heat, lm/W. */
export const FIRE_LM_PER_W = 0.1

/** A flat source in the room's build frame: a doorway, a lens or a fire's opening. */
export type Glow = {
  readonly at: T.Vector3
  /** Which way it shines. */
  readonly facing: T.Vector3
  /** Half its width and height, m. */
  readonly half: T.Vector2
} & ({ readonly kind: 'opening' } | { readonly kind: 'lamp' | 'fire'; lumens: number })

export type Room = {
  /** The inside, in the build's frame. */
  readonly min: T.Vector3
  readonly max: T.Vector3
  readonly glows: readonly Glow[]
}

/** A fire burning in the open (src/fx/flame.ts). One inside a room lights it like its own lamps. */
export type OpenFire = { readonly at: T.Vector3; readonly lumens: number }

/** The light outside, in the scene's own units. */
export type Outside = {
  readonly sky: T.Color
  readonly ground: T.Color
  readonly sun: T.Color
  /** Towards the sun. */
  readonly direction: T.Vector3
  /** The daylight the picture is exposed for (Atmosphere.incident), its green channel. */
  exposedFor: number
}
export const darkness = (): Outside => ({
  sky: new T.Color(0), ground: new T.Color(0), sun: new T.Color(0), direction: new T.Vector3(0, -1, 0), exposedFor: 0,
})

/**
 * Scene irradiance per lux of lamplight. The sky is drawn already exposed, so a lamp has to be
 * exposed with it: at night the eye opens up and 100 lux is a well lit room, by day the same lamp
 * is lost in what comes through the door.
 */
export const scenePerLux = (exposedFor: number) => 0.02 / (1 + (exposedFor / 0.1) ** 2)

const surface = (r: Room) => {
  const w = r.max.x - r.min.x, h = r.max.y - r.min.y, d = r.max.z - r.min.z
  return 2 * (w * h + h * d + d * w)
}
const outward = new T.Vector3()

/**
 * The flux a source sends into the room as diffuse light (written to `diffuse`), and in total
 * (added to `total`): the sun's beam through a doorway lands where its shadow map says, and is
 * only counted here for what it gives back off the walls.
 */
export function flux(g: Glow, yaw: number, out: Outside, diffuse: T.Color, total: T.Color) {
  const area = 4 * g.half.x * g.half.y
  if (g.kind === 'opening') {
    // An upright opening sees half sky and half ground.
    diffuse.copy(out.sky).add(out.ground).multiplyScalar(0.5 * area)
    outward.copy(g.facing).negate().applyAxisAngle(T.Object3D.DEFAULT_UP, yaw)
    const beam = area * Math.max(0, outward.dot(out.direction))
    total.r += diffuse.r + out.sun.r * beam
    total.g += diffuse.g + out.sun.g * beam
    total.b += diffuse.b + out.sun.b * beam
  } else {
    diffuse.copy(g.kind === 'lamp' ? HALOGEN : FIRELIGHT).multiplyScalar(g.lumens * scenePerLux(out.exposedFor))
    total.add(diffuse)
  }
}

/** Irradiance of the light that has bounced at least once, the same everywhere in the room. */
export function bounced(r: Room, total: T.Color, fill: T.Color) {
  const k = REFLECTANCE / (1 - REFLECTANCE) / surface(r)
  return fill.copy(total).multiply(BOUNCE_TINT).multiplyScalar(k)
}

/**
 * GLSL: irradiance at a point from a source of unit flux. `d2` is the squared distance to the
 * nearest point of the rectangle, so up against it the light tends to the source's own brightness.
 */
export const share = /* glsl */ `
  float glowShare(float area, float d2, float cosE, float cosR) {
    return max(0., cosE) * max(0., .8 * cosR + .2) / (3.14159265 * d2 + area);
  }`

const pars = /* glsl */ `
  uniform int roomCount;
  uniform vec4 roomAt[${MAX_ROOMS}];
  uniform vec2 roomTurn[${MAX_ROOMS}];
  uniform vec3 roomHalf[${MAX_ROOMS}], roomFill[${MAX_ROOMS}];
  uniform vec4 glowAt[${MAX_ROOMS * MAX_GLOWS}], glowFace[${MAX_ROOMS * MAX_GLOWS}];
  uniform vec3 glowFlux[${MAX_ROOMS * MAX_GLOWS}];
  ${share}
  vec3 roomFrame(vec3 v, vec2 turn) { return vec3(turn.x*v.x-turn.y*v.z, v.y, turn.y*v.x+turn.x*v.z); }
  // True indoors, with the irradiance there. Step off the surface first, so a wall's two faces
  // fall on either side of the box through its middle.
  bool roomLight(vec3 world, vec3 normal, out vec3 light) {
    light = vec3(0.);
    for (int i = 0; i < roomCount; i++) {
      vec3 n = roomFrame(normal, roomTurn[i]);
      vec3 p = roomFrame(world - roomAt[i].xyz, roomTurn[i]) + .02 * n;
      if (any(greaterThan(abs(p), roomHalf[i]))) continue;
      light = roomFill[i];
      int first = i * ${MAX_GLOWS}, last = first + int(roomAt[i].w);
      for (int k = first; k < last; k++) {
        vec3 face = glowFace[k].xyz;
        vec2 span = vec2(glowAt[k].w, glowFace[k].w);
        vec3 side = vec3(face.z, 0., -face.x);
        vec3 d = p - glowAt[k].xyz;
        float across = dot(d, side);
        d -= side * clamp(across, -span.x, span.x);
        d.y -= clamp(d.y, -span.y, span.y);
        float d2 = dot(d, d);
        d *= inversesqrt(d2 + 1e-6);
        // An open fire has no face, and spreads its light all round.
        float cosE = dot(face, face) > .5 ? dot(face, d) : .25;
        light += glowFlux[k] * glowShare(4. * span.x * span.y, d2, cosE, -dot(n, d));
      }
      return true;
    }
    return false;
  }`

const indoors = /* glsl */ `
  #include <lights_fragment_end>
  if (roomCount > 0) {
    vec3 roomE;
    vec3 roomP = (vec4(-vViewPosition, 0.) * viewMatrix).xyz + cameraPosition;
    if (roomLight(roomP, inverseTransformDirection(geometryNormal, viewMatrix), roomE)) {
      roomE *= RECIPROCAL_PI;
      reflectedLight.indirectDiffuse = roomE * material.diffuseContribution;
      reflectedLight.indirectSpecular = roomE * material.specularColorBlended;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect = roomE * material.clearcoatF0;
      #endif
    }
  }`

const vectors = <V>(n: number, make: () => V) => Array.from({ length: n }, make)

/** The rooms near the camera, as the shaders read them. */
function createRooms() {
  const uniforms = {
    roomCount: { value: 0 },
    roomAt: { value: vectors(MAX_ROOMS, () => new T.Vector4()) },
    roomTurn: { value: vectors(MAX_ROOMS, () => new T.Vector2()) },
    roomHalf: { value: vectors(MAX_ROOMS, () => new T.Vector3()) },
    roomFill: { value: vectors(MAX_ROOMS, () => new T.Color()) },
    glowAt: { value: vectors(MAX_ROOMS * MAX_GLOWS, () => new T.Vector4()) },
    glowFace: { value: vectors(MAX_ROOMS * MAX_GLOWS, () => new T.Vector4()) },
    glowFlux: { value: vectors(MAX_ROOMS * MAX_GLOWS, () => new T.Color()) },
  }
  const outside = darkness()
  type Slot = { room: Room | null; x: number; y: number; z: number; yaw: number; distance: number }
  const near = vectors(MAX_ROOMS, (): Slot => ({ room: null, x: 0, y: 0, z: 0, yaw: 0, distance: Infinity }))
  let count = 0
  const diffuse = new T.Color(), total = new T.Color(), centre = new T.Vector3()
  const up = T.Object3D.DEFAULT_UP
  const patched = new WeakSet<T.Material>()
  let hemisphere: T.HemisphereLight | undefined
  const local = new T.Vector3()
  return {
    uniforms,
    outside,
    /** The open fires burning now. */
    fires: [] as readonly OpenFire[],
    /** Read the light outside from the scene's own sky fill and sun. */
    follow(scene: T.Scene, sun: T.DirectionalLight, incident: T.Color) {
      if (hemisphere?.parent !== scene)
        hemisphere = scene.children.find((o): o is T.HemisphereLight => o instanceof T.HemisphereLight)
      if (!hemisphere) return
      outside.sky.copy(hemisphere.color).multiplyScalar(hemisphere.intensity)
      outside.ground.copy(hemisphere.groundColor).multiplyScalar(hemisphere.intensity)
      outside.sun.copy(sun.color).multiplyScalar(sun.intensity)
      outside.direction.subVectors(sun.position, sun.target.position).normalize()
      outside.exposedFor = incident.g
    },
    /** Start the frame's list of rooms. */
    begin() {
      count = 0
    },
    /** A room standing at a build's pose, `distance` from the eye. The nearest few are kept, nearest first. */
    offer(room: Room, pose: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }, distance: number) {
      if (count === MAX_ROOMS && distance >= near[count - 1].distance) return
      let i = count < MAX_ROOMS ? count++ : count - 1
      const slot = near[i]
      for (; i > 0 && near[i - 1].distance > distance; i--) near[i] = near[i - 1]
      near[i] = slot
      slot.room = room
      slot.x = pose.x
      slot.y = pose.y
      slot.z = pose.z
      slot.yaw = pose.yaw
      slot.distance = distance
    },
    /** Work out the light in the rooms offered. */
    commit() {
      uniforms.roomCount.value = count
      for (let i = 0; i < count; i++) {
        const { room, x, y, z, yaw } = near[i]
        const { min, max, glows } = room!
        centre.addVectors(min, max).multiplyScalar(0.5)
        uniforms.roomHalf.value[i].subVectors(max, min).multiplyScalar(0.5)
        uniforms.roomTurn.value[i].set(Math.cos(yaw), Math.sin(yaw))
        total.setScalar(0)
        let shining = 0
        for (const g of glows) {
          flux(g, yaw, outside, diffuse, total)
          if (shining === MAX_GLOWS || !(diffuse.r + diffuse.g + diffuse.b > 0)) continue
          const k = i * MAX_GLOWS + shining++
          uniforms.glowAt.value[k].set(g.at.x - centre.x, g.at.y - centre.y, g.at.z - centre.z, g.half.x)
          uniforms.glowFace.value[k].set(g.facing.x, g.facing.y, g.facing.z, g.half.y)
          uniforms.glowFlux.value[k].copy(diffuse)
        }
        for (const f of this.fires) {
          local.set(f.at.x - x, f.at.y - y, f.at.z - z).applyAxisAngle(up, -yaw)
          if (local.x < min.x || local.x > max.x || local.z < min.z || local.z > max.z || local.y < min.y - 0.3 || local.y > max.y) continue
          diffuse.copy(FIRELIGHT).multiplyScalar(f.lumens * scenePerLux(outside.exposedFor))
          total.add(diffuse)
          if (shining === MAX_GLOWS) continue
          const k = i * MAX_GLOWS + shining++
          uniforms.glowAt.value[k].set(local.x - centre.x, local.y + 0.35 - centre.y, local.z - centre.z, 0.15)
          uniforms.glowFace.value[k].set(0, 0, 0, 0.2)
          uniforms.glowFlux.value[k].copy(diffuse)
        }
        bounced(room!, total, uniforms.roomFill.value[i])
        centre.applyAxisAngle(up, yaw)
        uniforms.roomAt.value[i].set(x + centre.x, y + centre.y, z + centre.z, shining)
      }
    },
    /** Let a material be lit by the room it is in. Harmless to call twice. */
    light(m: T.Material) {
      if (!(m instanceof T.MeshStandardMaterial) || patched.has(m)) return
      patched.add(m)
      const prepare = m.onBeforeCompile, key = m.customProgramCacheKey() + '-room'
      m.customProgramCacheKey = () => key
      m.onBeforeCompile = (shader, renderer) => {
        prepare.call(m, shader, renderer)
        Object.assign(shader.uniforms, uniforms)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + pars)
          .replace('#include <lights_fragment_end>', indoors)
      }
      m.needsUpdate = true
    },
    /** Every material worn or carried by something that walks in and out. */
    lightAll(root: T.Object3D) {
      root.traverse((o) => {
        if (o instanceof T.Mesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) this.light(m)
      })
    },
  }
}

export const rooms = createRooms()
