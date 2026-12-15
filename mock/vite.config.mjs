import stylex from '@stylexjs/unplugin';
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  plugins: [stylex.vite({ useCSSLayers: true })],
  build: {
    outDir: 'dist',
    modulePreload: false,
    assetsInlineLimit: 1e9,
    // shortcut: 단일 청크로 묶어 file:// 에서 청크 간 import(CORS)를 피함, 목업 크기가 커지면 재검토
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
