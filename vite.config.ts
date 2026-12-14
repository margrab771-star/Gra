import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('@supabase')) return 'vendor-supabase';
            if (id.includes('peerjs') || id.includes('webrtc')) return 'vendor-peerjs';
            if (id.includes('react-dom') || id.includes('react/') || id.includes('zustand')) {
              return 'vendor-react';
            }
          }
          if (id.includes('src/data/guideChapters')) return 'chunk-guide';
          if (id.includes('src/renderer/')) return 'chunk-renderer';
          if (id.includes('src/i18n/')) return 'chunk-i18n';
          if (id.includes('src/data/')) return 'chunk-game-data';
          if (id.includes('src/engine/')) return 'chunk-engine';
          return undefined;
        },
      },
    },
  },
})
