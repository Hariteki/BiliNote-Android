import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 手机版页面固定放在 /m/ 路径下，和桌面端同一个域名，接口走 /api
export default defineConfig({
  base: '/m/',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify('1.1.2'),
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
      // 开发时把接口转发给本机后端；后端不在这个地址就设环境变量 BILINOTE_API_TARGET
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
