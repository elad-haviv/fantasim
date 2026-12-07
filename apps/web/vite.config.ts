import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // shader-bench.html is a diagnostic page for slow shader builds; graph-harness.html and ai-harness.html try the
  // world graph and the AI help on a real history. None is linked from the app.
  build: { target: 'es2022', sourcemap: true, rollupOptions: { input: { main: 'index.html', bench: 'shader-bench.html', graph: 'graph-harness.html', ai: 'ai-harness.html' } } },
});
