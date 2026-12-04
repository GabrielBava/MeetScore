/**
 * Gera os arquivos de terceiros em vendor/ (commitados, para que a extensão
 * carregue sem etapa de build):
 *   - vendor/anthropic-sdk.mjs   SDK oficial da Anthropic + zod (ESM, navegador)
 *   - vendor/jspdf.umd.min.js    jsPDF (geração do PDF)
 * As fontes Inter (vendor/fonts) são geradas por scripts/build-fonts.py.
 *
 * Uso: npm install && npm run vendor
 */
import { build } from 'esbuild';
import { copyFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const version = (name) =>
  JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version;

await build({
  entryPoints: [join(root, 'scripts/vendor-entry.mjs')],
  outfile: join(root, 'vendor/anthropic-sdk.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  minify: true,
  legalComments: 'none',
  banner: {
    js:
      `/*! @anthropic-ai/sdk ${version('@anthropic-ai/sdk')} (MIT) + zod ${version('zod')} (MIT). ` +
      'Gerado por scripts/build-vendor.mjs — não edite. */',
  },
});

const jspdfDir = dirname(require.resolve('jspdf/package.json'));
copyFileSync(join(jspdfDir, 'dist/jspdf.umd.min.js'), join(root, 'vendor/jspdf.umd.min.js'));
console.log(`vendor/ atualizado (sdk ${version('@anthropic-ai/sdk')}, zod ${version('zod')}, jspdf ${version('jspdf')}).`);
