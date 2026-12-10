#!/usr/bin/env node
/**
 * The site as the deployment serves it, plus `/api/preview/<id>`: the local way to
 * look at a draft on the real frontend.
 *
 * `vite dev` serves neither `api/` nor the preview baseline, so this mounts the
 * built `dist` and the bundled function on one origin, the way Vercel does. It
 * needs a build made with `CMS_URL` set, plus `PREVIEW_SECRET` and `CMS_URL` in the
 * environment.
 *
 *   CMS_URL=http://127.0.0.1:3032 PREVIEW_SECRET=local-preview-secret \
 *     node scripts/preview-live.mjs [--id <document id>] [--port 3033]
 *
 * Without `--id` it prints one preview per document the CMS publishes (home and
 * the first work), which is enough to see both render paths.
 */
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { loadFunction } from './_bundle.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
};

const args = process.argv.slice(2);
function argument(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}

const port = Number(argument('port', '3033'));
const requestedId = argument('id', '');
const cmsUrl = String(process.env.CMS_URL ?? '').trim().replace(/\/+$/, '');
const secret = String(process.env.PREVIEW_SECRET ?? '').trim();
if (!cmsUrl || !secret) {
  console.error('preview-live: CMS_URL and PREVIEW_SECRET are required.');
  process.exit(1);
}

const dist = join(process.cwd(), 'dist');
const { default: handler } = await loadFunction('api/preview/[id].mjs');
const { mintPreviewToken } = await loadFunction('api/_lib/preview.mjs');

/** The document id of the published home singleton, and of the first published work. */
async function publishedDocuments() {
  const ids = [];
  const home = await fetch(`${cmsUrl}/api/cms/v1/singletons/home`);
  if (home.ok) {
    const { data } = await home.json();
    if (data?.document_id) ids.push({ label: 'inicio', id: data.document_id });
  }
  const works = await fetch(`${cmsUrl}/api/cms/v1/content/works?limit=1`);
  if (works.ok) {
    const { data } = await works.json();
    const [first] = data ?? [];
    if (first?.document_id) ids.push({ label: `obra ${first.slug ?? ''}`.trim(), id: first.document_id });
  }
  return ids;
}

/** `dist` as static output: `/ruta/` reads `ruta/index.html`, like the deployment. */
async function staticFile(pathname) {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  if (clean.split(/[/\\]/).includes('..')) return undefined;
  const candidate = join(dist, clean);
  if (!candidate.startsWith(dist + sep) && candidate !== dist) return undefined;
  for (const path of clean.endsWith('/') || clean === '' ? [join(candidate, 'index.html')] : [candidate, join(candidate, 'index.html')]) {
    try {
      if ((await stat(path)).isFile()) return path;
    } catch {
      // The next candidate is the answer.
    }
  }
  return undefined;
}

const server = createServer(async (request, response) => {
  const url = new URL(String(request.url ?? '/'), `http://127.0.0.1:${port}`);
  const match = /^\/api\/preview\/([^/]+)\/?$/.exec(url.pathname);
  if (match) {
    request.query = { id: decodeURIComponent(match[1]) };
    await handler(request, response);
    return;
  }
  const file = await staticFile(url.pathname);
  if (!file) {
    response.statusCode = 404;
    response.setHeader('content-type', 'text/plain; charset=utf-8');
    response.end('not found');
    return;
  }
  response.statusCode = 200;
  response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  response.end(await readFile(file));
});

server.listen(port, '127.0.0.1', async () => {
  const origin = `http://127.0.0.1:${port}`;
  const documents = requestedId ? [{ label: 'documento', id: requestedId }] : await publishedDocuments();
  console.log(`preview-live: ${origin} (sitio construido en dist)`);
  for (const document of documents) {
    const token = mintPreviewToken(document.id, secret);
    console.log(`  ${document.label}: ${origin}/api/preview/${document.id}?token=${token}`);
  }
  console.log(`  publicado: ${origin}/`);
});
