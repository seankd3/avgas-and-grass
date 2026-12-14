import { defineConfig } from 'vite'
import { live } from './live/plugin.ts'

export default defineConfig({
  plugins: [live()],
  server: { watch: { ignored: ['**/.live/**', '**/artifacts/**'] } },
})
