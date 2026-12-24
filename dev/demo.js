// Runs the site against stand-in apps, so it can be tried without a homelab.
// Every number shown is made up. Usage: npm run dev
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.js';
import { start } from '../server/index.js';
import { BUCKET, BUCKETS } from '../server/status.js';

const EXAMPLE = fileURLToPath(new URL('../example', import.meta.url));
const NO_FRAME = new Set(['home-assistant', 'paperless', 'uptime-kuma']);
const json = (res, body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** Plays one app on its own free port. */
async function standIn(id, { down = false, big = false, system, disk } = {}) {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (down) return res.destroy();
    if (NO_FRAME.has(id)) res.setHeader('x-frame-options', 'SAMEORIGIN');
    if (path === '/api/speedtest/latest') return json(res, { data: { download: 927.4, upload: 41.2, ping: 11.3, failed: false, created_at: new Date().toISOString() } });
    if (path === '/api/server/statistics') return json(res, big ? { photos: 91240, videos: 2215 } : { photos: 44102, videos: 4108 });
    if (path === '/api/auth') return json(res, { session: { sid: 'demo' } });
    if (path === '/api/stats/summary') return json(res, { queries: { total: 50609, blocked: 9312, percent_blocked: 18.4 } });
    if (path.endsWith('/auth-with-password')) return json(res, { token: 'demo' });
    if (path.startsWith('/api/collections/systems')) {
      return json(res, { items: [{ name: system, status: 'up', info: { cpu: 14.2, mp: 61.3, dp: 72.4, efs: disk && { [disk]: 85.3 } } }] });
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${id}</title><h1>${id}</h1><p>Stand-in app</p>`);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

export async function demo({ port = 3090, configDir = EXAMPLE, env = { TAILNET: 'example.ts.net' } } = {}) {
  const config = await loadConfig(configDir, env);
  const optional = new Set(config.folders.filter((f) => f.optional).map((f) => f.id));
  const isDown = (a, i) => a.id === 'librespeed' || (optional.has(a.folder) && i % 2 === 1);
  const down = new Set(config.apps.filter(isDown).map((a) => a.id));
  const servers = [];
  const play = async (...args) => {
    const s = await standIn(...args);
    servers.push(s.server);
    return s.url;
  };
  config.apps = await Promise.all(config.apps.map(async (a) => ({ ...a, probe: await play(a.id, { down: down.has(a.id) }) })));
  config.widgets = await Promise.all(config.widgets.map(async (w, i) => ({ ...w, url: await play(w.id, { big: i % 2 === 0, system: w.system, disk: w.disk }) })));

  const dir = await mkdtemp(join(tmpdir(), 'ctos-demo-'));
  for (const { id } of config.widgets) for (const key of ['api_key', 'username', 'password']) await writeFile(join(dir, `${id}_${key}`), 'demo');
  const now = Date.now();
  const slot = Math.floor(now / BUCKET);
  const hour = 3600e3;
  const status = Object.fromEntries(config.apps.map((a, k) => [a.id, Object.fromEntries(Array.from({ length: BUCKETS }, (_, i) => [slot - i, down.has(a.id) ? Number(i > 3) : Number((k * 7 + i * 5) % 173 !== 3)]))]));
  const series = {
    'speedtest-tracker.download': Array.from({ length: 24 }, (_, i) => [now - (24 - i) * hour, 905 - 260 * Math.exp(-(((i - 14) / 2) ** 2)) + 18 * Math.sin(i * 2.3)]),
    'immich.items': [[now - 7 * 24 * hour - hour / 2, 48084]],
  };
  await writeFile(join(dir, 'history.json'), JSON.stringify({ status, series }));

  const site = await start({ port, configDir, config, dataFile: join(dir, 'history.json'), secretsDir: dir });
  return { ...site, config, stop: async () => { await site.stop(); for (const s of servers) s.close().closeAllConnections(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = await demo({ port: Number(process.env.PORT ?? 3090), configDir: resolve(process.env.CONFIG_DIR ?? EXAMPLE) });
  console.log(`Demo with made-up numbers: http://localhost:${site.port}`);
}
