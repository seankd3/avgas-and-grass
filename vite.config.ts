/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import { live } from './live/plugin.ts'

export default defineConfig({
  build: {
    rolldownOptions: {
      input: ['index.html', 'workshop.html'],
      // Both pages load these libraries. Their own chunks keep them cached apart from game code.
      output: {
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
          ],
        },
      },
    },
  },
  plugins: [live()],
  worker: { format: 'es' },
  server: { watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
  // Pre-bundle three's add-ons so a new import mid-session doesn't trigger a full page reload.
  optimizeDeps: { include: ['three/addons/**/*.js'] },
  // Many tests fly, walk or run machines for minutes of simulated time, synchronously, and the
  // suite shares the desktop with other jobs. Vitest's 5 s default only suits idle machines.
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
})
