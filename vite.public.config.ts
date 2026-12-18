import { defineConfig } from 'vite';
import path from 'path';
import { velaUiSource } from './scripts/vela-ui-source.mjs';

export default defineConfig({
  root: path.resolve(__dirname, 'apps/public-chart'),
  base: './',
  plugins: [velaUiSource()],
  resolve: { alias: [{ find: /^@luxalgo\/vela\/plugin$/, replacement: path.resolve(__dirname, "src/plugin.ts") }] },
  server: {
    port: 5195,
    strictPort: true
  },
  build: {
    outDir: path.resolve(__dirname, 'dist-public'),
    emptyOutDir: true
  }
});
