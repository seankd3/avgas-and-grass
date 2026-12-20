import { chromium } from 'playwright'

export const root = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5177/')
if (!root.searchParams.has('perf')) root.searchParams.set('perf', 'frames')
export const launch = () => chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/lib/chromium/chromium',
  args: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan,WebGPU',
    '--use-gl=angle',
    '--use-angle=vulkan',
    '--disable-vulkan-surface',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
  ],
})
