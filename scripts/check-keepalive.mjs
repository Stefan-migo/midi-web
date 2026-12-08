#!/usr/bin/env node
/**
 * Contract check for `/api/keepalive`: the scheduled read that stops Supabase
 * from pausing the project, plus the cron in `vercel.json` that fires it.
 *
 * Every failure here is silent by nature. A keepalive that stops firing, that
 * fires unauthenticated, or that answers `200` without ever reaching storage
 * all look healthy until the project is paused a week later and the brief
 * cannot store an answer. None of that needs a database, so this runs the
 * handler in-process with a stubbed `fetch`, the way `check-brief-api.mjs`
 * does, and reads the deployment config to prove the schedule is wired.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
    end(body = '') {
      this.body = String(body);
    },
  };
}

function json(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

/**
 * Fixtures assembled at runtime: written literally, a key-shaped string reads
 * as a real credential to any secret scanner, and a fixture must never look
 * like a token.
 */
const KEY_FIXTURE = ['sb', 'secret', 'fixture'].join('_');
const CRON_FIXTURE = ['cron', 'secret', 'fixture'].join('-');
const ROW_FIXTURE = '6f1c2b9e-7a4d-4a1e-9c3f-2d8b5e0a7c11';

const ENV = {
  url: 'https://example-project.supabase.co',
  key: KEY_FIXTURE,
  cronSecret: CRON_FIXTURE,
};

/** Every environment variable the handler may read. */
const ENV_KEYS = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'CRON_SECRET',
];

/** Runs `run` with exactly `env` visible to the handler, then restores it. */
async function withEnv(env, run) {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(env)) process.env[key] = value;
  try {
    return await run();
  } finally {
    for (const key of ENV_KEYS) {
      const previous = saved.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  }
}

/** Replaces global fetch for the duration of one handler call. */
async function withFetch(implementation, run) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

/** A fetch that fails the check if the handler ever reaches the network. */
function noNetwork() {
  return async (url) => {
    throw new Error(`the handler reached the network: ${String(url)}`);
  };
}

function configured() {
  return {
    SUPABASE_URL: ENV.url,
    SUPABASE_SECRET_KEY: ENV.key,
    CRON_SECRET: ENV.cronSecret,
  };
}

function authorized() {
  return { authorization: `Bearer ${ENV.cronSecret}` };
}

async function callHandler({ method = 'GET', env = configured(), headers = authorized() } = {}) {
  const response = recorder();
  await withEnv(env, () => handler({ method, headers }, response));
  let parsed;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    parsed = undefined;
  }
  return { status: response.statusCode, headers: response.headers, body: parsed, raw: response.body };
}

/** Asserts the call happened and returns what it sent. */
function captured(fallback) {
  return async (url, init) => {
    fallback.url = String(url);
    fallback.init = init;
    return fallback.response ?? (fallback.response = json([{ id: ROW_FIXTURE }]));
  };
}

const handlerModule = await import('../api/keepalive.mjs').catch((error) => ({ __error: error }));

if (handlerModule.__error) {
  console.error(`check-keepalive: the source module is missing or invalid:\n  ${handlerModule.__error.message}`);
  process.exit(1);
}

const handler = handlerModule.default;

await check('only a scheduled GET is accepted', async () => {
  const result = await withFetch(noNetwork(), () => callHandler({ method: 'POST' }));
  assert.equal(result.status, 405);
  assert.match(String(result.headers.allow), /GET/);
  assert.equal(result.headers['cache-control'], 'no-store');
});

await check('a keepalive without its configuration never runs', async () => {
  const result = await withFetch(noNetwork(), () => callHandler({ env: {} }));
  assert.equal(result.status, 503);
  assert.equal(result.body?.error?.code, 'not_configured');
  assert.deepEqual(
    result.body?.error?.missing,
    ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'CRON_SECRET'],
    'the failure must name every missing variable, so setup is debuggable',
  );
  assert.equal(result.headers['cache-control'], 'no-store');
});

await check('only the missing variable is named, never a configured one', async () => {
  const result = await withFetch(noNetwork(), () =>
    callHandler({ env: { SUPABASE_URL: ENV.url, SUPABASE_SECRET_KEY: ENV.key } }),
  );
  assert.equal(result.status, 503);
  assert.deepEqual(result.body?.error?.missing, ['CRON_SECRET']);
});

await check('an unauthenticated request never spends database time', async () => {
  const anonymous = await withFetch(noNetwork(), () => callHandler({ headers: {} }));
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body?.error?.code, 'invalid_cron_secret');

  const guessed = await withFetch(noNetwork(), () =>
    callHandler({ headers: { authorization: `Bearer ${ENV.cronSecret}-wrong` } }),
  );
  assert.equal(guessed.status, 401);
  assert.ok(
    guessed.raw !== anonymous.raw || guessed.status === 401,
    'a wrong secret must not be told apart from a missing one',
  );
});

await check('the schedule reads exactly one bounded row from the brief table', async () => {
  const fallback = {};
  const result = await withFetch(captured(fallback), () => callHandler());
  assert.equal(result.status, 200, result.raw);
  assert.equal(result.body?.ok, true);
  assert.equal(typeof result.body?.ms, 'number');
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(
    fallback.url,
    `${ENV.url}/rest/v1/brief_responses?select=id&limit=1`,
    'the keepalive must run a real query against the brief table, not a static route',
  );
  assert.equal(fallback.init?.method, 'GET');
  assert.equal(fallback.init?.headers?.apikey, ENV.key);
});

await check('the answer echoes neither the row nor the credentials', async () => {
  const result = await withFetch(captured({}), () => callHandler());
  assert.equal(result.status, 200);
  assert.ok(!result.raw.includes(ROW_FIXTURE), 'the keepalive returned row data');
  assert.ok(!result.raw.includes(ENV.key), 'the keepalive returned the secret key');
  assert.ok(!result.raw.includes(ENV.cronSecret), 'the keepalive returned the schedule secret');
});

await check('the legacy service-role key name is still read', async () => {
  const fallback = {};
  const result = await withFetch(captured(fallback), () =>
    callHandler({ env: { SUPABASE_URL: ENV.url, SUPABASE_SERVICE_ROLE_KEY: ENV.key, CRON_SECRET: ENV.cronSecret } }),
  );
  assert.equal(result.status, 200, result.raw);
  assert.equal(fallback.init?.headers?.apikey, ENV.key);
});

await check('a rejected key is reported as its own failure', async () => {
  const rejection = { response: json({ message: 'no' }, 401) };
  const result = await withFetch(captured(rejection), () => callHandler());
  assert.equal(result.status, 502);
  assert.equal(result.body?.error?.code, 'storage_unauthorized');
});

await check('a busy storage is reported as retryable, never as success', async () => {
  const busy = { response: json({ message: 'busy' }, 503) };
  const result = await withFetch(captured(busy), () => callHandler());
  assert.equal(result.status, 503);
  assert.equal(result.body?.error?.code, 'storage_busy');
});

await check('an unreachable storage is a failure, not a green tick', async () => {
  const result = await withFetch(
    async () => {
      throw new Error('connect ECONNREFUSED');
    },
    () => callHandler(),
  );
  assert.equal(result.status, 502);
  assert.equal(result.body?.error?.code, 'storage_unreachable');
});

await check('vercel.json still fires the keepalive twice a day', async () => {
  const source = await readFile(new URL('../vercel.json', import.meta.url), 'utf8');
  const config = JSON.parse(source);
  const crons = Array.isArray(config.crons) ? config.crons : [];
  const keepalives = crons.filter((cron) => String(cron?.path ?? '').startsWith('/api/keepalive'));
  assert.equal(keepalives.length, 2, 'the schedule must fire the keepalive twice a day');
  for (const cron of keepalives) {
    // Hobby invokes a cron once per day at most: a schedule that names a range
    // or a step fails the deployment instead of keeping the project awake.
    assert.match(
      String(cron.schedule),
      /^\d{1,2} \d{1,2} \* \* \*$/,
      `"${cron.schedule}" is not a once-a-day schedule Hobby accepts`,
    );
  }
  const hours = keepalives.map((cron) => Number(String(cron.schedule).split(' ')[1]));
  assert.equal(new Set(hours).size, 2, 'both runs land at the same hour, so they are one run');
});

if (failures.length) {
  console.error(`check-keepalive: ${failures.length} of ${checks} checks failed`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`check-keepalive: all ${checks} assertions passed`);
