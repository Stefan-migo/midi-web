#!/usr/bin/env node
/**
 * Loads an `api/` function the way a deployment does.
 *
 * `api/preview/[id].mjs` imports TypeScript from `src/`, so plain Node cannot run
 * it. Vercel bundles it with esbuild; this does the same and imports the result,
 * which means a bundle failure here is a deployment failure caught early instead
 * of a 500 in production. The same helper feeds the live preview harness.
 */
import { build } from 'esbuild';

/** @param {string} entry repository-relative path of the function */
export async function loadFunction(entry) {
  const bundled = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
    logLevel: 'silent',
  });
  const [file] = bundled.outputFiles;
  const code = Buffer.from(file.text, 'utf8').toString('base64');
  return import(`data:text/javascript;base64,${code}`);
}
