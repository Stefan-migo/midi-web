#!/usr/bin/env node
/**
 * Contract check for `/api/preview/[id]`: the draft preview on the real frontend.
 *
 * Three things must hold, and only the last one needs a build. First, the token
 * format is shared with the CMS repository, so a fixed vector is checked against
 * an independently computed HMAC: if either side changes the format, this fails
 * instead of the panel quietly minting links that 401. Second, the route must
 * never tell an attacker more than «unauthorized»: expired, forged and missing
 * tokens answer the same. Third, the rendered page must carry the draft and not
 * the published document, because a preview that shows the published content
 * passes every smoke test while proving nothing.
 *
 * Runs after `vite build`, which emits the baseline the render needs.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadFunction } from './_bundle.mjs';

const failures = [];
let checks = 0;

async function check(name, run) {
  checks += 1;
  try {
    await run();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

/** Minimal Node-style response that records what the handler wrote. */
function recorder() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(chunk = '') {
      this.body += String(chunk);
    },
  };
}

function request(url, method = 'GET', query = {}) {
  return { url, method, query };
}

const secret = 'local-preview-secret';
const id = '7c1d9a2e-3f4b-4c5d-8e9f-0a1b2c3d4e5f';
const SECONDS = 1_000;

const lib = await loadFunction('api/_lib/preview.mjs');
const { default: handler } = await loadFunction('api/preview/[id].mjs');

const baselineDir = join(process.cwd(), 'dist', '_preview');
const shell = await readFile(join(baselineDir, 'shell.html'), 'utf8');
const state = JSON.parse(await readFile(join(baselineDir, 'state.json'), 'utf8'));

const draftHome = { title: 'Borrador sin publicar', subtitle: 'Subtítulo del borrador', intro: 'Intro', coverUrl: 'https://example.com/portada.png' };
const knownCard = Array.isArray(state.cards) && state.cards.length > 0 ? state.cards[0] : undefined;
const draftWork = {
  name: 'Nombre del borrador',
  slug: knownCard,
  title: 'Título del borrador',
  media: 'photo',
  body: 'Primer párrafo.\n\nSegundo párrafo con un cierre </script> hostil.',
};

// --- token ------------------------------------------------------------------

await check('the token matches the CMS format on a fixed vector', () => {
  const expiresAt = 1_700_000_000;
  const expected = `${expiresAt}.${createHmac('sha256', secret).update(`${id}.${expiresAt}`).digest('hex')}`;
  assert.equal(lib.previewToken(id, expiresAt, secret), expected);
  assert.equal(lib.verifyPreviewToken(id, expected, secret, expiresAt * SECONDS - SECONDS), true);
});

await check('an expiry in the past is refused, and the boundary counts as expired', () => {
  const token = lib.previewToken(id, 1_700_000_000, secret);
  assert.equal(lib.verifyPreviewToken(id, token, secret, 1_700_000_000 * SECONDS), false);
  assert.equal(lib.verifyPreviewToken(id, token, secret, 1_700_000_001 * SECONDS), false);
});

await check('a token minted for one document does not open another', () => {
  const token = lib.mintPreviewToken(id, secret);
  assert.equal(lib.verifyPreviewToken('11111111-1111-4111-8111-111111111111', token, secret), false);
});

await check('tampered, malformed and secretless tokens are all refused', () => {
  const token = lib.mintPreviewToken(id, secret);
  const [expiry, digest] = token.split('.');
  const flipped = `${digest.slice(0, -1)}${digest.endsWith('0') ? '1' : '0'}`;
  assert.equal(lib.verifyPreviewToken(id, `${expiry}.${flipped}`, secret), false);
  assert.equal(lib.verifyPreviewToken(id, `${expiry}.${digest.toUpperCase()}`, secret), false);
  assert.equal(lib.verifyPreviewToken(id, `0${expiry}.${digest}`, secret), false);
  assert.equal(lib.verifyPreviewToken(id, digest, secret), false);
  assert.equal(lib.verifyPreviewToken(id, '', secret), false);
  assert.equal(lib.verifyPreviewToken(id, token, ''), false);
});

// --- render -----------------------------------------------------------------

await check('a home draft replaces the published hero', () => {
  const page = lib.renderPreviewPage({ shell, state, modelKey: 'home', draft: draftHome });
  assert.equal(page.routePath, '/');
  // The two values asserted are the ones only the draft can carry, so the check
  // fails if the published snapshot wins instead of the draft.
  assert.match(page.html, /id="scene-title"[^>]*>\s*Borrador sin publicar/);
  assert.match(page.html, /id="scene-subtitle"[^>]*>\s*Subtítulo del borrador/);
  // The client re-reads the hero on hydration, so the draft has to arrive first.
  assert.ok(page.html.includes('globalThis.__MIDI_PREVIEW_HOME__='), 'the client must receive the draft hero');
  assert.ok(page.html.includes('globalThis.__MIDI_PREVIEW_SCENE__="inicio"'), 'the client must open the previewed scene');
});

await check('a work draft reaches the page through the client override, escaped', () => {
  const page = lib.renderPreviewPage({ shell, state, modelKey: 'works', draft: draftWork });
  assert.equal(page.routePath, '/portafolio/');
  assert.ok(page.html.includes('globalThis.__MIDI_PREVIEW_CARDS__='), 'the card must be handed to the page');
  assert.ok(page.html.includes('globalThis.__MIDI_PREVIEW_SCENE__="portafolio"'), 'a work preview opens the archive scene');
  assert.ok(page.html.includes('Nombre del borrador'));
  assert.ok(!page.html.includes('</script> hostil'), 'a draft must not be able to close the script tag');
  assert.ok(page.html.includes('\\u003c/script>'), 'the `<` of a hostile body must be escaped');
});

await check('a draft the site cannot place fails loudly', () => {
  assert.throws(() => lib.renderPreviewPage({ shell, state, modelKey: 'nosuch', draft: {} }), (error) => error.status === 404 && error.code === 'unsupported_model');
  assert.throws(() => lib.renderPreviewPage({ shell, state, modelKey: 'home', draft: { title: 'x' } }), (error) => error.status === 502 && error.code === 'invalid_draft');
  assert.throws(() => lib.renderPreviewPage({ shell, state, modelKey: 'works', draft: { ...draftWork, slug: 'no-existe' } }), (error) => error.status === 404 && error.code === 'work_not_in_site');
});

// --- handler ----------------------------------------------------------------

const original = { secret: process.env.PREVIEW_SECRET, cms: process.env.CMS_URL };
const originalFetch = globalThis.fetch;

function configure() {
  process.env.PREVIEW_SECRET = secret;
  process.env.CMS_URL = 'http://127.0.0.1:3032';
}

function restore() {
  if (original.secret === undefined) delete process.env.PREVIEW_SECRET;
  else process.env.PREVIEW_SECRET = original.secret;
  if (original.cms === undefined) delete process.env.CMS_URL;
  else process.env.CMS_URL = original.cms;
  globalThis.fetch = originalFetch;
}

/** A CMS answer, or a thrown network error. */
function cmsAnswers(handlerFor) {
  globalThis.fetch = async (url) => handlerFor(String(url));
}

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

await check('only GET is served, and the method is named in the answer', async () => {
  configure();
  const response = recorder();
  await handler(request(`/api/preview/${id}?token=x`, 'POST'), response);
  restore();
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.allow, 'GET');
});

await check('a deployment without its variables names them instead of failing blind', async () => {
  delete process.env.PREVIEW_SECRET;
  delete process.env.CMS_URL;
  const response = recorder();
  await handler(request(`/api/preview/${id}`), response);
  restore();
  assert.equal(response.statusCode, 503);
  assert.deepEqual(JSON.parse(response.body).error.missing, ['PREVIEW_SECRET', 'CMS_URL']);
  assert.equal(response.headers['cache-control'], 'no-store');
});

await check('expired, forged and missing tokens answer exactly the same', async () => {
  configure();
  cmsAnswers(() => json(401, { code: 'UNAUTHORIZED' }));
  const bodies = [];
  for (const token of ['', 'basura', lib.previewToken(id, 1_600_000_000, secret)]) {
    const response = recorder();
    await handler(request(`/api/preview/${id}${token === '' ? '' : `?token=${encodeURIComponent(token)}`}`), response);
    assert.equal(response.statusCode, 401, `token ${token} must be refused`);
    assert.equal(response.headers['cache-control'], 'no-store');
    bodies.push(response.body);
  }
  restore();
  assert.equal(new Set(bodies).size, 1, 'the three refusals must be indistinguishable');
});

await check('a valid link renders the draft with no-store and noindex', async () => {
  configure();
  let asked;
  cmsAnswers((url) => {
    asked = new URL(url);
    return json(200, { data: { id, model_key: 'home', draft_data: draftHome } });
  });
  const browserToken = lib.previewToken(id, Math.floor(Date.now() / SECONDS) + 30, secret);
  const response = recorder();
  await handler(request(`/api/preview/${id}?token=${encodeURIComponent(browserToken)}`), response);
  restore();
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'], /text\/html/);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-robots-tag'], 'noindex');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.ok(response.body.includes(draftHome.title), 'the browser must receive the draft');
  assert.equal(asked.pathname, `/api/preview/${id}`);
  const spent = asked.searchParams.get('token') ?? '';
  assert.notEqual(spent, browserToken, 'the CMS call spends its own token, not the browser one');
  assert.equal(lib.verifyPreviewToken(id, spent, secret), true);
});

await check('the CMS failures arrive as they are, never as a broken page', async () => {
  configure();
  for (const [status, expected] of [[404, 404], [500, 502], [503, 502]]) {
    cmsAnswers(() => json(status, { code: 'X' }));
    const response = recorder();
    await handler(request(`/api/preview/${id}?token=${encodeURIComponent(lib.mintPreviewToken(id, secret))}`), response);
    assert.equal(response.statusCode, expected, `CMS ${status} must answer ${expected}`);
    assert.match(response.headers['content-type'], /application\/json/);
  }
  cmsAnswers(() => {
    throw new Error('sin red');
  });
  const unreachable = recorder();
  await handler(request(`/api/preview/${id}?token=${encodeURIComponent(lib.mintPreviewToken(id, secret))}`), unreachable);
  restore();
  assert.equal(unreachable.statusCode, 502);
  assert.equal(JSON.parse(unreachable.body).error.code, 'cms_unreachable');
});

await check('a work draft the site does not carry is refused, not silently published', async () => {
  configure();
  cmsAnswers(() => json(200, { data: { id, model_key: 'works', draft_data: { ...draftWork, slug: 'no-existe' } } }));
  const response = recorder();
  await handler(request(`/api/preview/${id}?token=${encodeURIComponent(lib.mintPreviewToken(id, secret))}`), response);
  restore();
  assert.equal(response.statusCode, 404);
  assert.equal(JSON.parse(response.body).error.code, 'work_not_in_site');
});

// --- report -----------------------------------------------------------------

if (failures.length > 0) {
  console.error(`check-preview-api: ${failures.length} of ${checks} checks failed`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`check-preview-api: ${checks} checks passed`);
