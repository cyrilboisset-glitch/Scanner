import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Génère sw.js : pré-cache de tous les fichiers du build (fonctionnement hors ligne). */
function offlineServiceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'scanner-sw',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    closeBundle() {
      const files: string[] = [];
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk(p);
          else if (f !== 'sw.js') files.push(relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      const h = createHash('sha1');
      for (const f of files.sort()) h.update(f).update(readFileSync(join(outDir, f)));
      const version = h.digest('hex').slice(0, 12);
      const tpl = readFileSync(join(root, 'app/sw.template.js'), 'utf8');
      writeFileSync(join(outDir, 'sw.js'),
        tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files])));
    },
  };
}

export default defineConfig({
  root: join(root, 'app'),
  base: './',
  publicDir: join(root, 'app/public'),
  resolve: { alias: { '@core': join(root, 'core/src') } },
  build: { outDir: join(root, 'dist'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  plugins: [offlineServiceWorker()],
  server: { host: '127.0.0.1', port: 5173 },
});
