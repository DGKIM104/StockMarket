import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import saveGraph from './vite-plugin-save-graph.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), saveGraph()],
})
