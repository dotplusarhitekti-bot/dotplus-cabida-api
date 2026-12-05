/* Compila la herramienta para el navegador en public/ (lo sirve Vercel junto a las funciones). */
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

execSync('npx tsx scripts/ejemplo.ts', { stdio: 'inherit' });
rmSync('public/app', { recursive: true, force: true });
mkdirSync('public/app', { recursive: true });
copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.js', 'public/pdf.worker.min.js');

await build({
  entryPoints: { cabida: 'src/main.tsx' },
  outdir: 'public/app',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: ['es2020'],
  jsx: 'automatic',
  loader: { '.json': 'json' },
  define: { 'process.env.NODE_ENV': '"production"' },
  chunkNames: 'chunks/[name]-[hash]',
  legalComments: 'none',
  logLevel: 'info',
});

await build({ entryPoints: { cabida: 'src/cabida.css' }, outdir: 'public/app', bundle: true, minify: true, logLevel: 'info' });
