import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      manifest: {
        name: 'Quản lý nhà trọ', short_name: 'Nhà trọ', lang: 'vi',
        start_url: '/', scope: '/', display: 'standalone',
        theme_color: '#2147a8', background_color: '#f5f6f8',
        icons: [
          { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      injectManifest: { globPatterns: ['**/*.{js,css,html,png,svg,woff2}'] },
    }),
  ],
  server: {
    host: true, // Mở mạng LAN: cho phép điện thoại cùng mạng Wi-Fi truy cập
    port: 5173,
    // Mọi request tới /api được chuyển sang backend → frontend và backend "chung địa chỉ", không lo lỗi CORS khi dev
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
  preview: {
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
});
