import { defineConfig } from 'vite';

// Tauri expects a fixed port in dev and a static build in ../dist
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'chrome110', outDir: 'dist', emptyOutDir: true },
});
