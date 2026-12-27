import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { aboutPage, esc, mapPage } from './pages.js';
import { StatusWatcher } from './status.js';
import { Store } from './store.js';
import { WidgetRunner, buildWidgets, loadTypes } from './widgets.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src https: http: 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

async function findFile(roots, path) {
  for (const root of roots) {
    const file = join(root, path);
    if (!file.startsWith(root + sep)) continue;
    const info = await stat(file).catch(() => null);
    if (info?.isFile()) return { file, info };
  }
  return null;
}

export async function start({
  port = 3090,
  host = '127.0.0.1',
  configDir,
  dataFile,
  secretsDir,
  config: given,
  every = 60e3,
} = {}) {
  if (configDir) configDir = resolve(configDir);
  let config = given ?? (await loadConfig(configDir, process.env));
  let about = config.about && (await readFile(join(configDir, 'about.html'), 'utf8'));
  let types = await loadTypes(join(ROOT, 'widgets'), join(configDir, 'widgets'));
  const store = await new Store(dataFile).load();
  let status = new StatusWatcher(config.apps, store);
  let widgets = new WidgetRunner(buildWidgets(config.widgets, types), store, { secretsDir });
  let settings = { server: config.server, domain: config.domain, search: config.search, about: config.about, folders: config.folders };
  let lastFresh = 0;

  const send = (req, res, code, type, body, extra) => {
    res.writeHead(code, { ...HEADERS, 'content-type': type, 'cache-control': 'no-cache', ...extra });
    res.end(req.method === 'HEAD' ? undefined : body);
  };

  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, TYPES['.txt'], 'Read only\n', { allow: 'GET, HEAD' });
      let url;
      let path;
      try {
        url = new URL(req.url, 'http://site');
        path = normalize(decodeURIComponent(url.pathname));
      } catch {
        return send(req, res, 400, TYPES['.txt'], 'Bad address\n');
      }
      if (path === '/healthz') return send(req, res, 200, TYPES['.txt'], 'ok\n');
      if (path === '/api/state') {
        if (url.searchParams.get('fresh') === '1' && Date.now() - lastFresh >= 5000) {
          lastFresh = Date.now();
          await Promise.all([status.checkAll(), widgets.refreshAll()]);
        }
        const body = JSON.stringify({ now: Date.now(), ...settings, apps: status.snapshot(), widgets: widgets.snapshot() });
        return send(req, res, 200, 'application/json', body, { 'cache-control': 'no-store' });
      }
      if (path === '/map/' || path === '/map') {
        return send(req, res, 200, TYPES['.html'], mapPage(config, req.headers.host));
      }
      if (about && (path === '/about/' || path === '/about')) return send(req, res, 200, TYPES['.html'], aboutPage(config, about));
      if (path === '/') path = '/index.html';
      const type = TYPES[extname(path)];
      // Icons in the settings folder win, so anyone can add or replace one.
      const roots = path.startsWith('/icons/') ? [configDir, join(ROOT, 'public')] : [join(ROOT, 'public')];
      const { file, info } = (type && (await findFile(roots, path))) || {};
      if (!file) return send(req, res, 404, TYPES['.txt'], 'Not found\n');
      if (type === TYPES['.html'] || type === TYPES['.webmanifest']) {
        // {{name}} is the only template value, so the site can be renamed with one setting.
        const name = type === TYPES['.html'] ? esc(config.name) : JSON.stringify(config.name).slice(1, -1);
        return send(req, res, 200, type, (await readFile(file, 'utf8')).replaceAll('{{name}}', () => name));
      }
      const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
      if (req.headers['if-none-match'] === etag) return res.writeHead(304, { ...HEADERS, etag }).end();
      res.writeHead(200, { ...HEADERS, 'content-type': type, 'content-length': info.size, 'cache-control': 'no-cache', etag });
      if (req.method === 'HEAD') return res.end();
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(req, res, 500, TYPES['.txt'], 'Something broke\n');
      else res.destroy();
    }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok));

  // Serve straight away; the first answers fill in within a few seconds.
  const first = Promise.all([status.checkAll(), status.checkFrames(), widgets.refreshAll()]).then(() => store.save());
  widgets.start();
  const timers = [
    setInterval(() => status.checkAll(), every),
    setInterval(() => status.checkFrames(), 10 * every),
    setInterval(() => store.save(), 5 * every),
  ];
  const reload = async () => {
    const nextConfig = await loadConfig(configDir, process.env);
    const nextAbout = nextConfig.about && (await readFile(join(configDir, 'about.html'), 'utf8'));
    const nextTypes = await loadTypes(join(ROOT, 'widgets'), join(configDir, 'widgets'));
    const nextWidgets = new WidgetRunner(buildWidgets(nextConfig.widgets, nextTypes), store, { secretsDir });
    const nextStatus = new StatusWatcher(nextConfig.apps, store);
    for (const [id, prev] of status.now) if (nextStatus.now.has(id)) nextStatus.now.set(id, prev);
    for (const [id, prev] of widgets.state) if (nextWidgets.state.has(id)) nextWidgets.state.set(id, prev);
    for (const [id, prev] of widgets.memory) if (nextWidgets.memory.has(id)) nextWidgets.memory.set(id, prev);
    widgets.stop();
    config = nextConfig;
    about = nextAbout;
    types = nextTypes;
    status = nextStatus;
    widgets = nextWidgets;
    settings = { server: config.server, domain: config.domain, search: config.search, about: config.about, folders: config.folders };
    widgets.start();
    await Promise.all([status.checkAll(), status.checkFrames(), widgets.refreshAll()]);
    await store.save();
  };
  const stop = async () => {
    timers.forEach(clearInterval);
    widgets.stop();
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    await store.save();
  };
  return { server, get status() { return status; }, get widgets() { return widgets; }, store, first, reload, stop, port: server.address().port };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const site = await start({
    port: Number(env.PORT ?? 3090),
    host: env.HOST ?? '127.0.0.1',
    configDir: resolve(env.CONFIG_DIR ?? '/config'),
    dataFile: env.DATA_FILE ?? '/data/history.json',
    secretsDir: env.SECRETS_DIR ?? '/run/secrets/ctos',
  });
  console.log(`Listening on http://${env.HOST ?? '127.0.0.1'}:${site.port}`);
  process.on('SIGHUP', () => site.reload().then(() => console.log('Reloaded config'), (err) => console.warn(`Reload failed: ${err.message}`)));
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => site.stop().then(() => process.exit(0)));
}
