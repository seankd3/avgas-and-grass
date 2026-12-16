// A broad wrap around the terminator and a narrow forward lobe. The two
// cosines must be in the same space as their respective light vectors.
export const transmission = /* glsl */ `
  float leafTransmission(float incidence, float towardSun) {
    float wrap = max(0., (.38 - incidence) / 1.38);
    float forwardScatter = smoothstep(.56, 1., towardSun);
    return .31 * wrap + (.32 + .67 * wrap) * forwardScatter * forwardScatter;
  }
`
