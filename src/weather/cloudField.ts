import * as T from 'three'
import { blend, clamp, random, smooth } from '../land'
import { billowAt } from './clouds'

// One cloud field. The picture, the shadow on the ground, the icing and the reported visibility
// all read these functions. Each one is written twice, in GLSL for the screen and in TypeScript
// for the physics, and cloudField.test.ts runs the shader text against the physics.

const size = 256
/** Metres before the pattern of cloud groups repeats. */
const period = 10085

// R ranks each place from 0 to 1 by how readily cloud gathers there, so "the top 32%" covers 32%
// of the sky. G keeps the plain fractal for breaking up edges.
let cells: Uint8Array | undefined
export function cloudCells() {
  if (cells) return cells
  const rng = random(4218), field = new Float32Array(size * size), groups = new Float32Array(size * size)
  for (let n = 8; n <= size; n *= 2) {
    const grid = Float32Array.from({ length: n * n }, rng), amplitude = 0.41 * (8 / n) ** 0.72
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size, row = Math.floor(v), a = row * n, b = ((row + 1) % n) * n
      const fy = smooth(0, 1, v - row)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size, i = Math.floor(u), j = (i + 1) % n, fx = smooth(0, 1, u - i)
        field[y * size + x] += (blend(blend(grid[a + i], grid[a + j], fx), blend(grid[b + i], grid[b + j], fx), fy) - 0.5) * amplitude
      }
    }
    // Groups are whole clouds. Anything finer in a flat field would run through them as pleats.
    if (n === 32) groups.set(field)
  }
  const order = Uint32Array.from(groups, (_, i) => i).sort((a, b) => groups[a] - groups[b])
  cells = new Uint8Array(size * size * 2)
  order.forEach((at, i) => {
    cells![2 * at] = (256 * i) / order.length
    cells![2 * at + 1] = 255 * clamp(0.5 + field[at])
  })
  return cells
}

export function cloudCellTexture() {
  const map = new T.DataTexture(cloudCells(), size, size, T.RGFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Bilinear, repeating, as the sampler does it.
function cellAt(u: number, v: number, channel: 0 | 1) {
  const data = cloudCells(), mask = size - 1
  const x = u * size - 0.5, y = v * size - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j
  const at = (a: number, b: number) => data[2 * ((b & mask) * size + (a & mask)) + channel]
  return blend(blend(at(i, j), at(i + 1, j), fx), blend(at(i, j + 1), at(i + 1, j + 1), fx), fy) / 255
}
export const cloudRank = (x: number, z: number) => cellAt(x / period, z / period, 0)
const cloudGrain = (x: number, z: number) => cellAt(x, z, 1)

/** How far a cover fraction has closed from separate cumulus into one sheet. */
export const sheetWeight = (cover: number) => smooth(0.56, 0.91, cover)
/** How ragged the faces of a sheet are, m. */
export const deckRim = (base: number, depth: number, mist: number) =>
  Math.min(120, depth * 0.4, Math.max(16 + 48 * mist * mist, 0.15 * base))
/** Share of the full rain that falls from this part of the cloud. */
export const showerShare = (rank: number) => 0.6 + 0.4 * smooth(0.3, 0.8, rank)

function cumulus(x: number, y: number, z: number, h: number, rank: number, cover: number) {
  const tower = smooth(0.72, 0.96, rank)
  const body = 1.5 * (rank - 1 + cover) + 0.25 * smooth(-0.04, 0.24, cover) - blend(0.34, 0.6, tower) * h * h - 0.16 * (1 - tower) * h
  const solid = blend(0.42, 0.54, tower), erode = blend(0.44, 0.32, tower)
  if (body < -0.24) return 0
  const twist = cloudGrain((x + y * 0.63) / 5400, (z - y * 0.47) / 5400) - 0.5
  const px = x / 4740 + 0.036 * twist, py = y / 4740 - 0.016 * twist, pz = z / 4740 + 0.024 * twist
  const crown = billowAt(px, py, pz, 1.1) - 0.5
  const broad = body + solid * crown * (crown > 0 ? smooth(-0.26, 0.06, body) : 1) -
    1.1 * (1 - smooth(0, 0.17, h - 0.4 * Math.max(0, twist + 0.12))) - 0.9 * smooth(blend(0.62, 0.84, tower), 1, h)
  if (broad < -0.2) return 0
  const ragged = 1 - 0.85 * smooth(0, 0.18, body) * (1 - smooth(0.1, 0.32, h))
  const qx = pz * 3.17 + 0.17 + 0.1 * crown, qy = px * 3.17 + 0.39 - 0.08 * crown, qz = py * 3.17 + 0.58 + 0.07 * crown
  const lobe = billowAt(qx, qy, qz, 1.1) - 0.54
  let density = broad + erode * ragged * lobe * (lobe > 0 ? smooth(0, 0.2, broad) : 1)
  if (density < -0.14) return 0
  const floret = billowAt(qy * 3.64 + 0.12 * lobe, qz * 3.64 - 0.08 * lobe, qx * 3.64 + 0.1 * lobe, 0.3) - 0.54
  density += 0.3 * ragged * floret * (floret > 0 ? smooth(-0.08, 0.04, density) : 1)
  if (density <= 0) return 0
  return Math.min(5 * density, 0.25 + density) * blend(0.3, 1, smooth(-0.08, 0.08, broad))
}

function sheet(x: number, y: number, z: number, depth: number, rim: number, rank: number, cover: number) {
  const roll = cloudGrain((x * 0.8 + z * 0.6) / 19000, (z * 0.8 - x * 0.6) / 5600) - 0.5
  const cell = 0.4 * (rank - 0.5) + 1.3 * roll
  const h = y - 0.9 * rim * cell
  const edge = Math.min(h, depth - h) / rim
  if (edge <= -1) return 0
  const u = x / 1480 + 0.05 * roll + 0.3 * Math.sin(z / 2100), v = y / 1480, w = z / 1480 + 0.3 * Math.sin(x / 2700)
  const puff = billowAt(u, v, w, 0.5) - 0.54
  const lump = billowAt(w * 3.4 + 0.21 + 0.12 * puff, u * 3.4 + 0.47 - 0.1 * puff, v * 3.4 + 0.13, 0.4) - 0.54
  const shred = billowAt(v * 11 + 0.33, w * 11 + 0.71 + 0.12 * lump, u * 11 + 0.05 - 0.12 * lump, 0.3) - 0.54
  const breaks = smooth(-0.06, 0.06, rank - 1.08 + 1.14 * cover)
  return Math.max(0, smooth(-0.04, 0.2, edge + 0.66 * puff + 0.44 * lump + 0.2 * shred) * (0.8 + 0.3 * puff + 0.4 * cell) * breaks)
}

export type CloudDeck = { base: number; depth: number; cover: number; mist: number }
/**
 * Extinction of the drawn cloud at a point, per metre. x and z are world metres and `drift` is how
 * far the wind has carried the field.
 */
export function cloudExtinction(c: CloudDeck, x: number, y: number, z: number, driftX = 0, driftZ = 0) {
  if (c.cover <= 0.001) return 0
  const w = sheetWeight(c.cover), rim = deckRim(c.base, c.depth, c.mist), pad = w > 0 ? 1.8 * rim : 0
  const height = y - c.base
  if (height <= -pad || height >= c.depth + pad) return 0
  const u = x - driftX, v = z - driftZ, rank = cloudRank(u, v)
  let extinction = 0
  if (w < 1)
    extinction += (1 - w) * cumulus(u, height, v, clamp(height / c.depth), rank, c.cover) * blend(0.08, 0.12, smooth(0.72, 0.96, rank))
  if (w > 0) extinction += w * sheet(u, height, v, c.depth, rim, rank, c.cover) * blend(0.045, 0.055, c.mist * c.mist)
  return extinction
}
/** 0 in open air, 1 well inside the drawn cloud. */
export const immersion = (extinction: number) => clamp(extinction / 0.005)

// Heights are metres above the local base. Arguments stay separate numbers so the test can run
// this text as it stands.
export const cloudField = /* glsl */ `
  uniform sampler2D wxCells;
  uniform highp sampler3D wxVolume;
  float wxRank(vec2 advected,float lod){ return textureLod(wxCells,advected/${period}.,lod).r; }
  float wxGrain(float u,float v,float lod){ return textureLod(wxCells,vec2(u,v),lod).g; }
  // The extra level softens nearby lobes that used to show filter facets.
  float billows(vec3 p,float lod){ return textureLod(wxVolume,p,lod+.45).r; }
  float wxBillow(float x,float y,float z,float lod){ return billows(vec3(x,y,z),lod); }

  float wxSheetWeight(float cover){ return smoothstep(.56,.91,cover); }
  float wxDeckRim(float base,float depth,float mist){
    return min(min(120.,depth*.4),max(16.+48.*mist*mist,.15*base));
  }
  float wxShower(float rank){ return .6+.4*smoothstep(.3,.8,rank); }

  // Two families. Congested towers stack towards the deck top with flat bases, and dome over
  // before they reach it. Marginal cover only lets the largest lobes through as low fragments.
  float wxTower(float rank){ return smoothstep(.72,.96,rank); }
  // How readily cloud stands at this height over a place, before any lumps.
  float wxBody(float h,float rank,float cover,float tower){
    return 1.5*(rank-1.+cover)+.25*smoothstep(-.04,.24,cover)-mix(.34,.6,tower)*h*h-.16*(1.-tower)*h;
  }
  // lod counts from the finest texels of the broad crowns, 37 m. broad is the cloud without its lobes.
  float wxCumulus(float x,float y,float z,float h,float rank,float cover,float lod,out float broad,out float twist,out float crown,out float heavy){
    float tower=wxTower(rank);
    float body=wxBody(h,rank,cover,tower);
    float solid=mix(.42,.54,tower);
    float erode=mix(.44,.32,tower);
    twist=0.;
    crown=0.;
    heavy=-1.;
    broad=-1.;
    // Skip each volume fetch whenever even the largest remaining noise leaves this sample empty.
    if(body<-.24) return 0.;
    // Shear the lobe boundaries with a band-limited field in metres. Oblique slices through it
    // avoid vertical streaks at a cloud edge.
    twist=wxGrain((x+y*.63)/5400.,(z-y*.47)/5400.,max(0.,lod-1.))-.5;
    // Only a little: the field is flat, and a strong shear combs the cloud along its slant.
    float px=x/4740.+.036*twist;
    float py=y/4740.-.016*twist;
    float pz=z/4740.+.024*twist;
    // Every size of lobe swells the cloud it stands on and carves it freely. On its own in open air
    // it would be a ball or a crumb.
    crown=wxBillow(px,py,pz,max(1.1,lod))-.5;
    // Bases gather near one level, uneven by tens of metres, and the lobes below carve them ragged.
    broad=body+solid*crown*(crown>0. ? smoothstep(-.26,.06,body) : 1.)
      -1.1*(1.-smoothstep(0.,.17,h-.4*max(0.,twist+.12)))-.9*smoothstep(mix(.62,.84,tower),1.,h);
    if(broad<-.2) return 0.;
    // Under the thick of a cloud its base is one smooth sheet. It frays only towards the edge.
    float ragged=1.-.85*smoothstep(0.,.18,body)*(1.-smoothstep(.1,.32,h));
    erode*=ragged;
    // Each size bends the next one round itself, or the smallest are plain balls.
    float qx=pz*3.17+.17+.1*crown;
    float qy=px*3.17+.39-.08*crown;
    float qz=py*3.17+.58+.07*crown;
    float lobe=wxBillow(qx,qy,qz,max(1.1,lod+1.7))-.54;
    float density=broad+erode*lobe*(lobe>0. ? smoothstep(0.,.2,broad) : 1.);
    heavy=density;
    if(density<-.14) return 0.;
    float floret=wxBillow(qy*3.64+.12*lobe,qz*3.64-.08*lobe,qx*3.64+.1*lobe,clamp(lod+3.5,.3,5.))-.54;
    density+=.3*ragged*floret*(floret>0. ? smoothstep(-.08,.04,density) : 1.);
    if(density<=0.) return 0.;
    // The skin of a cumulus thickens within a few metres. What hangs loose stays thin.
    return min(5.*density,.25+density)*mix(.3,1.,smoothstep(-.08,.08,broad));
  }
  float wxCumulusExtinction(float rank){ return mix(.08,.12,wxTower(rank)); }

  // Long rolls a kilometre or more apart, thicker and thinner. Puffs on the rolls, lumps on the puffs
  // and shreds on the lumps. lod counts from the finest texels of the puffs, 12 m.
  float wxSheet(float x,float y,float z,float depth,float rim,float rank,float cover,float lod,out float relief,out float cell){
    relief=0.;
    float roll=wxGrain((x*.8+z*.6)/19000.,(z*.8-x*.6)/5600.,max(0.,lod-1.))-.5;
    cell=.4*(rank-.5)+1.3*roll;
    float h=y-.9*rim*cell;
    float edge=min(h,depth-h)/rim;
    // The most the noise can add is .6. Skip each read that can no longer bring this place into cloud.
    if(edge<=-.64) return 0.;
    // Sway, or the repeats of the volume line up in straight rows towards the horizon.
    float u=x/1480.+.05*roll+.3*sin(z/2100.), v=y/1480., w=z/1480.+.3*sin(x/2700.);
    float puff=wxBillow(u,v,w,max(.5,lod))-.54;
    if(edge+.66*puff<=-.34) return 0.;
    float lump=wxBillow(w*3.4+.21+.12*puff,u*3.4+.47-.1*puff,v*3.4+.13,clamp(lod+1.8,.4,5.))-.54;
    if(edge+.66*puff+.44*lump<=-.14) return 0.;
    // Well inside, the smallest no longer changes anything.
    float shred=edge>1.3 ? 0. : wxBillow(v*11.+.33,w*11.+.71+.12*lump,u*11.+.05-.12*lump,clamp(lod+3.4,.3,5.))-.54;
    relief=.66*puff+.44*lump+.2*shred;
    float breaks=smoothstep(-.06,.06,rank-1.08+1.14*cover);
    return max(0.,smoothstep(-.04,.2,edge+relief)*(.8+.3*puff+.4*cell)*breaks);
  }
  float wxSheetExtinction(float mist){ return mix(.045,.055,mist*mist); }
`
