import * as T from 'three'

// Keep a broken silhouette against the sky past the main impostor ring.
// Reuse the forest's side-view atlas and the terrain's vertex buffers. At
// this range a projected spruce is only a few pixels wide at 1080p.
export function treeline(atlas: T.Texture) {
  const material = new T.PointsMaterial({ map: atlas, size: 20, alphaTest: 0.27 })
  material.onBeforeCompile = (shader) => {
    const vars = 'varying float treeId, opacityScale, light;\n'
    shader.vertexShader =
      vars +
      'attribute vec4 biome; attribute vec2 grove;\n' +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        float d=distance(position,cameraPosition);
        vec2 seed=fract(position.xz*vec2(.07271,.03825));
        float pick=fract(31.13*seed.x+18.7*seed.y);
        treeId=grove.x>pick?8.+floor(2.*pick):floor(7.99*pick);
        float height=13.+10.*seed.y;
        transformed.y+=height*.48;
        transformed.xz+=8.*(seed-.5);
        opacityScale=smoothstep(810.,1350.,d)*(1.-smoothstep(2800.,4700.,d));
        opacityScale*=smoothstep(.1,.51,biome.z)*(1.-grove.y);
        light=.56+pick*.29;
      `,
        )
        .replace(
          'gl_PointSize = size;',
          'gl_PointSize = height * (size/20.) * projectionMatrix[1][1];',
        )
        .replace(
          '#include <project_vertex>',
          `
        #include <project_vertex>
        if(opacityScale<.05) gl_Position=vec4(2.,2.,2.,1.);
      `,
        )
    shader.fragmentShader =
      vars +
      shader.fragmentShader.replace(
        '#include <map_particle_fragment>',
        `
      vec2 card=vec2(gl_PointCoord.x*2.-.5,gl_PointCoord.y);
      if(card.x<0. || card.x>1.) discard;
      vec2 uv=(vec2(mod(treeId,8.),floor(treeId/8.))*vec2(256.,512.)+vec2(6.)+card*vec2(244.,500.))/vec2(2048.,1152.);
      vec4 sampleColor=texture2D(map,vec2(uv.x,1.-uv.y),-.73);
      diffuseColor=vec4(sampleColor.rgb*light/max(.62,sampleColor.a),sampleColor.a*opacityScale);
    `,
      )
  }
  return (tile: T.Mesh, count: number) => {
    const geometry = new T.BufferGeometry()
    for (const name of ['position', 'biome', 'grove'])
      geometry.setAttribute(name, tile.geometry.getAttribute(name))
    geometry.setDrawRange(0, count)
    tile.geometry.addEventListener('dispose', () => geometry.dispose())
    const points = new T.Points(geometry, material)
    points.renderOrder = 2
    tile.add(points)
  }
}
