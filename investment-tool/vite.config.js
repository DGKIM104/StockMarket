import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import saveGraph from './vite-plugin-save-graph.js'
import series from './vite-plugin-series.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), saveGraph(), series()],
  // 지표 DB(data/market.db)는 갱신 중 계속 바뀐다 — 파일 감시에서 빼서 불필요한 이벤트를 막는다.
  server: { watch: { ignored: ['**/data/**'] } },
})
