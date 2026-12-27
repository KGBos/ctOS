import assert from 'node:assert/strict';
import { mkdir, mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, before, test } from 'node:test';
import { demo } from '../dev/demo.js';
import { appUrl } from '../public/links.js';
import { start } from '../server/index.js';
import { loadConfig, parseConfig } from '../server/config.js';
import { BUCKET, StatusWatcher, framable } from '../server/status.js';
import { Store } from '../server/store.js';
import { WidgetRunner, buildWidgets, loadTypes } from '../server/widgets.js';

const root = new URL('..', import.meta.url).pathname;
const temp = () => mkdtemp(join(tmpdir(), 'ctos-test-'));
const empty = () => new Store('/dev/null/none');
const types = await loadTypes(join(root, 'widgets'));
const widgetsOf = async () => buildWidgets((await loadConfig(join(root, 'example'), {})).widgets, types);
const APP = { id: 'x', name: 'X', icon: 'x.svg', probe: 'http://x/' };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

let site;
let base;
before(async () => {
  site = await demo({ port: 0 });
  base = `http://127.0.0.1:${site.port}`;
  await site.first;
});
after(() => site.stop());

test('the example settings are valid and every icon exists', async () => {
  const { apps } = await loadConfig(join(root, 'example'), {});
  for (const a of apps) assert.ok((await stat(join(root, 'public/icons', a.icon))).size > 0);
});

test('mistakes in the settings are named in the error', () => {
  const bad = (extra, message) => assert.throws(() => parseConfig({ domain: 'a.example.com', apps: [APP], ...extra }), message);
  bad({ apps: [{ ...APP, colour: 'red' }] }, /app 1 \(x\): unknown key "colour"/);
  bad({ apps: [APP, APP] }, /app "x": id is used twice/);
  bad({ apps: [{ ...APP, folder: 'gpu' }] }, /there is no folder "gpu"/);
  bad({ apps: [{ ...APP, url: 'javascript:alert(1)' }] }, /must start with http/);
  bad({ apps: [{ ...APP, icon: '../x.svg' }] }, /icon must be/);
  bad({ apps: [{ ...APP, path: '//evil.example' }] }, /path must start with one/);
  bad({ domain: undefined }, /needs a "url"/);
  bad({ domain: 'https://a.example.com' }, /plain domain/);
  bad({ domain: '${NOPE}' }, /\$\{NOPE\}, but that variable is not set/);
  assert.throws(() => buildWidgets([{ type: 'nope', id: 'n' }], types), /no type "nope". Known types: beszel, immich/);
  bad({ folders: [{ id: 'gpu', name: 'GPU', optional: 'true' }] }, /"optional" must be true or false/);
  bad({ apps: [{ ...APP, dock: 'false' }] }, /"dock" must be true or false/);
  bad({ apps: [{ ...APP, window: 'true' }] }, /"window" must be true or false/);
  for (const every of [0, -5, '60', 999999]) {
    assert.throws(() => buildWidgets([{ type: 'immich', id: 'im', url: 'http://x/', every }], types), /"every" must be a number between 5 and 86400/);
  }
});

test('an app can inherit its folder domain without a top-level domain', () => {
  const cfg = parseConfig({ folders: [{ id: 'gpu', name: 'GPU', domain: 'gpu.example.com' }], apps: [{ ...APP, folder: 'gpu' }] });
  assert.equal(cfg.domain, null);
  assert.equal(appUrl(cfg.apps[0], '127.0.0.1', cfg), 'https://x.gpu.example.com/');
});

test('private values can come from the environment', () => {
  assert.equal(parseConfig({ domain: '${TAILNET}', apps: [APP] }, { TAILNET: 'a.ts.net' }).domain, 'a.ts.net');
});

test('a missing settings file says what to do', async () => {
  await assert.rejects(loadConfig(await temp(), {}), /Copy the one in example/);
});

test('links stay on the door you came in by', () => {
  const app = { id: 'pihole', path: '/admin', folder: null };
  const at = (host, extra) => appUrl({ ...app, ...extra }, host, { domain: 't.ts.net', folders: [{ id: 'gpu', domain: 'gpu.ts.net' }, { id: 'plain' }] });
  assert.equal(at('lab.home.example.net'), 'https://pihole.home.example.net/admin');
  assert.equal(at('lab.t.ts.net:443'), 'https://pihole.t.ts.net/admin');
  assert.equal(at('127.0.0.1:3090'), 'https://pihole.t.ts.net/admin');
  assert.equal(at('localhost'), 'https://pihole.t.ts.net/admin');
  assert.equal(at('"><script>.a.b'), 'https://pihole.t.ts.net/admin');
  assert.equal(at('lab.home.example.net', { folder: 'gpu' }), 'https://pihole.gpu.ts.net/admin');
  assert.equal(at('lab.home.example.net', { folder: 'plain' }), 'https://pihole.home.example.net/admin');
  assert.equal(at('lab.home.example.net', { url: 'http://192.0.2.4:80/' }), 'http://192.0.2.4:80/');
});

test('your own icons and widgets are picked up', async () => {
  const dir = await temp();
  await mkdir(join(dir, 'icons'));
  await mkdir(join(dir, 'widgets'));
  await writeFile(join(dir, 'icons/x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await writeFile(join(dir, 'widgets/count.js'), "export default { cards: [{ id: 'n', title: 'N' }], async load({ options }) { return { n: { value: options.start } }; } };");
  const config = parseConfig({ name: 'A $& <b>', apps: [{ ...APP, url: 'http://x/' }], widgets: [{ type: 'count', url: 'http://x/', start: 7 }] });
  const own = await start({ port: 0, configDir: relative(process.cwd(), dir), config, dataFile: join(dir, 'h.json'), secretsDir: dir });
  try {
    await own.first;
    const at = `http://127.0.0.1:${own.port}`;
    assert.equal((await fetch(`${at}/icons/x.svg`)).status, 200);
    assert.equal((await fetch(`${at}/about/`)).status, 404);
    assert.match(await (await fetch(at)).text(), /<title>A \$&amp; &lt;b&gt;<\/title>/);
    assert.equal((await (await fetch(`${at}/api/state`)).json()).widgets[0].value, 7);
  } finally {
    await own.stop();
  }
});

test('frame rules are read the way browsers read them', () => {
  const f = (h) => framable(new Headers(h));
  assert.equal(f({}), true);
  assert.equal(f({ 'x-frame-options': 'SAMEORIGIN' }), false);
  assert.equal(f({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self'" }), false);
  assert.equal(f({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' }), true);
  assert.equal(f({ 'content-security-policy': "default-src 'self'" }), true);
});

test('one missed check is not an outage, two are', async () => {
  const app = { id: 'a', probe: 'http://a/', path: '/' };
  let ok = true;
  const w = new StatusWatcher([app], empty(), { fetch: async () => (ok ? new Response('') : Promise.reject(new Error('no'))) });
  const up = () => w.snapshot()[0].up;
  assert.equal(up(), null);
  await w.check(app);
  assert.equal(up(), true);
  ok = false;
  await w.check(app);
  assert.equal(up(), true);
  await w.check(app);
  assert.equal(up(), false);
  ok = true;
  await w.check(app);
  assert.equal(up(), true);
  assert.match(w.history('a'), /^-{47}0$/); // The outage stays on record.
});

test('history covers 24 hours and drops what is older', async () => {
  const app = { id: 'a', probe: 'http://a/', path: '/' };
  const w = new StatusWatcher([app], empty(), { fetch: async () => new Response('') });
  const t = 1000 * BUCKET;
  await w.check(app, t);
  await w.check(app, t + 2 * BUCKET);
  assert.match(w.history('a', t + 2 * BUCKET), /^-{45}1-1$/);
  await w.check(app, t + 48 * BUCKET);
  assert.equal(Object.keys(w.store.data.status.a).length, 2);
});

test('a redirect to a page that refuses frames is noticed, on the local address', async () => {
  const seen = [];
  const app = { id: 'a', probe: 'http://127.0.0.1:1/ping', path: '/' };
  const w = new StatusWatcher([app], empty(), {
    fetch: async (url) => {
      seen.push(String(url));
      return seen.length === 1
        ? new Response(null, { status: 302, headers: { location: 'https://a.example.ts.net/login' } })
        : new Response('', { headers: { 'x-frame-options': 'DENY' } });
    },
  });
  await w.checkFrame(app);
  assert.equal(w.snapshot()[0].frame, false);
  assert.deepEqual(seen, ['http://127.0.0.1:1/', 'http://127.0.0.1:1/login']);
});

test('history survives a restart, and a damaged file is not fatal', async () => {
  const file = join(await temp(), 'deep/history.json');
  const a = await new Store(file).load();
  a.record('x', 1, { now: 1000, every: 10 });
  a.record('x', 2, { now: 1005, every: 10 });
  a.record('x', 3, { now: 1010, every: 10 });
  await a.save();
  assert.deepEqual((await new Store(file).load()).series('x'), [[1000, 1], [1010, 3]]);
  await writeFile(file, '{oops');
  assert.deepEqual((await new Store(file).load()).series('x'), []);
});

test('every widget fills all of its cards from the stand-ins', async () => {
  const { widgets } = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(widgets.map((w) => w.id), ['speedtest-tracker.download', 'immich.items', 'pihole.blocked', 'beszel.memory', 'beszel.storage']);
  for (const w of widgets) {
    assert.equal(w.problem, null, w.id);
    assert.equal(typeof w.value, 'number', w.id);
  }
  assert.equal(widgets[1].note, '126 added this week');
});

test('missing keys and dead apps are reported without details', async () => {
  const all = await widgetsOf();
  const dir = await temp();
  const r = new WidgetRunner(all, empty(), { secretsDir: dir, fetch: async () => { throw new Error('secret-host refused'); } });
  await r.refreshAll();
  const problems = Object.fromEntries(r.snapshot().map((c) => [c.id, c.problem]));
  assert.equal(problems['pihole.blocked'], 'setup');
  assert.equal(problems['speedtest-tracker.download'], 'offline');
  assert.ok(!JSON.stringify(r.snapshot()).includes('secret-host'));
});

test('an expired sign-in is renewed once, and the session is reused', async () => {
  const dir = await temp();
  await writeFile(join(dir, 'pihole_api_key'), 'key\n');
  const pihole = (await widgetsOf()).filter((w) => w.id === 'pihole');
  let logins = 0;
  let valid = 1;
  const r = new WidgetRunner(pihole, empty(), {
    secretsDir: dir,
    fetch: async (url, { headers, body }) => {
      if (String(url).endsWith('/api/auth')) {
        assert.equal(JSON.parse(body).password, 'key');
        return reply({ session: { sid: ++logins } });
      }
      return headers['X-FTL-SID'] === valid ? reply({ queries: { percent_blocked: 5, blocked: 1 } }) : reply({}, 401);
    },
  });
  await r.refresh(pihole[0]);
  await r.refresh(pihole[0]);
  assert.equal(logins, 1);
  valid = 2;
  await r.refresh(pihole[0]);
  assert.equal(logins, 2);
  assert.equal(r.snapshot()[0].problem, null);
  valid = 99; // Refused for good: give up instead of signing in forever.
  await r.refresh(pihole[0]);
  assert.equal(logins, 3);
  assert.equal(r.snapshot()[0].problem, 'offline');
  assert.equal(r.snapshot()[0].value, 5); // Last good number is kept.
});

test('keys never reach the browser', async () => {
  const dir = await temp();
  for (const n of ['pihole_api_key', 'immich_api_key', 'photos_api_key', 'beszel_username', 'beszel_password']) await writeFile(join(dir, n), `TOPSECRET-${n}`);
  const all = await widgetsOf();
  const r = new WidgetRunner(all, empty(), { secretsDir: dir, fetch: async (u, { headers, body }) => { throw new Error(`${u} ${JSON.stringify(headers)} ${body}`); } });
  await r.refreshAll();
  assert.ok(!JSON.stringify(r.snapshot()).includes('TOPSECRET'));
});

test('the site serves its pages and nothing outside public/', async () => {
  for (const p of ['/', '/about', '/about/', '/map/', '/site.webmanifest', '/icons/immich.svg', '/desktop.js', '/fonts/inter-tight.woff2', '/healthz']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  }
  for (const p of ['/..%2fpackage.json', '/icons/..%2fconfig.json', '/icons/..%2fabout.html', '/icons/%2e%2e/%2e%2e/package.json', '/..%2f..%2fetc%2fpasswd', '/nope', '/icons', '/%00']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
  assert.equal((await fetch(`${base}/%zz`)).status, 400);
  assert.equal((await fetch(`${base}/api/state`, { method: 'POST' })).status, 405);
  const html = await (await fetch(base)).text();
  assert.ok(!html.includes('{{') && html.includes('<title>ctOS</title>'));
});

test('a 5-hop redirect loop is not marked framable', async () => {
  const app = { id: 'loop', probe: 'http://127.0.0.1:1/', path: '/' };
  const w = new StatusWatcher([app], empty(), {
    fetch: async () => new Response(null, { status: 302, headers: { location: '/next' } }),
  });
  await w.checkFrame(app);
  assert.equal(w.snapshot()[0].frame, false);
});

test('an app that starts down gets its frame check when it wakes up', async () => {
  const app = { id: 'gpu', probe: 'http://127.0.0.1:1/ping', path: '/' };
  let up = false;
  const seen = [];
  const w = new StatusWatcher([app], empty(), {
    fetch: async (url) => {
      seen.push(String(url));
      if (!up) throw new Error('asleep');
      return new Response('', { headers: { 'x-frame-options': 'DENY' } });
    },
  });
  await w.check(app);
  await w.checkFrame(app);
  assert.equal(w.snapshot()[0].up, false);
  assert.equal(w.snapshot()[0].frame, null);
  up = true;
  await w.check(app);
  assert.equal(w.snapshot()[0].up, true);
  assert.equal(w.snapshot()[0].frame, false);
  assert.deepEqual(seen.slice(-2), ['http://127.0.0.1:1/ping', 'http://127.0.0.1:1/']);
});

test('beszel handles empty names, retries on empty list, and reads extra disks', async () => {
  const beszelType = types.get('beszel');
  assert.deepEqual(beszelType.cards({ system: '', disk: '' }).map((c) => c.title), [' memory', ' storage']);

  const dir = await temp();
  await writeFile(join(dir, 'b_username'), 'admin\n');
  await writeFile(join(dir, 'b_password'), 'pw\n');
  const [widget] = buildWidgets([{ type: 'beszel', id: 'b', url: 'http://127.0.0.1:1/', system: 'core', disk: 'data' }], types);
  let logins = 0;
  let valid = 2;
  const r = new WidgetRunner([widget], empty(), {
    secretsDir: dir,
    fetch: async (url, { headers }) => {
      if (String(url).endsWith('/auth-with-password')) return reply({ token: `t${++logins}` });
      if (headers.authorization !== `Bearer t${valid}`) return reply({ items: [] });
      return reply({ items: [{ name: 'core', status: 'up', info: { mp: 42, cpu: 12.6, dp: 50, efs: { '/mnt/data': 81.2 } } }] });
    },
  });
  await r.refresh(widget);
  assert.equal(logins, 2);
  const cards = Object.fromEntries(r.snapshot().map((c) => [c.id, c]));
  assert.equal(cards['b.memory'].value, 42);
  assert.equal(cards['b.storage'].value, 81.2);
  assert.equal(cards['b.storage'].note, '19% free');

  const [missingDisk] = buildWidgets([{ type: 'beszel', id: 'b', url: 'http://127.0.0.1:1/', system: 'core', disk: 'nvme' }], types);
  await r.refresh(missingDisk);
  assert.equal(Object.fromEntries(r.snapshot().map((c) => [c.id, c]))['b.storage'].value, null);
  assert.match(Object.fromEntries(r.snapshot().map((c) => [c.id, c]))['b.storage'].note, /nvme/);
});

test('speedtest-tracker handles failed tests and invalid dates', async () => {
  const [widget] = buildWidgets([{ type: 'speedtest-tracker', id: 'st', url: 'http://127.0.0.1:1/' }], types);
  let payload = { data: { failed: true, download: null } };
  const store = empty();
  const r = new WidgetRunner([widget], store, { secretsDir: await temp(), fetch: async () => reply(payload) });
  await r.refresh(widget);
  assert.equal(r.snapshot()[0].value, null);
  assert.match(r.snapshot()[0].note, /failed/);

  payload = { data: { failed: false, download: 500, upload: 40, ping: 12, created_at: 'not-a-date' } };
  await r.refresh(widget);
  const pts = store.series('st.download');
  assert.equal(pts.length, 1);
  assert.ok(Number.isFinite(pts[0][0]));
  assert.equal(pts[0][1], 500);
});

test('overlapping check() calls for the same app are skipped while in flight', async () => {
  const app = { id: 'a', probe: 'http://a/', path: '/' };
  let release;
  let calls = 0;
  let fail = false;
  const w = new StatusWatcher([app], empty(), {
    fetch: () => {
      calls++;
      if (!fail) return Promise.resolve(new Response('ok'));
      return new Promise((_, reject) => { release = () => reject(new Error('timeout')); });
    },
  });
  await w.check(app, 1000);
  assert.equal(w.snapshot()[0].up, true);
  fail = true;
  const p1 = w.check(app, 2000);
  const p2 = w.check(app, 2001);
  release();
  await Promise.all([p1, p2]);
  assert.equal(calls, 2); // 1 initial up + 1 in-flight miss (second overlapping call skipped)
  assert.equal(w.snapshot()[0].up, true); // Still up after 1 miss (debounce preserved)
});

test('status tracks when an app entered its current up/down state', async () => {
  const app = { id: 'a', probe: 'http://a/', path: '/' };
  let ok = true;
  const w = new StatusWatcher([app], empty(), { fetch: async () => (ok ? new Response('') : Promise.reject(new Error('no'))) });
  await w.check(app, 1000);
  assert.equal(w.snapshot()[0].since, 1000);
  await w.check(app, 2000);
  assert.equal(w.snapshot()[0].since, 1000); // Still up.
  ok = false;
  await w.check(app, 3000); // Single miss stays up.
  assert.equal(w.snapshot()[0].since, 1000);
  await w.check(app, 4000); // Second miss transitions to down.
  assert.equal(w.snapshot()[0].up, false);
  assert.equal(w.snapshot()[0].since, 4000);
  ok = true;
  await w.check(app, 5000);
  assert.equal(w.snapshot()[0].up, true);
  assert.equal(w.snapshot()[0].since, 5000);
});

test('GET /api/state?fresh=1 triggers a re-check with a 5s cooldown', async () => {
  const dir = await temp();
  let hits = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('http://probe.local/')) {
      if (String(url) === 'http://probe.local/ok') hits++;
      return new Response('ok');
    }
    return origFetch(url, init);
  };
  const config = parseConfig({ name: 'FreshTest', apps: [{ id: 'a', name: 'A', icon: 'immich.svg', probe: 'http://probe.local/ok', url: 'http://a.local/' }] });
  const own = await start({ port: 0, configDir: dir, config, dataFile: join(dir, 'h.json'), secretsDir: dir });
  try {
    await own.first;
    const at = `http://127.0.0.1:${own.port}`;
    const before = hits;
    const res1 = await origFetch(`${at}/api/state?fresh=1`);
    assert.equal(res1.status, 200);
    assert.ok(hits > before, 'first ?fresh=1 should re-check probes');
    const afterFirst = hits;
    const res2 = await origFetch(`${at}/api/state?fresh=1`);
    assert.equal(res2.status, 200);
    assert.equal(hits, afterFirst, 'second ?fresh=1 within 5s should be throttled');
    assert.equal((await origFetch(`${at}/api/state`, { method: 'POST' })).status, 405);
  } finally {
    globalThis.fetch = origFetch;
    await own.stop();
  }
});

test('reload picks up config changes, preserves app state, and rejects invalid edits', async () => {
  const dir = await temp();
  const cfgPath = join(dir, 'config.json');
  const writeCfg = (c) => writeFile(cfgPath, JSON.stringify(c));
  const appA = { id: 'a', name: 'A', icon: 'immich.svg', probe: 'http://127.0.0.1:1/', url: 'http://a.local/' };
  const appB = { id: 'b', name: 'B', icon: 'mealie.svg', probe: 'http://127.0.0.1:1/', url: 'http://b.local/' };
  await writeCfg({ name: 'One', apps: [appA] });

  const own = await start({ port: 0, configDir: dir, dataFile: join(dir, 'h.json'), secretsDir: dir });
  try {
    await own.first;
    const at = `http://127.0.0.1:${own.port}`;
    const prior = own.status.now.get('a');
    prior.since = 12345;
    assert.match(await (await fetch(at)).text(), /<title>One<\/title>/);

    await writeCfg({ name: 'Two', apps: [appA, appB] });
    await own.reload();
    assert.match(await (await fetch(at)).text(), /<title>Two<\/title>/);
    const state = await (await fetch(`${at}/api/state`)).json();
    assert.deepEqual(state.apps.map((a) => a.id), ['a', 'b']);
    assert.equal(state.apps[0].since, 12345);

    await writeFile(cfgPath, '{bad json');
    await assert.rejects(() => own.reload());
    assert.match(await (await fetch(at)).text(), /<title>Two<\/title>/);
    assert.deepEqual((await (await fetch(`${at}/api/state`)).json()).apps.map((a) => a.id), ['a', 'b']);

    // Changing an app's probe resets cached frame state; subsequent reload still works after a failure.
    own.status.now.get('a').frame = true;
    await writeCfg({ name: 'Three', apps: [{ ...appA, probe: 'http://127.0.0.1:2/' }, appB] });
    await own.reload();
    assert.match(await (await fetch(at)).text(), /<title>Three<\/title>/);
    assert.equal(own.status.now.get('a').frame, null);
  } finally {
    await own.stop();
  }
});

test('unchanged files are not sent again', async () => {
  const first = await fetch(`${base}/desktop.css`);
  await first.text();
  const again = await fetch(`${base}/desktop.css`, { headers: { 'if-none-match': first.headers.get('etag') } });
  assert.equal(again.status, 304);
});
