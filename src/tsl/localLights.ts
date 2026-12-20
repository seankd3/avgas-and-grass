import { DirectionalLight, PointLight, SpotLight } from 'three'
import { DirectionalLightNode, PointLightNode, SpotLightNode, type Node, type NodeBuilder } from 'three/webgpu'
import { dot, If, uniform, vec3 } from 'three/tsl'

// TSL initializes a variable where it is first used. Bind the shared
// accumulators in the outer stack, otherwise a conditional first light
// resets the sum again when the lighting model reads it after the branch.
function beginLight(builder: NodeBuilder) {
  const { reflectedLight, lightingModel } = builder.context as {
    reflectedLight: { directDiffuse: Node<'vec3'>; directSpecular: Node<'vec3'> }
    lightingModel: { clearcoatSpecularDirect?: Node<'vec3'>; sheenSpecularDirect?: Node<'vec3'> }
  }
  reflectedLight.directDiffuse.addAssign(vec3(0))
  reflectedLight.directSpecular.addAssign(vec3(0))
  lightingModel.clearcoatSpecularDirect?.addAssign(vec3(0))
  lightingModel.sheenSpecularDirect?.addAssign(vec3(0))
}

// Keep the light list stable as lamps switch. Three's standard point and
// spot nodes do all BRDF work even when their attenuation is exactly zero.
// Bound that work to the light's reach, using its existing cutoff uniform.
function localLight(node: PointLightNode | SpotLightNode, builder: NodeBuilder, shade: () => void) {
  beginLight(builder)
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

// Test the unshadowed radiance. In twilight there may be neither a sun
// nor a moon above the horizon, so no directional shading can contribute.
class SunNode extends DirectionalLightNode {
  private intensity = uniform(0).onRenderUpdate(() => this.light!.intensity)

  override setup(builder: NodeBuilder) {
    beginLight(builder)
    If(this.intensity.greaterThan(0), () => { super.setup(builder) })
    return undefined
  }
}

export class Sun extends DirectionalLight {}
Sun.registerNode(SunNode)
