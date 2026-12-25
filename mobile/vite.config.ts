import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 移动端前端固定部署在 /m/ 路径下（与桌面端同源，API 走 /api）
export default defineConfig({
  base: '/m/',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify('1.0.2'),
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks: {
          markdown: [
            'react-markdown',
            'react-syntax-highlighter',
            'remark-gfm',
            'remark-math',
            'rehype-katex',
          ],
          markmap: ['markmap-lib', 'markmap-view', 'markmap-toolbar', 'markmap-common'],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3015',
        changeOrigin: true,
      },
      '/static': {
        target: 'http://127.0.0.1:3015',
        changeOrigin: true,
      },
    },
  },
})
