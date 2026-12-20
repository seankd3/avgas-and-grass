import { defineConfig } from 'vite'
import { live } from './live/plugin.ts'

export default defineConfig({
  build: {
    target: 'esnext',
    rolldownOptions: { input: ['index.html', 'workshop.html'] },
  },
  plugins: [live()],
  worker: { format: 'es' },
  server: { watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
  // Pre-bundle only the Three.js WebGPU, TSL and addon modules this app imports so dev startup is < 1s.
  optimizeDeps: {
    include: [
      'three',
      'three/webgpu',
      'three/tsl',
      'three/addons/utils/BufferGeometryUtils.js',
      'three/addons/geometries/RoundedBoxGeometry.js',
      'three/addons/controls/OrbitControls.js',
      'three/addons/controls/TransformControls.js',
      'three/addons/environments/RoomEnvironment.js',
    ],
  },
})
