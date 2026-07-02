import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config';

// Vite + @crxjs build configuration for a Manifest V3 Chrome Extension.
// @crxjs handles bundling of the popup (ES module) and the content script
// (self-contained IIFE), and rewrites the manifest with hashed asset paths.
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  plugins: [crx({ manifest })],
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // Popup HTML is the popup entry; the content script is declared in the manifest.
        popup: resolve(__dirname, 'src/popup/popup.html'),
      },
    },
  },
  // Content scripts cannot use the dev server websocket; disable HMR overlay noise.
  server: {
    port: 5173,
    strictPort: false,
  },
});
