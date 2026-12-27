import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'solo' ? [viteSingleFile()] : [],
  build: { outDir: mode === 'solo' ? 'dist-solo' : 'dist', chunkSizeWarningLimit: 1500 },
}));
