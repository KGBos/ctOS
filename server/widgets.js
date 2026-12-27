import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export class NeedsSetup extends Error {}

/** Loads every widget type found in these folders. A later folder can replace a type. */
export async function loadTypes(...dirs) {
  const types = new Map();
  for (const dir of dirs) {
    const files = await readdir(dir).catch((err) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    for (const file of files.filter((f) => f.endsWith('.js'))) {
      const mod = (await import(pathToFileURL(join(dir, file)).href)).default;
      if (typeof mod?.load !== 'function' || !mod.cards) throw new Error(`widgets/${file}: export default { cards, load() {} }`);
      types.set(basename(file, '.js'), mod);
    }
  }
  return types;
}

/** Joins each widget in the settings with the type that knows how to load it. */
export function buildWidgets(entries, types) {
  return entries.map((entry) => {
    const type = types.get(entry.type);
    if (!type) throw new Error(`widget "${entry.id}": there is no type "${entry.type}". Known types: ${[...types.keys()].sort().join(', ')}`);
    const options = { ...type.defaults, ...entry };
    if (!options.url) throw new Error(`widget "${entry.id}": "url" is missing`);
    const every = entry.every ?? type.every ?? 60;
    if (typeof every !== 'number' || !Number.isFinite(every) || every < 5 || every > 86400) {
      throw new Error(`widget "${entry.id}": "every" must be a number between 5 and 86400 seconds`);
    }
    const cards = typeof type.cards === 'function' ? type.cards(options) : type.cards;
    return { id: entry.id, url: options.url, app: entry.app ?? entry.id, every, cards, load: type.load, options };
  });
}

export class WidgetRunner {
  constructor(widgets, store, { secretsDir, timeout = 8000, fetch: f = globalThis.fetch } = {}) {
    this.widgets = widgets;
    this.store = store;
    this.secretsDir = secretsDir;
    this.timeout = timeout;
    this.fetch = f;
    this.state = new Map(widgets.map((w) => [w.id, { values: {}, at: null, problem: null }]));
    this.memory = new Map(widgets.map((w) => [w.id, {}]));
    this.busy = new Set();
    this.timers = [];
  }

  /** What a widget's load() receives. */
  context(w) {
    const json = async (path, { headers, body, ...rest } = {}) => {
      const res = await this.fetch(new URL(path, w.url), {
        method: body ? 'POST' : 'GET',
        ...rest,
        redirect: 'error',
        headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeout),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw Object.assign(new Error(`answered ${res.status}`), { status: res.status });
      }
      return res.json();
    };
    return {
      json,
      options: w.options,
      memory: this.memory.get(w.id),
      // Keys live in files named after the widget: secret('api_key') in the
      // widget "photos" reads photos_api_key.
      secret: async (key) => {
        const name = `${w.id}_${key}`;
        try {
          const text = (await readFile(join(this.secretsDir, name), 'utf8')).trim();
          if (text) return text;
        } catch (err) {
          if (err.code !== 'ENOENT') console.warn(`widget ${w.id}: cannot read secret ${name} (${err.code})`);
        }
        throw new NeedsSetup(name);
      },
      record: (name, value, options) => this.store.record(`${w.id}.${name}`, value, options),
      history: (name) => this.store.series(`${w.id}.${name}`),
    };
  }

  async refresh(w) {
    if (this.busy.has(w.id)) return;
    this.busy.add(w.id);
    const s = this.state.get(w.id);
    try {
      s.values = await w.load(this.context(w));
      s.at = Date.now();
      s.problem = null;
    } catch (err) {
      const kind = err instanceof NeedsSetup ? 'setup' : 'offline';
      // Log the detail here; the page only ever learns the kind of problem.
      if (s.problem !== kind) console.warn(`widget ${w.id}: ${kind} (${err.message})`);
      s.problem = kind;
    } finally {
      this.busy.delete(w.id);
    }
  }

  refreshAll() {
    return Promise.all(this.widgets.map((w) => this.refresh(w)));
  }

  start() {
    this.timers = this.widgets.map((w) => setInterval(() => this.refresh(w), w.every * 1000));
  }

  stop() {
    this.timers.forEach(clearInterval);
  }

  snapshot() {
    return this.widgets.flatMap((w) => {
      const { values, at, problem } = this.state.get(w.id);
      return w.cards.map((card) => ({
        ...card,
        id: `${w.id}.${card.id}`,
        app: w.app,
        at,
        problem,
        ...values?.[card.id],
      }));
    });
  }
}
