import * as T from 'three'

// What a bird does to whatever it is on. The shadow map cannot show a foot the width of a leaf, so
// the ground darkens softly beneath one that stands. One that swims rides in a dark line of its own
// making, with ripples spreading from it and a wake behind, and one that runs along the water or
// comes down on it throws up foam. Every one of these is a square in a single draw.

export type Mark = 'stand' | 'swim' | 'foam' | 'spray'
const kinds: Mark[] = ['stand', 'swim', 'foam', 'spray']
const limit = 256

export function marks(parent: T.Object3D) {
  const geometry = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), what = new T.InstancedBufferAttribute(new Float32Array(limit * 4), 4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('what', what)
  const material = new T.MeshLambertMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  material.customProgramCacheKey = () => 'under-birds'
  material.onBeforeCompile = (shader) => {
    const varyings = 'varying vec2 vAt; varying vec4 vWhat;\n'
    // `what`: which mark, how plain, how fast or how old, and a number of its own.
    shader.vertexShader = varyings + 'attribute vec4 what;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = position;
      vAt = position.xz;
      vWhat = what;
      // Spray stands up out of the water and turns to the eye.
      if (what.x > 2.5) {
        vec3 toEye = cameraPosition - instanceMatrix[3].xyz;
        vec2 aside = normalize(vec2(toEye.z, -toEye.x) + vec2(1.e-5));
        transformed = vec3(aside.x*position.x, .5 - .5*position.z, aside.y*position.x);
      }
    `)
    shader.fragmentShader = varyings + `
      float speck(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float cloud(vec2 p) {
        vec2 i = floor(p), f = smoothstep(0.,1.,p-i);
        return mix(mix(speck(i),speck(i+vec2(1.,0.)),f.x), mix(speck(i+vec2(0.,1.)),speck(i+1.),f.x), f.y);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      float shown = 0., bright = 0., round = 1.-smoothstep(.7,1.,length(vAt));
      if (vWhat.x < .5) {
        // Its belly keeps the sky off the ground, and each foot darkens its own spot.
        vec2 belly = vAt*vec2(2.1,1.25), left = (vAt-vec2(.13,.02))*8.5, right = (vAt+vec2(.13,-.02))*8.5;
        shown = .42*exp(-2.2*dot(belly,belly)) + .5*exp(-dot(left,left)) + .5*exp(-dot(right,right));
      } else if (vWhat.x < 1.5) {
        // A hull in units of its own half length.
        vec2 at = vAt*4.2;
        float hull = length(vec2(at.x*2.15, at.y*.92)), out_ = max(0.,hull-1.);
        float spread = length(vec2(at.x, at.y*.82)), fall = exp(-.62*spread), ease = smoothstep(.02,.3,vWhat.z);
        float ring = sin(7.5*spread - vWhat.w) * fall * smoothstep(.95,1.3,hull);
        // Behind it two lines spread at the angle that every wake has.
        float astern = -at.y-.35, arm = abs(abs(at.x)-.12-.36*astern);
        float wake = ease * step(0.,astern) * exp(-.5*astern) * (exp(-60.*arm*arm)-.7*exp(-30.*(arm-.2)*(arm-.2)));
        float wave = .75*ring*(1.-.5*ease) + 1.1*wake;
        float line = .5*exp(-9.*out_)*step(.8,hull) + .5*smoothstep(1.,.8,hull);
        bright = wave > 0. ? .42 : .02;
        shown = clamp(abs(wave)*.55,0.,.5);
        bright = mix(bright, .015, line/(line+shown+.001));
        shown = max(shown, line);
      } else if (vWhat.x < 2.5) {
        float age = vWhat.z, edge = length(vAt)*(1.12-.2*cloud(vAt*6.+vWhat.w)), front = .25+.6*sqrt(age);
        float lace = smoothstep(.35,.75,cloud(vAt*9.+vWhat.w*7.)+.35*cloud(vAt*23.));
        shown = (exp(-60.*(edge-front)*(edge-front)) + .7*(1.-smoothstep(.1,front,edge))*lace) * (1.-age)*(1.-age);
        bright = .8;
      } else {
        // Drops thrown up in a fan, thinning as they climb and fall.
        float age = vWhat.z; vec2 at = vec2(vAt.x, .5-.5*vAt.y);
        float top = 4.*age*(1.-age)*.85+.12, fan = abs(at.x)/(.16+.75*at.y+.2*age);
        vec2 cell = vec2(at.x*30., at.y*24. - age*5.) + vWhat.w*13.;
        vec2 id = floor(cell), spot = .28 + .44*vec2(speck(id+3.1), speck(id+9.7));
        float drop = smoothstep(.55,1.,speck(id)) * smoothstep(.1+.18*speck(id+5.3),.0,length((fract(cell)-spot)*vec2(1.,.6)));
        float mist = cloud(cell*.16)*cloud(cell*.4+3.)*1.3*(1.-age);
        shown = (drop+mist) * (1.-smoothstep(.75*top,top,at.y)) * (1.-smoothstep(.6,1.,fan)) * (1.-age*age);
        bright = .85; round = 1.;
      }
      diffuseColor.rgb = vec3(.96,.98,1.)*bright;
      diffuseColor.a = clamp(shown*round*vWhat.y, 0., .95);
      if (diffuseColor.a < .004) discard;
    `).replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);')
  }
  const mesh = new T.InstancedMesh(geometry, material, limit), pose = new T.Object3D()
  mesh.name = 'Under birds'
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.frustumCulled = false
  // Over the water and the snow on its ice.
  mesh.renderOrder = 3.2
  mesh.count = 0
  mesh.visible = false
  parent.add(mesh)
  return {
    begin() {
      mesh.count = 0
    },
    add(kind: Mark, x: number, y: number, z: number, yaw: number, size: number, plain: number, pace: number, seed: number) {
      if (mesh.count === limit || plain < 0.01) return
      const i = mesh.count++
      pose.position.set(x, y + (kind === 'stand' ? 0.012 : 0.025), z)
      pose.rotation.y = kind === 'spray' ? 0 : yaw
      pose.scale.setScalar(size)
      pose.updateMatrix()
      mesh.setMatrixAt(i, pose.matrix)
      what.setXYZW(i, kinds.indexOf(kind), plain, pace, seed)
    },
    finish() {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) return
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      what.clearUpdateRanges()
      what.addUpdateRange(0, mesh.count * 4)
      mesh.instanceMatrix.needsUpdate = what.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}
