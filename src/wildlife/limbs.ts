import * as T from 'three'
import { stature, type Mammal } from './behavior'
import { joints, proportions } from './rig'

/** One species' leg for the distant mesh: hip, thigh, shin and ankle, then mesh units per rig unit. */
export function limb(s: Mammal) {
  const { size, thigh, shin } = proportions(s), { hip, ankle } = joints(s)
  return [new T.Vector4(hip, thigh, shin, ankle), size / stature[s]] as const
}

/**
 * The walk, trot and gallop of the close rig, for the distant mesh. `limbs.test.ts` holds the two
 * together. Each vertex follows the joints above and below it, so the leg bends without bones.
 */
export const limbs = /* glsl */ `
  uniform vec4 limb;
  uniform float joint;
  // How far one foot is ahead of its shoulder, and how far it is off the ground.
  vec2 footAt(float side, float front, float place, float speed) {
    float gait = smoothstep(0., 1., speed);
    float gallop = smoothstep(4., 9., speed);
    float stride = 1.3 + 3.5 * smoothstep(0., 12., speed);
    float contact = min(.56 - .32 * gallop, 1.32 * (limb.y + limb.z) / stride);
    float lead = max(side, 0.) * 3.14159265 * (1. - .84 * gallop) + front * (1.61 + 1.39 * smoothstep(1., 4., speed));
    float phase = fract((place + lead) / 6.2831853);
    float swing = max(0., (phase - contact) / (1. - contact));
    float ahead = swing > 0. ? -cos(3.14159265 * swing) : 1. - 2. * phase / contact;
    float up = sin(3.14159265 * swing);
    return vec2(gait * ahead * stride * contact * .5, gait * up * up);
  }
  // Height above the ground and distance ahead of the knee. Fore wrists fold back, hocks forward.
  vec2 kneeAt(float front, float ahead, float drop) {
    float upright = min(drop, sqrt((limb.y + limb.z) * (limb.y + limb.z) - ahead * ahead));
    float span = upright * upright + ahead * ahead;
    float bend = min(1., (span + limb.y * limb.y - limb.z * limb.z) / (2. * limb.y * sqrt(span)));
    float turn = atan(ahead, upright) + (front * 2. - 1.) * acos(bend);
    return vec2(-limb.y * cos(turn) + limb.w + upright, limb.y * sin(turn));
  }
  // Up and ahead, in mesh units.
  vec2 limbOffset(vec3 at, float leg, vec2 phase) {
    float gallop = smoothstep(4., 9., phase.y);
    float bob = smoothstep(0., 1., phase.y) * (.021 * sin(phase.x * 2.) + gallop * .06 * sin(phase.x));
    if (leg == 0. || phase.y <= 0.) return vec2(bob * joint, 0.);
    float front = step(0., at.z);
    vec2 foot = footAt(sign(at.x), front, phase.x, phase.y);
    foot.y *= .134 + gallop * .162;
    float drop = limb.x - limb.w;
    vec2 knee = kneeAt(front, foot.x, drop + bob - foot.y) + vec2(foot.y, 0.) - kneeAt(front, 0., drop);
    float y = at.y / joint;
    float shank = clamp((limb.x - limb.y - y) / limb.z, 0., 1.);
    float thigh = clamp((limb.x - y) / limb.y, 0., 1.);
    return joint * mix(mix(vec2(bob, 0.), knee, thigh), foot.yx, shank);
  }
`
