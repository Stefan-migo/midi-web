/**
 * Pure half of `/api/preview/[id]`: the short-lived preview token, the draft-to-page
 * page mapping, and the HTML render.
 *
 * It imports the site's own TypeScript modules on purpose. A preview that renders
 * through a second renderer is a preview of a page nobody will deploy, so the
 * function bundles `src/lib/route-html.ts` and `src/content/cms.ts` exactly as the
 * build uses them; `scripts/check-preview-api.mjs` proves that bundle still loads
 * and still matches the CMS token format.
 *
 * The token mirrors `handcode-cms/src/cms/preview-token.ts`. Two repositories, one
 * format: `expiresAt` in unix seconds, then a dot, then the hex HMAC-SHA256 of
 * `${id}.${expiresAt}` keyed by `PREVIEW_SECRET`. Both sides are pinned by a test
 * with a fixed vector, so a change on one side fails there.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { editorialCardFields, editorialHero, homeSchema, workSchema } from '../../src/content/cms.ts';
import { renderRouteHtml } from '../../src/lib/route-html.ts';
import { buildRoutes } from '../../src/lib/routes.ts';

const TOKEN = /^(0|[1-9]\d*)\.([a-f0-9]{64})$/;

/** The archive scene a work draft belongs to. */
const WORK_SCENE = 'portafolio';
/** The scene the home singleton edits. */
const HOME_SCENE = 'inicio';

function signature(secret, id, expiresAt) {
  return createHmac('sha256', secret).update(`${id}.${expiresAt}`).digest();
}

/** The wire form the CMS panel mints: `<expiresAt>.<hmac>`. */
export function previewToken(id, expiresAt, secret) {
  return `${expiresAt}.${signature(secret, id, expiresAt).toString('hex')}`;
}

/**
 * A token to spend server-side, right now. The browser never sees this one: the
 * function mints it with `PREVIEW_SECRET` and uses it for the CMS call.
 */
export function mintPreviewToken(id, secret, now = Date.now(), ttlSeconds = 60) {
  return previewToken(id, Math.floor(now / 1000) + ttlSeconds, secret);
}

/**
 * Same rules as the CMS: the token must parse, be unexpired, and match in constant
 * time. A missing secret refuses everything instead of throwing, so a deployment
 * without `PREVIEW_SECRET` answers 401 and never 500.
 */
export function verifyPreviewToken(id, token, secret, now = Date.now()) {
  if (typeof secret !== 'string' || secret === '') return false;
  if (typeof token !== 'string' || typeof id !== 'string' || id === '') return false;
  const match = TOKEN.exec(token);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now / 1000)) return false;
  const provided = Buffer.from(match[2], 'hex');
  const expected = signature(secret, id, expiresAt);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** A failure the handler can report as is: status and code are part of the contract. */
export class PreviewError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'PreviewError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Where a draft belongs in the site. A model the site does not render cannot be
 * previewed, and saying so beats rendering the published page as if it were the
 * draft.
 */
export function previewTarget(modelKey) {
  if (modelKey === 'home') return { kind: 'home', scene: HOME_SCENE };
  if (modelKey === 'works') return { kind: 'work', scene: WORK_SCENE };
  return undefined;
}

/** The inline script that hands the draft to the page before it boots. */
export function previewBootstrap({ cards = [], home, scene }) {
  // `<` is escaped so a draft that contains `</script>` stays data.
  const value = (data) => JSON.stringify(data).replace(/</g, '\\u003c');
  const assignments = [];
  if (scene) assignments.push(`globalThis.__MIDI_PREVIEW_SCENE__=${value(scene)};`);
  if (home) assignments.push(`globalThis.__MIDI_PREVIEW_HOME__=${value(home)};`);
  if (cards.length > 0) assignments.push(`globalThis.__MIDI_PREVIEW_CARDS__=${value(cards)};`);
  return assignments.length === 0 ? '' : `<script>${assignments.join('')}</script>`;
}

function injectBootstrap(html, draft) {
  const tag = previewBootstrap(draft);
  if (tag === '') return html;
  const head = /<head([^>]*)>/i.exec(html);
  if (!head) throw new PreviewError(500, 'baseline_incomplete', 'The HTML shell has no head element.');
  return html.replace(head[0], `${head[0]}\n${tag}`);
}

/**
 * Renders one draft as the page the published build would produce for it.
 *
 * `state` is what the build emitted: the deploy base, the canonical origin, the
 * content snapshot and the archive card ids. The draft replaces exactly one
 * document in that snapshot and nothing else, so the result is the real site with
 * one unpublished edit, not a mock.
 */
export function renderPreviewPage({ shell, state, modelKey, draft }) {
  if (typeof shell !== 'string' || shell === '') throw new PreviewError(500, 'baseline_missing', 'The preview baseline has not been built.');
  if (!state || typeof state !== 'object' || !Array.isArray(state.site?.scenes)) {
    throw new PreviewError(500, 'baseline_incomplete', 'The preview baseline carries no site content.');
  }
  const target = previewTarget(modelKey);
  if (!target) throw new PreviewError(404, 'unsupported_model', `The site does not render the model ${String(modelKey)}.`);

  const site = structuredClone(state.site);
  const routes = buildRoutes(site);
  const route = routes.find((item) => item.id === target.scene);
  if (!route) throw new PreviewError(500, 'baseline_incomplete', `The site has no scene ${target.scene}.`);

  let cards = [];
  let home;
  if (target.kind === 'home') {
    const parsed = homeSchema.safeParse(draft);
    if (!parsed.success) throw new PreviewError(502, 'invalid_draft', 'The home draft does not match the model.');
    const hero = site.scenes.find((scene) => scene.id === HOME_SCENE);
    if (!hero) throw new PreviewError(500, 'baseline_incomplete', 'The site has no home scene.');
    home = editorialHero(parsed.data);
    Object.assign(hero, home);
  } else {
    const parsed = workSchema.safeParse(draft);
    if (!parsed.success) throw new PreviewError(502, 'invalid_draft', 'The work draft does not match the model.');
    const known = Array.isArray(state.cards) ? state.cards : [];
    if (!known.includes(parsed.data.slug)) {
      throw new PreviewError(404, 'work_not_in_site', 'The draft does not belong to a card of this site.');
    }
    cards = [editorialCardFields(parsed.data)];
  }

  const html = renderRouteHtml(shell, route, routes, site, { base: state.base, siteUrl: state.siteUrl });
  return { html: injectBootstrap(html, { cards, home, scene: target.scene }), routePath: route.path };
}
