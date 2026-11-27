import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Standard Tauri v2 + React config, with a SECOND html entry for the in-game overlay window.
// If you already have a vite.config.ts, just merge the `build.rollupOptions.input` block.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
        paywall: resolve(__dirname, 'paywall.html'),
      },
    },
  },
});
