/**
 * Draft preview on the real frontend: `GET /api/preview/<id>?token=…`.
 *
 * The browser holds a short-lived token minted by the CMS panel. This function
 * verifies it, mints a fresh one with `PREVIEW_SECRET` — which never leaves the
 * server — and asks the CMS for the draft. The page is then rendered by the same
 * renderer as the published build, over the baseline that build emitted, so the
 * preview shows the deployed site with exactly one unpublished document.
 *
 * The build reads only publications: a draft cannot reach the site any other way,
 * and this route is the only door to it. Nothing here is cached and nothing here
 * is indexable.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PreviewError,
  mintPreviewToken,
  renderPreviewPage,
  verifyPreviewToken,
} from '../_lib/preview.mjs';

/** What `vite build` emits for this function, relative to the project root. */
const BASELINE = join(process.cwd(), 'dist', '_preview');

/** A reported failure is a contract: status, code, and no cache. */
function fail(response, status, code, message, extra) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.end(JSON.stringify({ error: { code, message, ...extra } }));
}

function configuration() {
  const settings = {
    secret: String(process.env.PREVIEW_SECRET ?? '').trim(),
    cmsUrl: String(process.env.CMS_URL ?? '').trim(),
  };
  // A missing variable is the first thing anyone configuring a deployment gets
  // wrong, and its name is not a secret: naming it turns a 503 into an answer.
  const missing = [];
  if (!settings.secret) missing.push('PREVIEW_SECRET');
  if (!settings.cmsUrl) missing.push('CMS_URL');
  return { ...settings, missing };
}

/** The document id, from the dynamic route segment or from `?id=`. */
function previewId(request, url) {
  const segment = url.pathname.split('/').filter(Boolean).pop() ?? '';
  const fromQuery = request?.query?.id;
  const id = typeof fromQuery === 'string' && fromQuery !== '' ? fromQuery : segment;
  return id === 'preview' ? '' : id;
}

let baseline;
/** Reads the emitted baseline once per instance; a failed read is never remembered. */
function loadBaseline() {
  if (baseline === undefined) {
    baseline = Promise.all([
      readFile(join(BASELINE, 'shell.html'), 'utf8'),
      readFile(join(BASELINE, 'state.json'), 'utf8').then((raw) => JSON.parse(raw)),
    ])
      .then(([shell, state]) => ({ shell, state }))
      .catch((error) => {
        baseline = undefined;
        throw error;
      });
  }
  return baseline;
}

export default async function handler(request, response) {
  const method = String(request?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    response.setHeader('allow', 'GET');
    fail(response, 405, 'method_not_allowed', 'Only GET is supported.');
    return;
  }

  const config = configuration();
  if (config.missing.length > 0) {
    fail(response, 503, 'not_configured', 'The preview is not configured.', { missing: config.missing });
    return;
  }

  const url = new URL(String(request?.url ?? '/'), 'http://localhost');
  const id = previewId(request, url);
  const token = url.searchParams.get('token') ?? '';
  // Expired, forged and missing tokens answer the same: the difference is the
  // only thing an attacker could learn from probing this route.
  if (!verifyPreviewToken(id, token, config.secret)) {
    fail(response, 401, 'unauthorized', 'A valid preview link is required.');
    return;
  }

  const endpoint = `${config.cmsUrl.replace(/\/+$/, '')}/api/preview/${encodeURIComponent(id)}?token=${encodeURIComponent(mintPreviewToken(id, config.secret))}`;
  let answer;
  try {
    answer = await fetch(endpoint, { headers: { accept: 'application/json' } });
  } catch {
    fail(response, 502, 'cms_unreachable', 'The CMS did not answer.');
    return;
  }
  if (answer.status === 401) {
    fail(response, 401, 'unauthorized', 'A valid preview link is required.');
    return;
  }
  if (answer.status === 404) {
    fail(response, 404, 'not_found', 'The document does not exist.');
    return;
  }
  if (!answer.ok) {
    fail(response, 502, 'cms_failed', `The CMS answered ${answer.status}.`);
    return;
  }
  let payload;
  try {
    payload = await answer.json();
  } catch {
    fail(response, 502, 'cms_failed', 'The CMS answered with an invalid body.');
    return;
  }
  const document = payload?.data;
  if (!document || typeof document !== 'object') {
    fail(response, 502, 'cms_failed', 'The CMS answered without a document.');
    return;
  }

  let page;
  try {
    const { shell, state } = await loadBaseline();
    page = renderPreviewPage({ shell, state, modelKey: document.model_key, draft: document.draft_data });
  } catch (error) {
    if (error instanceof PreviewError) {
      fail(response, error.status, error.code, error.message);
      return;
    }
    console.error('preview: render failed', error);
    fail(response, 500, 'preview_failed', 'The preview could not be rendered.');
    return;
  }

  response.statusCode = 200;
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-robots-tag', 'noindex');
  // The URL carries a token: it must not travel in a referer to anywhere.
  response.setHeader('referrer-policy', 'no-referrer');
  response.end(page.html);
}
