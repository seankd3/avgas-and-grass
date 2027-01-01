import * as T from 'three'

/** How many small lamps can light the world at once. */
const slots = 2

/**
 * The lit lamps nearest the eye, on a fixed set of stand-ins. Every lit shader is written for
 * a number of point lights, so a porch light that came on at dusk used to have them all built
 * again. The real lamps keep their switches and are never drawn themselves: any number of
 * them can be out there at no cost.
 */
export function lampSlots(scene: T.Scene, enlist: (stand: T.PointLight) => void) {
  const lamps = new Map<T.PointLight, number>()
  const stands = Array.from({ length: slots }, () => new T.PointLight(0xffffff, 0))
  for (const stand of stands) {
    enlist(stand)
    scene.add(stand)
  }
  const at = new T.Vector3()
  const lit: { lamp: T.PointLight; away: number }[] = []
  function shining(lamp: T.PointLight) {
    if (!(lamp.intensity > 0)) return false
    let o: T.Object3D | null = lamp
    while (o && o !== scene) {
      if (!o.visible) return false
      o = o.parent
    }
    return o === scene
  }
  return {
    has: (lamp: T.PointLight) => lamps.has(lamp) || stands.includes(lamp),
    add(lamp: T.PointLight) {
      lamps.set(lamp, lamp.layers.mask)
      lamp.layers.disableAll()
    },
    update(eye: T.Vector3) {
      lit.length = 0
      for (const lamp of lamps.keys())
        if (shining(lamp)) lit.push({ lamp, away: lamp.getWorldPosition(at).distanceToSquared(eye) })
      lit.sort((a, b) => a.away - b.away)
      stands.forEach((stand, i) => {
        const lamp = lit[i]?.lamp
        stand.intensity = lamp?.intensity ?? 0
        if (!lamp) return
        lamp.getWorldPosition(stand.position)
        stand.color.copy(lamp.color)
        stand.distance = lamp.distance
        stand.decay = lamp.decay
        stand.updateMatrixWorld()
      })
    },
    dispose() {
      for (const [lamp, mask] of lamps) lamp.layers.mask = mask
      lamps.clear()
      for (const stand of stands) {
        stand.removeFromParent()
        stand.dispose()
      }
    },
  }
}
