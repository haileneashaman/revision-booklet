import { defineConfig } from 'vite';

// One self-contained page: everything (code, styles, fonts) is inlined by scripts/assemble.js
// after the build, so the tool works from github.io and from a downloaded copy (file://).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    cssCodeSplit: false,
    target: 'es2020',
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
