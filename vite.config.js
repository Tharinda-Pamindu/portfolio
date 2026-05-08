import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/', // Custom domain — served at root, not a GitHub Pages subpath
  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Split heavy 3D libs into their own cacheable chunk
          if (id.includes('three') || id.includes('@react-three')) {
            return 'vendor-three';
          }
          // Split Firebase into its own chunk
          if (id.includes('firebase')) {
            return 'vendor-firebase';
          }
          // Split React core into its own chunk
          if (id.includes('react-dom') || id.includes('react-router')) {
            return 'vendor-react';
          }
        },
      },
    },
    // Suppress the chunk size warning since we're intentionally splitting
    chunkSizeWarningLimit: 600,
  },
})
