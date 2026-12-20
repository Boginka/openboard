import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// In a browser (npm run dev without Tauri), calls go to the dev server:
// cargo run -p planner-api --features devserver --bin planner-devserver
export default defineConfig({
  plugins: [preact()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:1430' },
  },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
