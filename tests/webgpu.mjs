export { launch, captureFrame } from '../tools/capture/webgpu.mjs'

export const root = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5177/')
if (!root.searchParams.has('perf')) root.searchParams.set('perf', 'frames')
