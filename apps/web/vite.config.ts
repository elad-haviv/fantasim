import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // shader-bench.html is a diagnostic page for slow shader builds; it is not linked from the app.
  build: { target: 'es2022', sourcemap: true, rollupOptions: { input: { main: 'index.html', bench: 'shader-bench.html' } } },
});
