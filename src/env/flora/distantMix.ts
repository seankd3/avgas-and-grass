import { clamp, noise, smooth } from '../../land'
import { species } from '../boughs'
import { hardwoods, turning, type Ecology } from '../ecology'

// The distant ground mesh rises into the canopy. A projected stand must
// emerge from that same surface as individual trees fade. The ground stays low
// among the stands, so their spires show, and takes over their height as they go.
export const canopyLift = /* glsl */ `
  float canopyLift(float range, float cover, float speciesMix){
    return smoothstep(1300.,2150.,range)*cover*(4.+7.*smoothstep(3300.,4800.,range))*(1.+.73*min(0.,speciesMix));
  }
`

// A Float32 retains 20 fractional bits even at atlas cell 15. Pack
// vigour, canopy, low brush and the two downhill gradients alongside
// the cell, keeping surveyed roots and the two-float stream intact.
export function groveSite(id: number, vigour: number, site: Ecology, east: number, south: number) {
  const brush = site.willow + site.alder
  const low = clamp(brush - hardwoods(site) * (1 - brush))
  const grade = (value: number) => 7 + Math.round(10 * clamp(value, -.7, .7))
  const cover = Math.round(15 * clamp(site.canopy))
  const tint = Math.round(31 * clamp(vigour))
  return id + ((((tint * 16 + cover) * 8 + Math.round(7 * low)) * 16 + grade(south)) * 16 + grade(east)) / 1048576
}

export const groveGround = /* glsl */ `
  void groveGround(float site, out float vigour, out vec2 grade, out float cover, out float brush){
    float code=fract(site)*1048576.;
    grade=(mod(floor(code/vec2(1.,16.)),16.)-7.)*.1;
    brush=mod(floor(code/256.),8.)/7.;
    cover=mod(floor(code/2048.),16.)/15.;
    vigour=floor(code/32768.)/31.;
  }
`

// A distant crown stands for a clump of the near stand. Pick the species
// the near forest plants from the same ecology, so a gold patch of birch,
// aspen or poplar keeps its place and colour through the handover.
// Spruce keep their full silhouettes: they carry the dark ridge scallops.
// Thin, exposed cover holds a shorter cohort, stepping the stand's edge down.
export function distantCrown(site: Ecology, x: number, z: number, roll: number, variant: number, size: number) {
  const kind =
    roll < site.balsamPoplar
      ? species.poplar
      : roll < site.balsamPoplar + site.aspen
        ? species.aspen
        : roll < hardwoods(site)
          ? species.birch
          : roll > 1 - site.blackSpruce
            ? species.black
            : species.white
  // The near forest's per-stem vigour field, at the same scale.
  const young = noise(x / 22, z / 31 - 45)
  const leaf = kind.start >= species.birch.start
  const exposed = 1 - smooth(0.16, 0.52, site.canopy)
  const h =
    (14 + size * 9) *
    (1 - site.high * 0.54) *
    (leaf ? 0.8 : 1) *
    (0.82 + 0.36 * young) *
    (1 - 0.34 * exposed)
  const id = kind.start + Math.floor(variant * kind.count)
  // The fraction carries the vigour for the tint, or how far the leaves have turned. It stays below one.
  return [id + (leaf ? turning(x, z) : young) * 0.98, h] as const
}
