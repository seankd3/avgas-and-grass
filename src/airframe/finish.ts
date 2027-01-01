import * as T from 'three'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { loaded } from '../env/snowCover'
import { random } from '../land'
import { beads, dropClock, dropLib } from '../weather/wetSurface'
import { treat } from './paint'
import { chord, dihedral, leadingZ, section } from './planform'
import { wrecked } from './wreck'

// What the airplane's outer paint, bare metal and acrylic mirror: the sky of the hour and the weather
// over the ground as it lies, with a dark line of trees between. The sun's own glint comes from its
// light. It takes the place of a reflection map, which would show one day's sky in every weather.
const outdoors = /* glsl */ `
  #ifdef WX_CLOUD_LIGHT
    // How much of the sky the wing leaves in view: little for what hangs close under it.
    float wxOpen=1.;
    vec3 wxGround(){ return wxLight*mix(vec3(.085,.08,.062),vec3(.55,.59,.64),max(smoothstep(0.,.03,wxLying.x),.7*wxSnow)); }
    // The sky and ground as a dull surface gathers them.
    vec3 wxAround(vec3 d,float soft){
      vec3 up=normalize(vec3(d.x,max(d.y,0.)+.05+.6*soft,d.z));
      vec3 blue=skyScatter(up)*gain;
      // Its lobe takes in the pale sky round the horizon as well as the blue overhead.
      blue=mix(blue,vec3(dot(blue,vec3(.25,.55,.2))),.25+.35*soft);
      vec3 sky=mix(blue,wxLight*wxAirColor(0.)*(.74+.4*up.y),max(wxHaze.w,.6*smoothstep(.1,.7,wxDeck.z)));
      return mix(wxGround(),sky*wxOpen,smoothstep(-.7*soft,1.3*soft,d.y));
    }
    // And as a polished one shows them. Close things mirror each other too, which this leaves out.
    vec3 wxMirrored(vec3 d,float rough){
      float soft=.012+rough*rough*1.1;
      if(soft>.2) return wxAround(d,min(1.,soft));
      vec3 up=normalize(vec3(d.x,max(d.y,0.)+.02+.5*soft,d.z));
      // Banks of cloud, drawn together toward the horizon.
      float bank=textureLod(wxField,up.xz/(up.y+.2)*.13,2.+9.*soft).b;
      vec3 grey=wxLight*wxAirColor(0.);
      vec3 sky=mix(skyScatter(up)*gain,grey*(1.35-.5*bank),smoothstep(.72-.6*wxDeck.z,.86-.5*wxDeck.z,bank)*smoothstep(0.,.12,wxDeck.z));
      sky=mix(sky,grey*(.6+.4*up.y+.36*bank),wxHaze.w);
      float white=smoothstep(0.,.03,wxLying.x);
      vec2 way=d.xz*inversesqrt(max(1e-4,dot(d.xz,d.xz)));
      float tops=.015+.11*textureLod(wxField,way*1.7,1.+9.*soft).b;
      vec3 trees=wxLight*mix(vec3(.028,.034,.022),vec3(.2,.22,.24),.6*white);
      return mix(mix(wxGround()*mix(1.25,1.,white),trees,smoothstep(-.03-soft,-.01+soft,d.y)),sky*wxOpen,smoothstep(tops-soft,tops+soft,d.y));
    }
  #endif
`
// The middle of the wing's thickness, half way back and brought in to the centre line.
const wingMid = ((section(1, 0.5, 1, false).y + section(1, 0.5, -1, false).y) / 2 - dihedral).toFixed(4)
export const mirrored = <M extends T.MeshStandardMaterial>(paint: M, solid = true): M => {
  paint.envMap = null
  return treat(paint, 'outdoors', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${outdoors}\nvoid main() {`)
      .replace('#include <lights_fragment_maps>', `
        #ifdef WX_CLOUD_LIGHT
          ${solid ? `{
            vec3 at=(cameraPosition-wxMudFrame[3].xyz+wxRay)*mat3(wxMudFrame);
            // The middle line is arched: it falls away to the trailing edge and round the nose.
            float aft=clamp((at.z- ${leadingZ.toFixed(3)})/${chord.toFixed(3)},0.,1.), arch=(.032-.13*(aft-.33)*(aft-.33))*smoothstep(0.,.06,aft)-.0282;
            // What stands between the skins is shut in too, all but the tops of the ribs.
            float inside=${(0.155 * chord).toFixed(3)}*sqrt(aft)*(1.-aft), under=at.y-${wingMid}-${dihedral.toFixed(4)}*abs(at.x)-${chord.toFixed(3)}*arch;
            wxOpen=1.-.94*smoothstep(-.4,-.15,under)*smoothstep(.6*inside+.004,.35*inside-.004,under)*smoothstep(.43,.5,abs(at.x))*step(${leadingZ.toFixed(3)},at.z)*step(at.z,${(leadingZ + chord).toFixed(3)});
          }` : ''}
          iblIrradiance+=PI*wxAround(inverseTransformDirection(geometryNormal,viewMatrix),1.);
          radiance+=wxMirrored(inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix),material.roughness);
          #ifdef USE_CLEARCOAT
            clearcoatRadiance+=wxMirrored(inverseTransformDirection(reflect(-geometryViewDir,geometryClearcoatNormal),viewMatrix),material.clearcoatRoughness);
          #endif
        #endif
        #include <lights_fragment_maps>`)
  })
}

// A tileable smooth field: a few sine waves per axis, so the 512 px tile
// wraps without a seam at any UV scale the airframe uses.
function waves(x: number, y: number, k: [number, number, number][]) {
  let sum = 0
  for (const [a, b, phase] of k) sum += Math.sin(a * x + b * y + phase)
  return sum / k.length
}

// Soft cells a few texels across: white noise rounded by box blurs that wrap.
function cells(size: number, seed: number, radius: number, passes: number) {
  const rand = random(seed),
    field = new Float32Array(size * size)
  for (let i = 0; i < field.length; i++) field[i] = rand() - 0.5
  for (let pass = 0; pass < passes; pass++)
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ]) {
      const from = field.slice()
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          let sum = 0
          for (let k = -radius; k <= radius; k++)
            sum += from[((y + k * dy + size) % size) * size + ((x + k * dx + size) % size)]
          field[y * size + x] = sum / (2 * radius + 1)
        }
    }
  return field
}

// Linear data maps: R is height for the pre-baked normal, G scales roughness.
function surface(size: number, height: (x: number, y: number) => number, gloss: (x: number, y: number) => number, strength: number) {
  const c = canvas(size),
    data = c.createImageData(size, size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) data.data.set([height(x, y), gloss(x, y), 0, 255], 4 * (size * y + x))
  c.putImageData(data, 0, 0)
  const roughness = new T.CanvasTexture(c.canvas)
  roughness.wrapS = roughness.wrapT = T.RepeatWrapping
  return { roughness, normal: normalMapFromCanvas(c, strength, true) }
}

// Start part-specific normal bakes with the same paint tooth between
// fasteners, stitching and edge tapes. The source is surface()'s RG tile.
export function baseRelief(paint: T.MeshStandardMaterial, width: number, height = width) {
  const c = canvas(width, height)
  c.fillStyle = c.createPattern(paint.roughnessMap!.image as HTMLCanvasElement, 'repeat')!
  c.fillRect(0, 0, width, height)
  return c
}

// Enamel on formed metal: a fine orange peel under a hard clearcoat. Gloss
// varies only a little, so the sky stays a narrow strip that the peel and the
// panel's curvature break up.
function orangePeel() {
  const size = 512,
    peel = cells(size, 736, 2, 2),
    turn = (2 * Math.PI) / size
  return surface(
    size,
    (x, y) => 128 + peel[y * size + x] * 70,
    (x, y) =>
      158 +
      14 *
        waves(x * turn, y * turn, [
          [2, 1, 0.3],
          [-1, 3, 1.9],
          [5, 2, 4.1],
        ]),
    0.45,
  )
}

// Doped fabric: the dope fills the weave, but its thickness and the shrink
// between tapes vary slowly. Matte roughness spreads the sky into a broad soft
// band. The height is a faint, irregular cloth tooth with no repeating cell.
function dope() {
  const size = 256,
    tooth = cells(size, 915, 1, 1),
    turn = (2 * Math.PI) / size
  return surface(
    size,
    (x, y) => 128 + tooth[y * size + x] * 34,
    (x, y) =>
      219 +
      12 *
        waves(x * turn, y * turn, [
          [1, 2, 0.8],
          [3, -1, 2.6],
          [2, 4, 5.2],
        ]),
    0.6,
  )
}

// Acrylic from outside. The sheet itself is almost clear, so its opacity is
// whatever it reflects: faint face-on, a bright sky where it curves away.
// One-sided, because the cabin draws its own view out through the panes.
function glazing() {
  const glass = new T.MeshStandardMaterial({
    color: 0x0c1412, roughness: 0.06, metalness: 0, transparent: true, depthWrite: false,
  })
  return treat(mirrored(glass, false), 'outer-glazing', (shader) => {
    shader.uniforms.wxClock = dropClock
    shader.vertexShader = 'varying vec3 paneAt, paneOut;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      paneAt=position; paneOut=normal;`)
    shader.fragmentShader = `
      varying vec3 paneAt, paneOut;
      uniform mat3 normalMatrix;
      #ifdef WX_CLOUD_LIGHT
        ${dropLib}
      #endif
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
      float facing = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
      // Both faces of the sheet give back their Fresnel share, the far one's dimmed by the near, and the
      // tint takes a little more from what stands behind. Light given back was not let through.
      float face = .04 + .96 * pow(1. - facing, 5.), back = 2. * face / (1. + face);
      vec3 shine = reflectedLight.directSpecular + 2. / (1. + face) * reflectedLight.indirectSpecular;
      float cover = clamp(.05 + back, 0., .9);
      outgoingLight = shine / cover;
      #ifdef WX_CLOUD_LIGHT
        float wide = length(fwidth(paneAt));
        if (wxHaze.z > .02 && wide < .006) {
          vec4 drop = wxDrops(paneAt, normalize(paneOut), wxHaze.z * (1. - wxRoofed(wxAircraft)), wide);
          if (drop.w > 0.) {
            // A drop turns the view through it upside down: dark at the top, where it looks at the
            // ground and the cabin, and bright with sky along its foot. Its skin mirrors the sky above.
            vec3 lean = inverseTransformDirection(normalMatrix * drop.xyz, viewMatrix);
            vec3 out_ = normalize(inverseTransformDirection(normal, viewMatrix) + lean * max(1., length(drop.xyz)));
            vec3 ray = normalize(wxRay);
            float glance = .03 + .97 * pow(1. - clamp(-dot(ray, out_), 0., 1.), 5.);
            vec3 water = .75 * wxAround(vec3(0., 1., 0.), .5) * smoothstep(.1, .95, -drop.y - .5 * drop.z) + .05 * wxLight + glance * wxMirrored(reflect(ray, out_), .02);
            outgoingLight = mix(outgoingLight, water, drop.w);
            cover = mix(cover, .62, drop.w);
          }
        }
      #endif
      diffuseColor.a = cover;
      #include <opaque_fragment>`)
  })
}

/** The doped fabric's name, which the paints made from it for each part keep: what can tear, and take tape. */
export const cloth = 'Doped fabric'

// The sun's map is coarse beside a curved skin a few centimetres off its own outline: seen on foot
// one of its squares covers a hand. Read it from as far off the surface as a tilted square is deep,
// or the skin draws bands of shade across itself.
const seat = 'directionalLightShadows[ i ].shadowNormalBias'
const row = [0, 1, 2].map((k) => `directionalShadowMatrix[ i ][ ${k} ].z`).join(', ')
const shadeSeat = T.ShaderChunk.shadowmap_vertex.replace(seat, `${seat} * (1. + 3.4 * length(cross(shadowWorldNormal, normalize(vec3(${row})))))`)

/** How the airframe's own skin takes light. `lined`: its back shows, bare cloth with the paint only a shadow through it. */
export function skinned<M extends T.MeshStandardMaterial>(paint: M, lined = false): M {
  // Its lining stands a centimetre behind it, less than the depth buffer can tell apart at a hundred
  // metres. A few of the buffer's own steps toward the eye keep the skin in front at any distance.
  paint.polygonOffset = true
  paint.polygonOffsetUnits = -4
  treat(paint, 'airframe-skin', (shader) => {
    shader.uniforms.wxClock = dropClock
    shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', shadeSeat)
    shader.fragmentShader = beads(shader.fragmentShader)
  })
  wrecked(paint, paint.name === cloth)
  if (!lined) return paint
  return treat(paint, 'airframe-lined', (shader) => {
    shader.fragmentShader = '#define SKIN_LINED\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(.4, .27, .1) * mix(.72, 1., smoothstep(.02, .3, diffuseColor.g));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (!gl_FrontFacing) roughnessFactor = .96;`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          if (!gl_FrontFacing) material.clearcoat = 0.;
        #endif`)
  })
}

export function exteriorFinishes(cabin: Finishes): Finishes {
  const peel = orangePeel(),
    weave = dope()
  const fogged = <M extends T.Material>(src: M): M => {
    const copy = src.clone() as M
    if ('fog' in copy) (copy as M & { fog: boolean }).fog = true
    return copy
  }
  // Fabric and metal share the colour. The difference is in the surface:
  // enamel on formed metal is hard and glossy under a sharp clearcoat, doped
  // fabric is satin with no separate coat.
  const enamel = mirrored(loaded(fogged(cabin.yellow)))
  enamel.color.setHex(0xffb012)
  enamel.metalness = 0
  enamel.roughness = 0.5
  enamel.roughnessMap = peel.roughness
  enamel.clearcoat = 0.85
  enamel.clearcoatRoughness = 0.13
  enamel.clearcoatRoughnessMap = null
  enamel.normalMap = peel.normal
  enamel.normalScale = new T.Vector2(1, 1)
  // The finish coats on the fabric are flatted and buffed: the same colour
  // under a thinner, softer gloss.
  const linen = enamel.clone()
  linen.name = cloth
  linen.roughness = 0.62
  linen.roughnessMap = weave.roughness
  linen.clearcoat = 0.5
  linen.clearcoatRoughness = 0.24
  linen.normalMap = weave.normal
  // Exterior fittings see the same sky as the enamel. Preserve the cabin's
  // warm window reflections on the cockpit controls and the inside glass.
  const metal = mirrored(loaded(fogged(cabin.metal))), rim = mirrored(fogged(cabin.rim)), glass = glazing(),
    polish = mirrored(fogged(cabin.polish))
  polish.roughnessMap = null
  metal.color.setHex(0xc8c7c1)
  metal.roughness = 0.51
  return {
    ...cabin,
    // Separate exterior hardware from interior panel/controls so cockpit materials
    // skip wxIntegrate while struts, gear, tires, glazing and engine still fog in exterior views.
    metal,
    rim,
    seal: fogged(cabin.seal),
    rubber: loaded(fogged(cabin.rubber)),
    red: loaded(fogged(cabin.red)),
    glass,
    polish,
    linen: skinned(linen),
    yellow: skinned(enamel),
  }
}
