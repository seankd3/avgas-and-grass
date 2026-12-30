import * as T from 'three'
import { sightX, sightZ } from '../airframe/planform'
import { TANK } from './fuel'

// The glass sight tubes at each wing root (modelled in src/cockpit/interior.ts) show
// the fuel standing in that tank. Blue 100LL, from the bottom fitting up.
const bottom = 0.832,
  span = 0.143,
  z = sightZ

// 100LL is a pale, clear blue. A full tube is a strong lens: its middle shows the scale behind it and
// its edges, where the eye looks along the fuel, gather the colour and a thin bright line of sky.
export function fuelSights(root: T.Object3D) {
  const material = new T.MeshStandardMaterial({ color: 0x5fa9ea, roughness: 0.12, transparent: true, depthWrite: false, fog: false })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
      float edge = 1. - facing;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .17, .52), smoothstep(.25, .8, edge));
      diffuseColor.rgb += vec3(.5, .62, .66) * smoothstep(.1, .0, abs(edge - .68)) * .55;
      diffuseColor.a = mix(.42, .9, smoothstep(.1, .85, edge));`)
  }
  material.customProgramCacheKey = () => 'fuel-sight'
  // A column one unit high, with the fuel drawn up a little round the wall of the glass.
  const geometry = new T.LatheGeometry([[0.0062, 0], [0.0062, 0.99], [0.006, 1], [0.0056, 0.996], [0.0045, 0.991], [0, 0.988]]
    .map(([x, y]) => new T.Vector2(x, y)), 24)
  const columns = [-1, 1].map((s) => {
    const column = new T.Mesh(geometry, material)
    column.name = (s < 0 ? 'Left' : 'Right') + ' fuel sight'
    column.position.set(s * sightX, bottom, z)
    root.add(column)
    return column
  })
  function update(left: number, right: number) {
    for (const [i, litres] of [left, right].entries()) {
      const level = Math.min(1, Math.max(0, litres / TANK))
      columns[i].scale.y = 0.002 + span * level
      columns[i].visible = level > 0.005
    }
  }
  function dispose() {
    for (const c of columns) c.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { update, dispose }
}
