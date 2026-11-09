import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const here = (p) => fileURLToPath(new URL(p, import.meta.url))

// Two pages. `admin` is the hidden panel: its own HTML entry, so nothing admin-related is imported by
// the public index bundle, and its output is grouped under assets/admin/ so middleware.js can gate
// it by path. The dashboard proper (src/admin/private/*) lands in assets/admin/private/ and is
// only served with a valid session cookie — see middleware.js.
const isAdminPrivate = (id = '') => id.replace(/\\/g, '/').includes('/src/admin/private/')
const isAdminEntry   = (chunk)   => chunk.name === 'admin'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/', // Custom domain — served at root, not a GitHub Pages subpath
  build: {
    sourcemap: true,
    rollupOptions: {
      input: {
        main:  here('./index.html'),
        admin: here('./admin.html'),
      },
      output: {
        entryFileNames: (chunk) =>
          isAdminEntry(chunk) ? 'assets/admin/[name]-[hash].js' : 'assets/[name]-[hash].js',
        chunkFileNames: (chunk) =>
          isAdminPrivate(chunk.facadeModuleId) ? 'assets/admin/private/[name]-[hash].js'
          : chunk.moduleIds?.some(isAdminPrivate) ? 'assets/admin/private/[name]-[hash].js'
          : 'assets/[name]-[hash].js',
        assetFileNames: (asset) =>
          (asset.names ?? []).some((n) => n.startsWith('admin') || n.startsWith('AdminDashboard'))
            ? 'assets/admin/[name]-[hash][extname]'
            : 'assets/[name]-[hash][extname]',
        manualChunks(id) {
          // Never let admin-only modules into a shared chunk — they must stay behind the gate
          if (isAdminPrivate(id)) return undefined;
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
