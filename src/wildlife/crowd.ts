import * as T from 'three'
import { smooth } from '../land'
import { temporalSurface } from '../render/post/surface'
import type { Mammal } from './behavior'
import { boneCount, limb, type Carriage } from './bones'
import { grainTexture } from './coat'
import { designs } from './designs'
import type { Animal } from './habitat'
import { skins } from './pack'
import { rig } from './rig'
import type { Mesh } from './sculpt'

// Every mammal in sight, drawn a whole kind at a time. Each one's pose is a row of a texture that its
// skin looks its bones up in, so a herd costs one draw for each distance it is seen from. An animal
// holds its row for as long as it is in sight, and one far off is posed again only now and then.

const most = 256
/** Three texels to a bone, then one for what sets this animal apart: form, warmth, brightness, wet. */
const width = boneCount * 3 + 1

const skinning = /* glsl */ `
  attribute vec2 who;
  attribute vec4 surface, joints, weights;
  uniform highp sampler2D herd;
  vec4 boneX, boneY, boneZ, traits;
  void stand() {
    int row = int(who.x);
    boneX = boneY = boneZ = vec4(0.);
    for (int k = 0; k < 4; k++) {
      if (weights[k] <= 0.) continue;
      int bone = int(joints[k]) * 3;
      boneX += weights[k] * texelFetch(herd, ivec2(bone, row), 0);
      boneY += weights[k] * texelFetch(herd, ivec2(bone + 1, row), 0);
      boneZ += weights[k] * texelFetch(herd, ivec2(bone + 2, row), 0);
    }
    traits = texelFetch(herd, ivec2(${boneCount * 3}, row), 0);
  }
  vec3 placed(vec3 p) {
    // Horn that other animals of its kind carry, and hair too fine to see from here, shrink to nothing.
    int only = int(surface.z * 255. + .5);
    if ((only != 0 && (only & int(traits.x)) == 0) || surface.w > who.y) return vec3(0.);
    vec4 at = vec4(p, 1.);
    return vec3(dot(boneX, at), dot(boneY, at), dot(boneZ, at));
  }
`

function pelt(herd: T.IUniform, unit: number, grain: T.Texture, snow: T.IUniform) {
  const material = new T.MeshPhongMaterial({ side: T.DoubleSide })
  temporalSurface(material, { reactive: 1 })
  material.customProgramCacheKey = () => 'pelt'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { herd, peltNoise: { value: grain }, unit: { value: unit }, snow })
    const varyings = 'varying vec3 localCoat, coatOut; varying vec4 coatColor; varying vec3 coatFinish;\n'
    shader.vertexShader = varyings + 'attribute vec4 pelt; uniform float unit;\n' + skinning + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `
        stand();
        vec3 objectNormal = vec3(dot(boneX.xyz, normal), dot(boneY.xyz, normal), dot(boneZ.xyz, normal));
      `)
      .replace('#include <begin_vertex>', `
        vec3 transformed = placed(position);
        localCoat = position / unit;
        coatOut = normal;
        coatColor = vec4(pelt.rgb * pelt.rgb * traits.z * vec3(1. + .16 * traits.y, 1., 1. - .2 * traits.y), pelt.a);
        coatFinish = vec3(surface.x, traits.w * (1. - smoothstep(.25, .8, localCoat.y)), surface.y);
      `)
    shader.fragmentShader = varyings + 'uniform sampler2D peltNoise; uniform float snow;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        // Comb the fine grain along the lay of the coat, down and back, in the animal's own space so that it moves
        // with it. Look at the hairs from the side, from above and end on, and take whichever faces this bit of
        // skin, so that none is ever drawn out into a long line.
        const mat2 lie = mat2(.79,-.61,.61,.79);
        vec3 hair = vec3(localCoat.x, localCoat.yz*lie), facing = vec3(coatOut.x, coatOut.yz*lie);
        facing = pow(abs(facing), vec3(5.));
        facing /= facing.x+facing.y+facing.z+1.e-4;
        vec2 st = localCoat.xy + localCoat.z * vec2(-.69,.48);
        float clump = texture2D(peltNoise, st * .083).r;
        const vec2 comb = vec2(3.1,.42);
        float part = clump*.008;
        float strand = facing.x*texture2D(peltNoise, vec2(hair.y+part,hair.z)*comb).r
          + facing.y*texture2D(peltNoise, vec2(hair.x+part,hair.z)*comb).r
          + facing.z*texture2D(peltNoise, vec2(hair.x+part,hair.y)*comb*vec2(1.,2.)).r;
        float fuzz = texture2D(peltNoise, st*3.6).r;
        float keratin = smoothstep(.05,.28,coatFinish.x);
        float damp = coatFinish.y * (1.-keratin);
        float fleck = (.48 + .72*strand + .32*fuzz) * (.88 + .24*clump);
        diffuseColor.rgb *= coatColor.rgb * mix(fleck, .89+.22*fuzz, keratin) * (1.-.55*damp);
        // Its coat keeps its warmth in so well that snow lies on it: along the back, on the neck and the brow, and
        // between the hairs lower down. Horn and hoof carry only a dusting.
        float upward = inverseTransformDirection(normalize(vNormal),viewMatrix).y;
        // It ends in drifts along the flank, whatever way the hair runs there.
        vec2 along = vec2(localCoat.z, localCoat.y+localCoat.x);
        float drift = .6*texture2D(peltNoise, along*vec2(.031,.07)).r + .4*texture2D(peltNoise, along*vec2(.13,.19)+.37).r;
        float lying = snow * smoothstep(.95-.75*snow, 1.15-.3*snow, upward + .4*(drift-.5) + .3*(strand-.5) + .25*(fuzz-.5)) * (1.-.6*keratin) * (1.-damp);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.8,.84,.9), .93*lying);
      `)
      .replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        // Both sides of a hair use the outward normal of the skin. Keep it finite, or a
        // single pixel turns into a glowing speck once bloom spreads it.
        normal = vNormal*inversesqrt(max(1.e-6,dot(vNormal,vNormal)));
      `)
      .replace('#include <lights_phong_fragment>', `
        #include <lights_phong_fragment>
        float gloss = max(coatFinish.x, damp*.4);
        material.specularShininess = 9.+gloss*gloss*214.;
        material.specularColor = vec3(.012 + .074*gloss*gloss);
        material.specularStrength = .3 + gloss*.7;
      `)
      .replace('#include <opaque_fragment>', `
        // Under the belly and between the legs little of the sky gets in.
        float open = coatColor.a;
        outgoingLight = reflectedLight.indirectDiffuse * mix(.4, 1., open) + reflectedLight.directDiffuse * mix(.65, 1., open)
          + (reflectedLight.directSpecular + reflectedLight.indirectSpecular) * open + totalEmissiveRadiance;
        float rim = 1.-min(1.,abs(dot(normal,geometryViewDir)));
        vec3 skyRay = inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
        float sky = smoothstep(.02,.19,skyRay.y);
        vec3 skyLight = ambientLightColor;
        #if NUM_HEMI_LIGHTS > 0
          for (int i = 0; i < NUM_HEMI_LIGHTS; i++) skyLight += hemisphereLights[i].skyColor;
        #endif
        outgoingLight += skyLight * vec3(.75,.88,1.) * sky * (.035+.19*pow(rim,4.)) * gloss * gloss;
        float scatter = rim*rim * (1.-keratin) * (1.-.72*damp) * (.5 + .6*coatFinish.z + .35*strand) * open;
        outgoingLight += reflectedLight.indirectDiffuse * scatter * .4;
        #if NUM_DIR_LIGHTS > 0
          // Three evaluates directional lights last. Reuse the sun after cloud and shadow attenuation.
          float backlit = smoothstep(-.2,.88,-dot(geometryViewDir,directLight.direction));
          float wrap = smoothstep(-.55,.32,dot(normal,directLight.direction));
          outgoingLight += directLight.color * scatter * wrap * (.006+.036*backlit)
            * (vec3(.36,.29,.23)+sqrt(max(diffuseColor.rgb,0.)));
        #endif
        #include <opaque_fragment>
      `)
  }
  return material
}

function silhouette(herd: T.IUniform) {
  const material = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  material.customProgramCacheKey = () => 'pelt-shadow'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.herd = herd
    shader.vertexShader = skinning + shader.vertexShader.replace('#include <begin_vertex>', 'stand();\nvec3 transformed = placed(position);')
  }
  return material
}

/** The sun's shadow map cannot show single feet. This darkens the ground under each, on the same slope. */
function footing(herd: T.IUniform, species: Mammal) {
  const { frame } = designs[species], unit = frame.unit, feet = [0, 1, 2, 3].map((i) => {
    const [x, y, z] = (i > 1 ? frame.fore : frame.hind)[2]
    return new T.Vector3(i % 2 ? x : -x, y, z)
  })
  return new T.ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    uniforms: { herd, feet: { value: feet }, size: { value: new T.Vector2(unit, species === 'bear' ? 0.17 : 0.125 * unit) } },
    vertexShader: `
      attribute vec2 who;
      uniform highp sampler2D herd;
      uniform vec3 feet[4];
      uniform vec2 size;
      varying vec2 ground;
      varying vec4 hind, fore, down;
      void main(){
        for (int i = 0; i < 4; i++) {
          int bone = (${limb(0, 2)} + i * 3) * 3, row = int(who.x);
          vec4 at = vec4(feet[i], 1.);
          vec3 foot = vec3(dot(texelFetch(herd, ivec2(bone, row), 0), at), dot(texelFetch(herd, ivec2(bone + 1, row), 0), at), dot(texelFetch(herd, ivec2(bone + 2, row), 0), at));
          if (i < 2) hind[i * 2] = foot.x, hind[i * 2 + 1] = foot.z; else fore[i * 2 - 4] = foot.x, fore[i * 2 - 3] = foot.z;
          down[i] = 1. - smoothstep(.01, .1, (foot.y - feet[i].y) / size.x);
        }
        vec3 p = position * vec3(size.x, 1., size.x);
        ground = p.xz;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      varying vec2 ground;
      varying vec4 hind, fore, down;
      uniform vec2 size;
      float under(vec2 foot) {
        vec2 offset = (ground - foot) * vec2(1.,.73) / size.y;
        return .63 * exp(-1.56*dot(offset,offset));
      }
      void main(){
        vec2 belly = ground / size.x * vec2(1.65,.91);
        float shade = .29 * exp(-2.6*dot(belly,belly)) + down.x * under(hind.xy) + down.y * under(hind.zw) + down.z * under(fore.xy) + down.w * under(fore.zw);
        gl_FragColor = vec4(.024,.018,.016,min(.79,shade));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

type Level = { mesh: T.InstancedMesh; who: T.InstancedBufferAttribute }
export function crowd(parent: T.Object3D) {
  const snow = { value: 0 }, grain = grainTexture(), kinds = new Map<Mammal, ReturnType<typeof kind>>()
  function kind(species: Mammal) {
    const { frame, forms } = designs[species], bones = new Float32Array(width * most * 4), texture = new T.DataTexture(bones, width, most, T.RGBAFormat, T.FloatType)
    texture.needsUpdate = true
    const herd = { value: texture }, material = pelt(herd, frame.unit, grain, snow), shadow = silhouette(herd), levels: (Level | undefined)[] = []
    const instanced = (g: T.BufferGeometry, m: T.Material): Level => {
      const mesh = new T.InstancedMesh(g, m, most), who = new T.InstancedBufferAttribute(new Float32Array(most * 2), 2).setUsage(T.DynamicDrawUsage)
      g.setAttribute('who', who)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.count = 0
      mesh.visible = false
      mesh.frustumCulled = false // Each animal has already been tested against the view.
      parent.add(mesh)
      return { mesh, who }
    }
    const dim = footing(herd, species), feet = instanced(new T.PlaneGeometry(2, 3.6).rotateX(-Math.PI / 2).translate(0, 0.009, 0), dim)
    // Whose each row is, where that animal stood when it was posed, and the last pass that drew it.
    const rows = new Map<Animal, number>(), free = Array.from({ length: most }, (_, i) => most - 1 - i)
    const stands = Array.from({ length: most }, () => new T.Matrix4()), drawn = new Uint32Array(most), moved = new T.Matrix4()
    // Rows that the card has yet to see.
    const stale = new Set<number>()
    texture.onUpdate = () => stale.clear()
    let pass = 0
    const place = ({ mesh, who }: Level, pose: T.Matrix4, row: number, hair: number) => {
      const i = mesh.count++
      mesh.setMatrixAt(i, pose)
      who.setXY(i, row, hair)
    }
    function stand(a: Animal, row: number, matrix: T.Matrix4, wanted: number, hair: number) {
      // Whatever has come in so far, the nearest to what is wanted.
      let level = wanted
      while (level < skins.length && !levels[level]) level++
      while (level >= 0 && !levels[level]) level--
      if (level < 0) return
      drawn[row] = pass
      place(levels[level]!, matrix, row, hair)
      if (wanted < 2 && a.brain.hp) place(feet, matrix, row, 0)
    }
    return {
      add(level: number, { position, normal, color, surface, joints, weights, index, skin }: Mesh) {
        const g = new T.BufferGeometry()
        g.setAttribute('position', new T.BufferAttribute(position, 3))
        g.setAttribute('normal', new T.BufferAttribute(normal, 4, true))
        g.setAttribute('pelt', new T.BufferAttribute(color, 4, true))
        g.setAttribute('surface', new T.BufferAttribute(surface, 4, true))
        g.setAttribute('joints', new T.BufferAttribute(joints, 4))
        g.setAttribute('weights', new T.BufferAttribute(weights, 4, true))
        g.setIndex(new T.BufferAttribute(index, 1))
        const made = (levels[level] = instanced(g, material)), { mesh } = made
        mesh.name = `${species} ${level}`
        mesh.castShadow = mesh.receiveShadow = true
        mesh.customDepthMaterial = shadow
        // Single hairs are finer than the shadow map can show.
        mesh.onBeforeShadow = () => g.setDrawRange(0, skin)
        mesh.onBeforeRender = () => g.setDrawRange(0, Infinity)
      },
      begin() {
        pass++
        for (const level of [...levels, feet]) if (level) level.mesh.count = 0
      },
      /** `hair` is the share of its hairs that show. */
      draw(a: Animal, how: Carriage, matrix: T.Matrix4, time: number, wanted: number, hair: number, wet: number) {
        let row = rows.get(a)
        if (row === undefined) {
          if (!free.length) return
          rows.set(a, (row = free.pop()!))
        }
        const form = forms[a.form], at = row * width * 4
        rig(species).pose(a.brain, time, a.scale, how, form.shape, bones, at)
        const { nerve } = a.brain, tint = (nerve * 7.13) % 1
        bones.set([1 << a.form, tint * 2 - 1, 0.8 + 0.36 * nerve, wet], at + boneCount * 12)
        stale.add(row)
        stand(a, row, stands[row].copy(matrix), wanted, hair)
      },
      /** Draws one as it was last posed, moved on by so much. False when it has not been in sight. */
      keep(a: Animal, x: number, y: number, z: number, wanted: number, hair: number) {
        const row = rows.get(a)
        if (row === undefined) return false
        const { elements: e } = moved.copy(stands[row])
        e[12] += x
        e[13] += y
        e[14] += z
        stand(a, row, moved, wanted, hair)
        return true
      },
      finish() {
        for (const [a, row] of rows)
          if (drawn[row] !== pass) {
            rows.delete(a)
            free.push(row)
          }
        if (stale.size) {
          texture.clearUpdateRanges()
          // One range uploads one row at most.
          for (const row of stale) texture.addUpdateRange(row * width * 4, width * 4)
          texture.needsUpdate = true
        }
        for (const level of [...levels, feet]) if (level) {
          const { mesh, who } = level
          mesh.visible = mesh.count > 0
          if (!mesh.count) continue
          for (const [attribute, each] of [[mesh.instanceMatrix, 16], [who, 2]] as const) {
            attribute.clearUpdateRanges()
            attribute.addUpdateRange(0, mesh.count * each)
            attribute.needsUpdate = true
          }
        }
      },
      dispose() {
        for (const level of [...levels, feet]) {
          level?.mesh.geometry.dispose()
          level?.mesh.dispose()
        }
        for (const m of [material, shadow, dim]) m.dispose()
        texture.dispose()
      },
    }
  }
  return {
    add(species: Mammal, level: number, mesh: Mesh) {
      if (!kinds.has(species)) kinds.set(species, kind(species))
      kinds.get(species)!.add(level, mesh)
    },
    /** `lying` is how much snow lies on their backs, 0 to 1. */
    begin(lying = 0) {
      snow.value = lying
      for (const k of kinds.values()) k.begin()
    },
    draw(a: Animal, ...rest: [how: Carriage, matrix: T.Matrix4, time: number, level: number, hair: number, wet: number]) { kinds.get(a.brain.species as Mammal)?.draw(a, ...rest) },
    keep(a: Animal, ...rest: [x: number, y: number, z: number, level: number, hair: number]) { return kinds.get(a.brain.species as Mammal)?.keep(a, ...rest) ?? false },
    finish() { for (const k of kinds.values()) k.finish() },
    dispose() {
      for (const k of kinds.values()) k.dispose()
      grain.dispose()
    },
  }
}

/** Which skin suits an animal of this height at this distance, and how much of its hair still shows. */
export function detail(distance: number, height: number) {
  const away = distance / Math.sqrt(height)
  return { level: away < 15 ? 0 : away < 48 ? 1 : away < 130 ? 2 : 3, hair: 1 - 0.85 * smooth(7, 15, away) }
}
