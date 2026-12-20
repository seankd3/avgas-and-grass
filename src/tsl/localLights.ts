import { PointLight, SpotLight } from 'three'
import { PointLightNode, SpotLightNode, type Node, type NodeBuilder } from 'three/webgpu'
import { dot, If } from 'three/tsl'

// Keep the light list stable as lamps switch. Three's standard point and
// spot nodes do all BRDF work even when their attenuation is exactly zero.
// Bound that work to the light's reach, using its existing cutoff uniform.
function localLight(node: PointLightNode | SpotLightNode, builder: NodeBuilder, shade: () => void) {
  const delta = node.getLightVector(builder) as Node<'vec3'>
  const radius = node.cutoffDistanceNode as Node<'float'>
  const color = (node as typeof node & { colorNode: typeof delta }).colorNode
  const within = radius.equal(0).or(dot(delta, delta).lessThan(radius.mul(radius)))
  If(dot(color, color).greaterThan(0).and(within), shade)
}

class LampNode extends PointLightNode {
  override setup(builder: NodeBuilder) {
    localLight(this, builder, () => { super.setup(builder) })
    return undefined
  }
}

class BeamNode extends SpotLightNode {
  override setup(builder: NodeBuilder) {
    localLight(this, builder, () => { super.setup(builder) })
    return undefined
  }
}

export class Lamp extends PointLight {}
export class Beam extends SpotLight {}
Lamp.registerNode(LampNode)
Beam.registerNode(BeamNode)
