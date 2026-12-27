export const BUCKET = 30 * 60e3;
export const BUCKETS = 48;

/** An app counts as up if it answers at all sensibly, including "please sign in". */
export const isUp = (status) => (status >= 200 && status < 400) || status === 401 || status === 403;

/** Whether response headers let another site show this page in a frame. */
export function framable(headers) {
  // Per the CSP spec, frame-ancestors replaces X-Frame-Options when both exist.
  const rules = (headers.get('content-security-policy') ?? '')
    .split(/[;,]/)
    .map((d) => d.trim().toLowerCase().split(/\s+/))
    .filter(([name]) => name === 'frame-ancestors');
  if (rules.length) return rules.every(([, ...list]) => list.some((s) => s === '*' || s === 'https:'));
  return !headers.get('x-frame-options');
}

export class StatusWatcher {
  constructor(apps, store, { timeout = 6000, fetch: f = globalThis.fetch } = {}) {
    this.apps = apps;
    this.store = store;
    this.timeout = timeout;
    this.fetch = f;
    this.now = new Map(apps.map((a) => [a.id, { up: null, ms: null, fails: 0, frame: null, since: null }]));
    this.busy = new Set();
    for (const id of Object.keys(store.data.status)) if (!this.now.has(id)) delete store.data.status[id];
  }

  async request(url) {
    const res = await this.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(this.timeout) });
    await res.body?.cancel();
    return res;
  }

  async check(app, at = Date.now()) {
    if (this.busy.has(app.id)) return;
    this.busy.add(app.id);
    try {
      const s = this.now.get(app.id);
      const started = performance.now();
      let ok = false;
      try {
        ok = isUp((await this.request(app.probe)).status);
      } catch {
        // Refused, timed out or no such host: all mean "not answering".
      }
      const prevUp = s.up;
      s.ms = ok ? Math.round(performance.now() - started) : null;
      s.fails = ok ? 0 : s.fails + 1;
      // One missed check is noise. Two in a row is down. The first check decides at once.
      if (ok) s.up = true;
      else if (s.up === null || s.fails >= 2) s.up = false;
      if (s.up !== prevUp) s.since = at;

      const slot = Math.floor(at / BUCKET);
      const log = (this.store.data.status[app.id] ??= {});
      if (!s.up) log[slot] = 0;
      else log[slot] ??= 1;
      for (const key of Object.keys(log)) if (Number(key) <= slot - BUCKETS) delete log[key];

      if (ok && prevUp === false && s.frame === null) await this.checkFrame(app);
    } finally {
      this.busy.delete(app.id);
    }
  }

  /** Looks at the page people actually open, following redirects within the app. */
  async checkFrame(app) {
    const s = this.now.get(app.id);
    if (app.window !== undefined) {
      s.frame = app.window;
      return;
    }
    try {
      const { origin } = new URL(app.probe);
      let url = new URL(app.path, origin);
      for (let hop = 0; hop < 5; hop++) {
        const res = await this.request(url);
        if (!isUp(res.status)) return;
        if (!framable(res.headers)) {
          s.frame = false;
          return;
        }
        const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
        if (!next) {
          s.frame = true;
          return;
        }
        const to = new URL(next, url);
        // Apps redirect to their public name; keep asking the local address.
        url = new URL(to.pathname + to.search, origin);
      }
      s.frame = false;
    } catch {
      // Leave the last answer in place until the app responds again.
    }
  }

  checkAll() {
    return Promise.all(this.apps.map((a) => this.check(a)));
  }

  checkFrames() {
    return Promise.all(this.apps.map((a) => this.checkFrame(a)));
  }

  /** 48 characters, oldest first: 1 up, 0 down, - not checked. */
  history(id, at = Date.now()) {
    const log = this.store.data.status[id] ?? {};
    const slot = Math.floor(at / BUCKET);
    let out = '';
    for (let i = BUCKETS - 1; i >= 0; i--) out += log[slot - i] ?? '-';
    return out;
  }

  snapshot() {
    return this.apps.map(({ id, name, desc, icon, url, path, folder, dock }) => {
      const { up, ms, frame, since } = this.now.get(id);
      return { id, name, desc, icon, url, path, folder, dock, up, ms, frame, since, history: this.history(id) };
    });
  }
}
