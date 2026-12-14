# Temporal reconstruction

Append `?aa=taau` to a medium, high or ultra post URL. The default still uses
4× MSAA. Low post and devices without floating-point colour attachments
still use the existing direct path. The display buffer, native cabin MSAA,
shadow projections, reflection and picking stay independent of world jitter.

The temporal world uses a single sample per pixel (Three's `samples: 0`)
and draws once into linear R11G11B10 colour, depth and an RGBA16F
motion attachment. A 32-phase Halton sequence shifts the projection only
during this draw. A native-resolution resolve gathers the nine nearest
world samples with an approximate radial Lanczos-2 kernel. It applies
contact shadows to the jittered sample before accumulation so foliage
coverage and its occlusion converge together. It checks previous
axial depth, clips reprojection in a YCoCg variance box and blends using
sample distance and luminance. The two RGBA16F histories store unsharpened
linear RGB and signed depth. At 3456 × 2160 they occupy 114 MiB together.
The camera pass sharpens before grading. Cuts, changes of lens or cabin
view, interrupted world draws, and resizes invalidate history.

## Material integration

Register overrides once, before the first draw. Keep the usual Three
`onBeforeCompile` hooks. The renderer composes with them on first use.
Do not add render targets or a second scene draw in material code.

```ts
import { temporalSurface } from '../render/post/surface'

// Animated shading with no reliable corresponding point.
temporalSurface(material, { reactive: .45 })

// Or, after defining priorVertex in the material's vertex main.
temporalSurface(material, { previousPosition: 'priorVertex', reactive: .05 })
```

* Static geometry uses camera motion from depth, including perspective
  changes and rotation-only sky reprojection. Standard moving meshes
  use the preceding object matrix. Aircraft batches use the previous
  transform indexed by the same indirect draw ID as the current part.
* `previousPosition` is a vec3 GLSL expression in previous object space,
  **after** instance transforms. For streamed or reordered instances use a
  stable identity as in the wildlife batches. It must be in scope at the
  end of vertex main. Use Three's WebGL shader convention with
  `gl_FragColor` and no existing output at location 1.
* Alpha-to-coverage materials get a temporally varied discard threshold
  and a wind mask. For animated cards, register `previousPosition` and
  define its expression under `#ifdef TEMPORAL_COVERAGE`. The hook supplies
  `taaEye`, the preceding world-space camera position. Crown sprays use
  the previous wind phase. Octahedral impostors also reconstruct the card
  orientation for that eye. Coverage depth uses a negative sign in history so
  one missed leaf can be distinguished from a newly visible wall.
* Transparent and custom-blended materials automatically use source
  opacity to blend in a reactive mask. This covers water, spray, smoke,
  snow and rain. A depth-writing blend retains more history. Cabin glass,
  beads, frost and ice bypass history entirely along with the gauges.
* The motion texture stores previous minus current UV in RG, previous
  axial distance in B and rejection in A for moving opaque surfaces.
  A negative A flags foliage with rejection equal to its magnitude.
  Static surfaces use B = 0, or negative B for a reactive surface. Blends
  use A for source opacity. Material code never needs to encode this data.
