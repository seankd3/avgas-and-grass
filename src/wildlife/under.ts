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
        float hull = length(vec2(at.x*2.15, at.y*.92)), out_ = max(0.,hull-1.), ease = smoothstep(.03,.28,vWhat.z);
        // At rest it only trembles. The lake's own waves break up whatever leaves it, so no line runs far.
        float broken = cloud(at*1.7+3.), patchy = smoothstep(.3,.75,cloud(at*.9+11.));
        float spread = length(vec2(at.x, at.y*.82)) + .5*broken;
        float ring = sin(6.*spread - vWhat.w) * exp(-.9*spread) * smoothstep(.95,1.4,hull) * patchy * mix(.16,.55,ease);
        // Behind it short waves lie slantwise along two arms, at the angle that every wake has, and widen as they go.
        float astern = -at.y-.2, width = .1+.13*max(0.,astern), arm = (abs(at.x)-.2-.34*astern)/width;
        float wake = ease * smoothstep(0.,.5,astern) * exp(-.55*astern) * exp(-arm*arm) * (.35+.65*patchy)
          * sin(9.*astern - 5.*abs(at.x) + 2.*broken - vWhat.w);
        float wave = ring + .75*wake;
        float line = .5*exp(-9.*out_)*step(.8,hull) + .5*smoothstep(1.,.8,hull);
        // The near face of a ripple shows the deep, the far one the sky.
        shown = min(.24, abs(wave)*(wave > 0. ? .4 : .6));
        bright = mix(wave > 0. ? .36 : .02, .015, line/(line+shown+.001));
        shown = max(shown, line);
      } else if (vWhat.x < 2.5) {
        // Torn patches of bubbles that spread, open into lace and go out one by one.
        float age = vWhat.z;
        vec2 at = vAt*4.2 + vWhat.w*17.;
        float edge = length(vAt) + .5*(cloud(at)-.5), reach = .35+.5*sqrt(age);
        float mass = .4*cloud(at*1.6+5.) + .35*cloud(at*4.1) + .25*cloud(at*9.7);
        shown = smoothstep(0.,.22, mass - .36 - .3*age - .35*smoothstep(.3*reach,reach,edge)) * (.3+.6*cloud(at*15.)) * (1.-age);
        bright = .72;
      } else {
        // Drops, each on its own way up and down and drawn out along it.
        float age = vWhat.z, pixel = length(vec2(dFdx(vAt.x),dFdy(vAt.x)));
        vec2 at = vec2(vAt.x, .5-.5*vAt.y);
        for (float k = 0.; k < 72.; k++) {
          vec2 key = vec2(k, vWhat.w*57.);
          float gone = age-.22*speck(key+4.9);
          if (gone < 0.) continue;
          vec2 up = vec2((speck(key)-.5)*2., .8+3.1*speck(key+3.1)*speck(key+7.7));
          up.x *= .4+.3*up.y;
          vec2 now = up*gone - vec2(0.,4.6*gone*gone);
          if (now.y < 0.) continue;
          now.x += .3*(speck(key+1.7)-.5);
          vec2 way = .0055*(up-vec2(0.,9.2*gone)), off = at-now;
          off -= way*clamp(dot(off,way)/dot(way,way),-1.,1.);
          float size = .0022+.0075*speck(key+5.3)*speck(key+2.9), seen = max(size,.75*pixel);
          shown = max(shown, (1.-smoothstep(.5*seen,seen,length(off)))*min(1.,1.6*size/seen));
        }
        // Where the foot struck, a torn sheet of water stands up and falls to pieces.
        vec2 own = vWhat.w*vec2(13.,31.);
        float torn = .6*cloud(vec2(at.x*13.,0.)+own) + .4*cloud(vec2(at.x*37.,at.y*9.-age*20.)+own.yx);
        float lace = .6*cloud(vec2(at.x*30.,at.y*22.-age*18.)+own) + .4*cloud(vec2(at.x*71.,at.y*50.-age*40.)+own.yx);
        float across = at.x/(.26+.3*age), top = age*(5.3-11.*age)*max(0.,1.-across*across)*torn*torn;
        shown = max(shown, .65*step(.004,top)*(1.-smoothstep(.5,1.05,at.y/max(top,.004)))*smoothstep(.18+.9*age,.45+.9*age,lace)*smoothstep(0.,.03,at.y));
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
