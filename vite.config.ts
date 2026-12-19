import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // maplibre-gl's worker (see components/MapLibreBasemap.tsx) is an ES module that imports a shared chunk.
  worker: { format: 'es' },
});
