import * as T from 'three'

// Both passes must lift the distant canopy and its skirts by the same amount.
export const liftCanopy = /* glsl */ `
  float distant = smoothstep(350.,980.,range);
  transformed.y += distant * biome.z * (11. + 8.*min(0.,grove.x));
`

export function terrainDepth() {
  return new T.ShaderMaterial({
    colorWrite: false,
    // Bias only this preliminary depth away from the eye. Allow for
    // projection rounding on steep slopes without changing the colour
    // shader's arithmetic or the final depth used by post-processing.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 2,
    vertexShader: /* glsl */ `
      attribute vec4 grove, biome;
      void main(){
        #include <begin_vertex>
        float range = length(cameraPosition-position);
        ${liftCanopy}
        #include <project_vertex>
      }`,
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.); }',
  })
}
