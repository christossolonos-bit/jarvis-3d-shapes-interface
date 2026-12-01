import * as esbuild from 'esbuild'
import { cpSync, mkdirSync } from 'fs'

mkdirSync('dist', { recursive: true })

await esbuild.build({
  entryPoints: ['electron/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'dist/main.js',
  external: ['electron', 'koffi'],
  sourcemap: true,
})

await esbuild.build({
  entryPoints: ['electron/preload.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'dist/preload.js',
  external: ['electron'],
  sourcemap: true,
})

await esbuild.build({
  entryPoints: ['src/renderer.ts'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  outfile: 'dist/renderer.js',
  sourcemap: true,
})

await esbuild.build({
  entryPoints: ['src/self-check.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'dist/self-check.js',
  sourcemap: true,
})

cpSync('index.html', 'dist/index.html')
