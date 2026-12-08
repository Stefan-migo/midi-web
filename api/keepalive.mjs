/**
 * `GET /api/keepalive` — the scheduled read that keeps the Supabase project
 * awake.
 *
 * Why this exists: on the Free plan Supabase pauses a project that shows too
 * little database activity over a 7-day window, and a paused project answers
 * nothing — no brief, no storage — until somebody restores it from the
 * dashboard. A few real queries a day is what keeps that timer from starting,
 * so this endpoint runs one bounded `select id ... limit 1` against the brief
 * table: a query against Postgres, not a request for a static route, and it
 * reports how long storage took.
 *
 * Why a Vercel cron instead of GitHub Actions: the credentials this needs
 * (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`) already live in this deployment, so
 * scheduling here adds no second copy of a service-role key in another service.
 * A public GitHub repository also disables its scheduled workflows after 60
 * days without repository activity, which is exactly the silence this endpoint
 * exists to prevent. The schedule itself lives in `vercel.json` (`crons`); on
 * the Hobby plan each job runs once a day, so two jobs at twelve hours of
 * distance keep the window covered even if one invocation is delayed.
 *
 * Why the secret: Vercel adds `Authorization: Bearer <CRON_SECRET>` to every
 * cron invocation once that variable exists in the project, so this is not a
 * public button a stranger can press to spend database time. Without the
 * variable the endpoint refuses to run at all (`503 not_configured`), naming
 * it; with the wrong value it answers `401`.
 *
 * Success: `200` and `{ ok: true, ms }`. The row is read only to make the query
 * real; nothing from it is echoed back.
 * Errors: `{ error: { code, message, ... } }` and are never cached.
 *
 * Deploy-time configuration (never `VITE_`-prefixed, so it cannot leak into the
 * browser bundle): `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (the legacy
 * `SUPABASE_SERVICE_ROLE_KEY` is still read as a fallback), and `CRON_SECRET`.
 */
import { restHeaders, restUrl, safeEqual } from './_lib/brief.mjs';

/**
 * One row, one column. Enough for PostgREST to run a real query against
 * Postgres and touch nothing else: the keepalive must cost the project almost
 * nothing, because it runs long after anyone is looking at the site.
 */
const QUERY = 'select=id&limit=1';

/** A reported failure is a contract: status, code, and no cache. */
function fail(response, status, code, message, extra) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.end(JSON.stringify({ error: { code, message, ...extra } }));
}

function configuration() {
  // Same two names the brief reads, and the current one wins when a deployment
  // carries both: the legacy name is deprecated at the end of 2026.
  const secret = String(process.env.SUPABASE_SECRET_KEY ?? '').trim();
  const legacy = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const settings = {
    url: String(process.env.SUPABASE_URL ?? '').trim(),
    key: secret || legacy,
    cronSecret: String(process.env.CRON_SECRET ?? '').trim(),
  };
  // A missing variable is the first thing anyone configuring a deployment gets
  // wrong, and its name is not a secret: naming it turns a 503 into an answer.
  const missing = [];
  if (!settings.url) missing.push('SUPABASE_URL');
  if (!settings.key) missing.push('SUPABASE_SECRET_KEY');
  if (!settings.cronSecret) missing.push('CRON_SECRET');
  return { ...settings, missing };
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
    fail(response, 503, 'not_configured', 'The keepalive is not connected to its storage yet.', {
      missing: config.missing,
    });
    return;
  }

  // Compared in constant time, like the brief's access code: a guessed schedule
  // secret would let anyone spend the project's database time.
  const presented = String(request?.headers?.authorization ?? '').trim();
  if (!safeEqual(presented, `Bearer ${config.cronSecret}`)) {
    fail(response, 401, 'invalid_cron_secret', 'This request did not come from the schedule.');
    return;
  }

  const startedAt = Date.now();
  let upstream;
  try {
    upstream = await fetch(`${restUrl(config.url)}?${QUERY}`, {
      method: 'GET',
      headers: restHeaders(config.key),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // A paused or sleeping project is exactly what this endpoint exists to
    // notice: reporting it as success would hide the week-long gap.
    fail(response, 502, 'storage_unreachable', 'The keepalive could not reach storage.');
    return;
  }

  const elapsed = Date.now() - startedAt;

  if (!upstream.ok) {
    if (upstream.status === 401 || upstream.status === 403) {
      fail(
        response,
        502,
        'storage_unauthorized',
        'Storage rejected the configured key. It must be the secret key that bypasses row level security.',
      );
      return;
    }
    if (upstream.status === 429 || upstream.status === 503) {
      fail(response, 503, 'storage_busy', 'Storage is busy right now.');
      return;
    }
    fail(response, 502, 'storage_failed', 'The keepalive query did not complete.', {
      status: upstream.status,
    });
    return;
  }

  // Drained so the query is known to have finished, then dropped: the health of
  // the project is the answer, never its contents.
  try {
    await upstream.json();
  } catch {
    /* a body that does not parse was still served, which is all this asks */
  }

  response.statusCode = 200;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.end(JSON.stringify({ ok: true, ms: elapsed }));
}
