import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ICON = /^[a-z0-9][a-z0-9._-]*\.(svg|png)$/i;
const KEYS = {
  config: ['name', 'server', 'domain', 'search', 'about', 'folders', 'apps', 'widgets'],
  folder: ['id', 'name', 'desc', 'note', 'optional', 'domain'],
  app: ['id', 'name', 'desc', 'icon', 'probe', 'url', 'path', 'folder', 'dock', 'window'],
};

/** Replaces ${NAME} with an environment variable, so private values can stay out of the file. */
function fill(value, env) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
      if (!env[name]) throw new Error(`config.json uses \${${name}}, but that variable is not set`);
      return env[name];
    });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, env));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, env)]));
  return value;
}

function check(kind, item, where, required) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`${where}: must be an object`);
  for (const key of Object.keys(item)) if (!KEYS[kind].includes(key)) throw new Error(`${where}: unknown key "${key}"`);
  for (const key of required) if (typeof item[key] !== 'string' || !item[key]) throw new Error(`${where}: "${key}" is missing`);
}
function unique(list, kind) {
  const seen = new Set();
  for (const { id } of list) {
    if (!ID.test(id)) throw new Error(`${kind} "${id}": id must be lowercase letters, numbers and dashes`);
    if (seen.has(id)) throw new Error(`${kind} "${id}": id is used twice`);
    seen.add(id);
  }
}
function web(url, where) {
  const { protocol, href } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') throw new Error(`${where}: must start with http:// or https://`);
  return href;
}

/** Checks the settings and fills in defaults. Every error says which entry is wrong. */
export function parseConfig(raw, env = {}) {
  const c = fill(raw, env);
  check('config', c, 'config.json', []);
  for (const [name, value] of [['domain', c.domain], ...(c.folders ?? []).map((f) => [`folder "${f.id}" domain`, f.domain])]) {
    if (value !== undefined && !DOMAIN.test(value)) throw new Error(`config.json: ${name} must be a plain domain, for example home.example.com`);
  }
  const folders = (c.folders ?? []).map((f, i) => {
    check('folder', f, `folder ${i + 1} (${f?.id ?? 'no id'})`, ['id', 'name']);
    if (f.optional !== undefined && typeof f.optional !== 'boolean') {
      throw new Error(`folder ${i + 1} (${f.id}): "optional" must be true or false`);
    }
    return { desc: '', note: '', optional: false, ...f };
  });
  unique(folders, 'folder');
  if (!Array.isArray(c.apps) || !c.apps.length) throw new Error('config.json: "apps" needs at least one app');
  const apps = c.apps.map((a, i) => {
    const where = `app ${i + 1} (${a?.id ?? 'no id'})`;
    check('app', a, where, ['id', 'name', 'icon', 'probe']);
    if (!ICON.test(a.icon)) throw new Error(`${where}: icon must be an .svg or .png file name`);
    for (const key of ['dock', 'window']) {
      if (a[key] !== undefined && typeof a[key] !== 'boolean') {
        throw new Error(`${where}: "${key}" must be true or false`);
      }
    }
    const folder = a.folder !== undefined ? folders.find((f) => f.id === a.folder) : null;
    if (a.folder !== undefined && !folder) throw new Error(`${where}: there is no folder "${a.folder}"`);
    if (!a.url && !c.domain && !folder?.domain) throw new Error(`${where}: needs a "url", because no "domain" is set`);
    if (a.path !== undefined && !/^\/(?!\/)/.test(a.path)) throw new Error(`${where}: path must start with one "/"`);
    return {
      desc: '', path: '/', dock: false, folder: null, ...a,
      url: a.url && web(a.url, `${where} url`),
      probe: web(a.probe, `${where} probe`),
    };
  });
  unique(apps, 'app');
  const widgets = (c.widgets ?? []).map((w, i) => {
    if (typeof w?.type !== 'string') throw new Error(`widget ${i + 1}: "type" is missing`);
    return { ...w, id: w.id ?? w.type, url: w.url && web(w.url, `widget ${i + 1} url`) };
  });
  unique(widgets, 'widget');
  return {
    name: c.name ?? 'ctOS',
    server: c.server ?? 'the server',
    domain: c.domain ?? null,
    search: web(c.search ?? 'https://duckduckgo.com/?q=', 'search'),
    about: c.about ?? null,
    folders, apps, widgets,
  };
}

export async function loadConfig(dir, env) {
  let text;
  try {
    text = await readFile(join(dir, 'config.json'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`No config.json in ${dir}. Copy the one in example/ to start.`);
    throw err;
  }
  return parseConfig(JSON.parse(text), env);
}
