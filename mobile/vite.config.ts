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
      // 开发代理目标：本地后端地址，可用环境变量 BILINOTE_API_TARGET 覆盖
      '/api': {
        target: process.env.BILINOTE_API_TARGET || 'http://127.0.0.1:3015',
        changeOrigin: true,
      },
      '/static': {
        target: process.env.BILINOTE_API_TARGET || 'http://127.0.0.1:3015',
        changeOrigin: true,
      },
    },
  },
})
