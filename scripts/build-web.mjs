// Construit la version en ligne (sans serveur) dans docs/, servie par GitHub Pages.
//   npm run build:web
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs');
mkdirSync(out, { recursive: true });

const swap = {
  name: 'navigateur',
  setup(b) {
    b.onResolve({ filter: /^\.\/cache\.js$/ }, (a) => (a.importer.includes(`${'server'}`) ? { path: join(root, 'web', 'cache-browser.js') } : undefined));
    b.onResolve({ filter: /^@anthropic-ai\/sdk$/ }, () => ({ path: join(root, 'web', 'anthropic-stub.js') }));
  },
};

await build({
  entryPoints: [join(root, 'web', 'local-api.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  outfile: join(out, 'local-api.js'),
  banner: { js: 'globalThis.process=globalThis.process||{env:{}};' },
  plugins: [swap],
  logLevel: 'warning',
});

for (const f of ['app.js', 'settings.js', 'style.css']) copyFileSync(join(root, 'public', f), join(out, f));
const html = readFileSync(join(root, 'public', 'index.html'), 'utf8')
  .replace('<script type="module" src="app.js"></script>', '<script type="module" src="local-api.js"></script>\n  <script type="module" src="app.js"></script>');
if (!html.includes('local-api.js')) throw new Error('index.html : balise app.js introuvable');
writeFileSync(join(out, 'index.html'), html);
writeFileSync(join(out, '.nojekyll'), '');
console.log('Version en ligne construite dans docs/');
