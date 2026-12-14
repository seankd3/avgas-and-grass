import * as T from 'three'
import { altitude, feeder, headwaters, smooth, type Source } from '../../land'

// A shallow stream above the lip accelerates into free fall, then fans
// into white water. The existing channel shader still owns the entire pool.
export function cascadeGeometry(source: Source) {
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const lip = source.z - source.radius
  const width = source.kind === 'falls' ? 24 : 15
  const columns = 18
  function row(z: number, half: number, drop: number, distance: number) {
    const start = positions.length / 3
    const center = feeder(source, lip - z)
    for (let j = 0; j <= columns; j++) {
      const u = j / columns
      const x = center + (2 * u - 1) * half
      const v = z + Math.sin(u * 17 + source.z) * 3.1 * drop
      const bed = altitude(x, v)
      const y = drop > 0 ? Math.max(bed + 0.65, (source.rise + 3) * (1 - drop * drop)) : bed + 1.45
      positions.push(x, y, v)
      uv.push(u, distance)
      if (start && j) {
        const a = start + j - 1,
          b = a - columns - 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    const above = 48 + 342 * (1 - t)
    row(lip - above, width * (0.23 + 0.77 * t ** 3), 0, -(above - 48))
  }
  for (let i = 1; i <= 44; i++) {
    const t = i / 44
    row(
      lip - 48 + t * 77,
      width * (1 - 0.18 * Math.sin(t * 3.14) + 0.34 * t ** 4),
      t,
      t * source.rise,
    )
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

export function cascades(scene: T.Scene, field: T.Texture, time: T.IUniform<number>) {
  const material = new T.ShaderMaterial({
    uniforms: { field: { value: field }, time },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 along;
      void main(){
        along=uv;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time;
      varying vec2 along;
      void main(){
        float x=along.x;
        float free=smoothstep(-7.,24.,along.y);
        float s=along.y-time*19.;
        float volume = texture2D(field,vec2(x*1.34,along.y*.001)).b;
        float spray = texture2D(field,vec2(x*2.7,s*.006)).b;
        float foam=texture2D(field,vec2(x*5.6,(along.y-time*28.)*.018)).b;
        float veil=smoothstep(.31,.61,volume+.62*(spray-.5));
        float edge=smoothstep(.0,.14,min(x,1.-x)+.15*(foam-.55));
        vec3 stream=mix(vec3(.03,.177,.203),vec3(.61,.83,.86),smoothstep(.39,.69,foam));
        vec3 fall=mix(vec3(.19,.36,.44),vec3(1.08,1.13,1.15),clamp(.76*veil+spray+foam-.81,0.,1.));
        float alpha=edge*mix(.86,.16+.83*veil,free)*smoothstep(-342.,-305.,along.y);
        gl_FragColor=vec4(mix(stream,fall,free),alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  Object.assign(material.uniforms, T.UniformsUtils.clone(T.UniformsLib.fog))
  const mist = new T.ShaderMaterial({
    uniforms: material.uniforms,
    transparent: true,
    depthWrite: false,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 plume;
      void main(){
        plume=uv;
        vec4 mvPosition=modelViewMatrix*vec4(0.,0.,0.,1.);
        mvPosition.xy+=position.xy;
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time;
      varying vec2 plume;
      void main(){
        vec2 p=vec2(plume.x*2.-1.,plume.y);
        float eddy=texture2D(field,plume*vec2(1.21,.61)-vec2(.023,.056)*time).b;
        float foam=texture2D(field,plume*vec2(3.,1.)+vec2(.041,-.132)*time).b;
        float mist=1.-smoothstep(.21,.94,length(p)+.58*(eddy-.5));
        gl_FragColor=vec4(.79,.916,.97,mist*smoothstep(0.,.15,plume.y)*(.39+.71*foam));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  for (const source of headwaters) {
    if (!source.rise) continue
    const mesh = new T.Mesh(cascadeGeometry(source), material)
    mesh.renderOrder = 4
    scene.add(mesh)
    const r = source.kind === 'falls' ? 86 : 54
    const spray = new T.Mesh(new T.PlaneGeometry(2 * r, r * 0.66), mist)
    spray.position.set(source.x, r * 0.29, source.z - source.radius + 42)
    spray.renderOrder = 5
    scene.add(spray)
  }
}
