import { defineConfig } from 'vite';
import { builtinModules } from 'node:module';
import { resolve } from 'node:path';

const nodeBuiltins = [...builtinModules, ...builtinModules.map((m) => `node:${m}`)];

export default defineConfig({
  build: {
    outDir: resolve(__dirname, 'dist/server'),
    emptyOutDir: true,
    target: 'node22',
    ssr: resolve(__dirname, 'src/server/index.ts'),
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      external: nodeBuiltins,
      output: {
        format: 'cjs',
        entryFileNames: 'index.cjs',
        inlineDynamicImports: true,
      },
    },
  },
  ssr: {
    noExternal: true,
  },
});
