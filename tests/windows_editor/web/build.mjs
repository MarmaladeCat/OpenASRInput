import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: [fileURLToPath(new URL('./editors.mjs', import.meta.url))],
  bundle: true,
  format: 'iife',
  outfile: fileURLToPath(new URL('../../../.cache/functional/windows/editor-web/editors.js', import.meta.url)),
});
