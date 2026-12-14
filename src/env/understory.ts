import * as T from 'three'
import { shadeSpan } from './shade'

// Low brush, snag debris and rocks share one static batch per 128 m plot.
// The parent remains resident as the finer ground under it subdivides.
export function understory(branches: T.Texture, shadows: T.Texture) {
  const mat = new T.MeshBasicMaterial({
    map: branches,
    vertexColors: true,
    side: T.DoubleSide,
    alphaToCoverage: true,
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.treeShade = { value: shadows }
    shader.vertexShader =
      'uniform sampler2D treeShade; varying float coverFade;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `
        #include <color_vertex>
        float d = distance(cameraPosition,position);
        coverFade = 1.-smoothstep(140.,218.,d);
        float shade = textureLod(treeShade,position.xz/${shadeSpan}.,0.).r;
        vColor.rgb *= .29+.71*shade;
      `,
      )
    shader.fragmentShader =
      'varying float coverFade;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec4 spray = texture2D(map,vMapUv);
        if(vMapUv.x>0.) {
          diffuseColor.rgb *= spray.rgb / max(.38,spray.a);
          diffuseColor.a *= smoothstep(.06,.69,spray.a);
        }
        diffuseColor.a *= coverFade;
        if(diffuseColor.a < .07) discard;
      `,
      )
  }
  return mat
}
