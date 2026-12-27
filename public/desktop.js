import { appUrl } from './links.js';
import { Windows } from './windows.js';

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const BUCKET = 30 * 60e3;
let state = null;
let lost = false;

/** Tiny element builder: el('a', { href }, child, 'text'). */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && !key.startsWith('aria')) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
function svg(tag, attrs, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
/** Swaps children only when what they show has changed, so focus and hover survive a refresh. */
function render(host, key, build) {
  const next = JSON.stringify(key);
  if (host.dataset.key === next) return;
  const focused = host.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  host.dataset.key = next;
  host.replaceChildren(...build());
  if (focused) host.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

const img = (app) => el('img', { src: `/icons/${app.icon}`, alt: '', draggable: false });
const urlOf = (app) => appUrl(app, location.host, state);
const byId = (id) => state.apps.find((a) => a.id === id);
const inside = (folder) => state.apps.filter((a) => a.folder === folder);
const folderOf = (id) => state.folders.find((f) => `folder-${f.id}` === id);
/** Apps in an optional folder may be off without anything being wrong. */
const optional = (app) => state.folders.some((f) => f.id === app.folder && f.optional);
const counted = () => state.apps.filter((a) => !optional(a));
const phone = matchMedia('(max-width:760px)');

/** Opens an app in a window when it allows that, and in its own tab when it doesn't. */
function launch(app, event) {
  if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.button)) return;
  if (phone.matches) {
    if (!event) location.href = urlOf(app);
    return; // On a phone an app opens full screen, and Back returns here.
  }
  event?.preventDefault();
  if (app.frame === true) wins.open(app.id);
  else window.open(urlOf(app), '_blank', 'noopener');
}
const appLink = (app, props, ...children) =>
  el('a', { href: urlOf(app), 'data-id': app.id, title: app.desc, onclick: (e) => launch(app, e), ...props }, ...children);
const panelButton = (id, props, ...children) =>
  el('button', { type: 'button', 'data-id': id, onclick: () => wins.open(id), ...props }, ...children);

function tile(app) {
  return el('span', { className: 'tile' }, img(app), app.up === false && !optional(app) && el('span', { className: 'badge', textContent: 'Down' }));
}
const folderIcon = (f) => {
  const icons = [...new Map(inside(f.id).map((a) => [a.icon, a])).values()].slice(0, 4);
  return el('span', { className: 'tile folder' }, ...icons.map(img));
};
const barsIcon = () =>
  el('span', { className: 'tile blue' }, svg('svg', { width: 34, height: 34, viewBox: '0 0 42 42', 'aria-hidden': 'true' }, svg('path', { d: 'M5 38V25h7v13zM17 38V14h7v24zM29 38V5h7v33z', fill: '#fff' })));

function drawApps() {
  const apps = inside(null);
  render($('apps'), [apps.map((a) => [a.id, a.name, a.icon, a.up === false, a.frame]), state.folders], () => [
    ...apps.map((a) => appLink(a, { className: 'app' }, tile(a), a.name)),
    ...state.folders.filter((f) => inside(f.id).length).map((f) => panelButton(`folder-${f.id}`, { className: 'app', title: f.desc }, folderIcon(f), f.name)),
  ]);
}

function drawDock() {
  const pinned = state.apps.filter((a) => a.dock);
  const extra = [...wins.list.keys()].filter((id) => id !== 'status' && !pinned.some((a) => a.id === id));
  const isOpen = (id) => (wins.list.has(id) ? 'open' : '');
  const item = (id) => {
    const app = byId(id);
    const mark = isOpen(id);
    if (app) {
      const click = (e) => {
        if (!wins.list.has(app.id)) return launch(app, e);
        e.preventDefault();
        wins.toggle(app.id);
      };
      return appLink(app, { className: mark, title: app.name, 'aria-label': app.name, onclick: click }, tile(app));
    }
    const folder = folderOf(id);
    const label = panelFor(id)?.title ?? id;
    const face = folder ? folderIcon(folder) : id === 'status' ? barsIcon() : el('span', { className: 'tile' }, el('img', { src: '/icons/site.svg', alt: '' }));
    return panelButton(id, { className: mark, title: label, 'aria-label': label, onclick: () => wins.toggle(id) }, face);
  };
  const hasWins = wins.list.size > 0;
  const utilBtn = (label, d, run) =>
    el('button', { type: 'button', className: 'wide-only', title: label, 'aria-label': label, onclick: run },
      el('span', { className: 'tile util' },
        svg('svg', { width: 22, height: 22, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' }, svg('path', { d }))));
  render($('dock'), [pinned.map((a) => [a.id, a.up === false, a.frame, isOpen(a.id)]), extra, isOpen('status'), hasWins], () => [
    item('status'),
    ...pinned.map((a) => item(a.id)),
    ...(extra.length ? [el('hr')] : []),
    ...extra.map(item),
    ...(hasWins ? [
      el('hr', { className: 'wide-only' }),
      utilBtn('Minimise all windows', 'M3 10h10M3 6h10', () => wins.hideAll()),
      utilBtn('Close all windows', 'M4 4l8 8M12 4l-8 8', () => wins.closeAll()),
    ] : []),
  ]);
}

// ---- Live numbers ----
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const number = (v, digits = 0) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function chart({ series, unit, digits, title }) {
  const max = Math.max(...series.map(([, v]) => v)) * 1.08 || 1;
  const [t0, t1] = [series[0][0], series.at(-1)[0]];
  const span = t1 - t0 || 1;
  const x = (t) => ((t - t0) / span) * 1000;
  const y = (v) => 98 - (v / max) * 96;
  const line = series.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('L');
  const box = el('div', { className: 'chart' });
  const low = Math.min(...series.map(([, v]) => v));
  const u = unit ? (unit === '%' ? '%' : ` ${unit}`) : '';
  box.append(
    svg('svg', { viewBox: '0 0 1000 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': `${title} since ${time(t0)}: between ${number(low, digits)} and ${number(max / 1.08, digits)}${u}` },
      svg('path', { class: 'area', d: `M0,100L${line}L1000,100Z` }),
      svg('path', { class: 'line', d: `M${line}` })),
  );
  const hair = el('div', { className: 'hair', hidden: true });
  const tip = el('output', { hidden: true });
  box.append(hair, tip);
  box.addEventListener('pointermove', (e) => {
    const r = box.getBoundingClientRect();
    const at = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    const [t, v] = series.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a));
    hair.hidden = tip.hidden = false;
    const px = (x(t) / 1000) * r.width;
    hair.style.left = `${Math.min(px, r.width - 1)}px`;
    tip.textContent = `${number(v, digits)}${u} at ${time(t)}`;
    tip.style.left = `${Math.max(6, Math.min(px - tip.offsetWidth / 2, r.width - tip.offsetWidth - 6))}px`;
  });
  box.addEventListener('pointerleave', () => (hair.hidden = tip.hidden = true));
  return box;
}

function card(c) {
  const app = byId(c.app);
  const has = typeof c.value === 'number';
  const stale = c.problem && has;
  const note =
    c.problem === 'setup' ? `Needs a key on ${state.server}`
    : stale ? `Not answering since ${time(c.at)}`
    : c.problem ? 'Not answering'
    : c.at ? c.note : 'Loading';
  return el('section', { className: `card glass${c.wide ? ' wide' : ''}${stale ? ' stale' : ''}` },
    el('h2', {}, app ? appLink(app, { 'data-id': c.id, title: `Open ${app.name}` }, c.title) : c.title),
    el('strong', {}, has ? number(c.value, c.digits) : '–', has && c.unit ? el('span', { className: c.unit === '%' ? 'tight' : '', textContent: c.unit === '%' ? '%' : ` ${c.unit}` }) : null),
    el('p', {}, note ?? ''),
    has && typeof c.meter === 'number' ? el('div', { className: 'meter' }, bar(c.meter)) : null,
    c.series?.length > 2 ? chart(c) : null,
  );
}
function bar(value) {
  const i = el('i');
  i.style.width = `${Math.max(0, Math.min(100, value))}%`;
  return i;
}
function drawWidgets() {
  render($('widgets'), state.widgets.map(({ at, ...c }) => (c.problem ? { ...c, at } : { ...c, at: !!at })), () => [
    ...state.widgets.map(card),
    el('nav', { className: 'page-links', 'aria-label': 'Site' }, state.about && el('a', { href: '/about/' }, state.about), el('a', { href: '/map/' }, 'Map')),
  ]);
}

// ---- Panels that are part of this page ----
function historyBars(app) {
  const paths = { 1: '', 0: '', '-': '' };
  [...app.history].forEach((c, i) => (paths[c] += `M${i * 5} 0h3.4v18h-3.4z`));
  const downs = [...app.history].filter((c) => c === '0').length;
  const label = downs ? `Down during ${downs} of the last 48 half hours` : 'No outages seen in the last 24 hours';
  return svg('svg', { viewBox: '0 0 240 18', preserveAspectRatio: 'none', role: 'img', 'aria-label': label },
    svg('title', {}, label), svg('path', { d: paths['-'], fill: '#d9dde6' }), svg('path', { d: paths[1], fill: '#1f4fff' }), svg('path', { d: paths[0], fill: '#c21f1f' }));
}
function summary() {
  const apps = counted();
  const down = apps.filter((a) => a.up === false);
  const waiting = apps.some((a) => a.up === null);
  return {
    down,
    short: lost ? `Can’t reach ${state.server}` : waiting ? 'Checking apps' : `${apps.length - down.length} of ${apps.length} up`,
    long: lost ? `This page can’t reach ${state.server} right now.` : waiting ? 'Checking every app.'
      : down.length === 0 ? `All ${apps.length} apps are up.`
      : `${apps.length - down.length} of ${apps.length} apps are up. ${new Intl.ListFormat('en').format(down.map((a) => a.name))} ${down.length === 1 ? 'is' : 'are'} down.`,
  };
}
const age = (ms) => {
  const m = Math.max(0, Math.floor(ms / 60e3));
  return m < 1 ? '<1m' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`;
};
const word = (a) => (a.up === null ? 'Checking' : a.up ? `${a.ms} ms` : optional(a) ? 'Off' : a.since != null ? `Down ${age(state.now - a.since)}` : 'Down');

const PANELS = {
  status: {
    title: 'System status', width: 560, height: 640,
    reload: () => refresh(true),
    draw(host) {
      const s = summary();
      const apps = counted().sort((a, b) => (a.up === false ? 0 : 1) - (b.up === false ? 0 : 1));
      render(host, [s.long, Math.floor(state.now / BUCKET), apps.map((a) => [a.id, a.history, word(a), a.frame])], () => [
        el('h3', {}, s.long),
        el('p', {}, 'Last 24 hours, 30 minutes per bar. Blue is up, red is down, and grey means not checked yet.'),
        ...apps.map((a) => appLink(a, { className: 'row' }, img(a), el('b', {}, a.name), historyBars(a), el('em', { className: a.up === false ? 'bad' : '' }, word(a)))),
      ]);
    },
  },
  about: { width: 680, height: 640, src: '/about/', get title() { return state.about; } },
  map: { title: 'Map', width: 680, height: 640, src: '/map/' },
};

function folderPanel(f) {
  return {
    title: f.name, width: 560, height: 600,
    reload: () => refresh(true),
    draw(host) {
      const list = inside(f.id);
      const on = list.filter((a) => a.up).length;
      const good = f.optional ? 'on' : 'up';
      render(host, [f, list.map((a) => [a.id, word(a), a.frame])], () => [
        el('h3', {}, on === list.length ? `All ${on} are ${good}.` : on ? `${on} of ${list.length} are ${good}.` : `None of them are ${good}.`),
        f.note && el('p', {}, f.note),
        ...list.map((a) => appLink(a, { className: 'row' }, img(a), el('b', {}, a.name), el('span', { className: 'd' }, a.desc), el('em', { className: !f.optional && a.up === false ? 'bad' : '' }, word(a)))),
      ].filter(Boolean));
    },
  };
}
/** Finds a built-in or folder panel. Ids are checked so saved layouts can't break the page. */
function panelFor(id) {
  if (id === 'about' && !state.about) return null;
  if (Object.hasOwn(PANELS, id)) return PANELS[id];
  const folder = folderOf(id);
  return folder ? folderPanel(folder) : null;
}

function reloadFrame(node, src) {
  if (!src.includes('#')) {
    node.src = src;
    return;
  }
  node.src = 'about:blank';
  setTimeout(() => { node.src = src; }, 0);
}

const wins = new Windows($('windows'), {
  changed: () => state && drawDock(),
  content(id) {
    const panel = panelFor(id);
    if (panel?.src) {
      const node = el('iframe', { src: panel.src, title: panel.title });
      return { ...panel, reload: () => reloadFrame(node, panel.src), node };
    }
    if (panel) {
      const node = el('div', { className: 'panel', tabIndex: 0, 'data-panel': id });
      panel.draw(node);
      return { ...panel, node };
    }
    const app = byId(id);
    if (!app || app.frame === false) return null;
    const node = el('iframe', { src: urlOf(app), title: app.name });
    // Everything an app needs, except steering this page to another address.
    node.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals');
    node.setAttribute('allow', 'fullscreen; clipboard-read; clipboard-write; camera; microphone');
    return { title: app.name, icon: `/icons/${app.icon}`, href: urlOf(app), reload: () => reloadFrame(node, urlOf(app)), node };
  },
});

// ---- Status-flip notifications ----
const seenUp = new Map();
function toast(text, kind, run) {
  const host = $('toasts');
  if (!host) return;
  const pill = el('button', { type: 'button', className: `toast glass ${kind}`, textContent: text });
  const remove = () => pill.remove();
  const id = setTimeout(remove, 6000);
  pill.addEventListener('click', () => { clearTimeout(id); remove(); run?.(); });
  host.append(pill);
  while (host.children.length > 3) host.firstElementChild.remove();
}
function notifyChanges() {
  const seed = seenUp.size === 0;
  const live = new Set();
  for (const a of state.apps) {
    live.add(a.id);
    if (a.up === null) continue;
    const prev = seenUp.get(a.id);
    if (!seed && prev !== undefined && prev !== a.up) {
      if (a.up) toast(`${a.name} is now up`, 'good', () => launch(a));
      else toast(optional(a) ? `${a.name} is now off` : `${a.name} went down`, optional(a) ? 'info' : 'bad', () => wins.open('status'));
    }
    seenUp.set(a.id, a.up);
  }
  for (const id of seenUp.keys()) if (!live.has(id)) seenUp.delete(id);
}

// ---- Search ----
let hits = [];
let picked = 0;
function winFace(id) {
  const app = byId(id);
  if (app) return img(app);
  const folder = folderOf(id);
  if (folder) return el('span', { className: 'tile folder' }, ...inside(folder.id).slice(0, 4).map(img));
  if (id === 'status') return svg('svg', { viewBox: '0 0 26 26', fill: '#1f4fff', 'aria-hidden': 'true' }, svg('path', { d: 'M3 22V14h5v8zM10.5 22V8h5v14zM18 22V3h5v19z' }));
  return el('img', { src: '/icons/site.svg', alt: '' });
}
function drawHits() {
  const input = $('q');
  const q = input.value.trim().toLowerCase();
  const list = $('hits');
  const words = input.value.trim();
  hits = [];
  if (!q && state && wins.list.size) {
    hits = [...wins.list.values()].sort((a, b) => b.z - a.z).slice(0, 6).map((w) => {
      const app = byId(w.id);
      const label = app?.name ?? panelFor(w.id)?.title ?? w.id;
      return { label, note: w.min ? 'Minimised' : 'Open', face: winFace(w.id), run: () => wins.open(w.id) };
    });
  } else if (q && state) {
    const score = (a) => {
      const name = a.name.toLowerCase();
      return name.startsWith(q) ? 0 : name.split(/[\s-]+/).some((p) => p.startsWith(q)) ? 1 : name.includes(q) ? 2 : a.desc.toLowerCase().includes(q) ? 3 : 9;
    };
    hits = state.apps.map((a) => [score(a), a]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).slice(0, 6)
      .map(([, a]) => {
        const w = wins.list.get(a.id);
        const note = a.up === false ? word(a) : w ? (w.min ? 'Minimised' : 'Open') : a.desc;
        return { label: a.name, note, face: img(a), run: () => launch(a) };
      });
    hits.push({
      label: `Search the web for “${words}”`, note: '',
      face: svg('svg', { viewBox: '0 0 26 26', fill: 'none', stroke: '#1f4fff', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, svg('path', { d: 'M17.500 17.500 23 23M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z' })),
      run: () => window.open(`${state.search}${encodeURIComponent(words)}`, '_blank', 'noopener'),
    });
  }
  picked = Math.min(picked, Math.max(0, hits.length - 1));
  list.hidden = !hits.length;
  input.setAttribute('aria-expanded', String(hits.length > 0));
  if (hits.length) input.setAttribute('aria-activedescendant', `hit-${picked}`);
  else input.removeAttribute('aria-activedescendant');
  list.replaceChildren(...hits.map((h, i) =>
    el('li', { id: `hit-${i}`, role: 'option', 'aria-selected': String(i === picked), onpointerdown: (e) => { e.preventDefault(); choose(i); } },
      h.face, h.label, h.note && el('small', {}, h.note))));
}
function choose(i) {
  const run = hits[i]?.run;
  $('q').value = '';
  $('q').blur();
  drawHits();
  run?.();
}
$('q').addEventListener('input', () => { picked = 0; drawHits(); });
$('q').addEventListener('focus', drawHits);
$('q').addEventListener('blur', () => { $('hits').hidden = true; $('q').setAttribute('aria-expanded', 'false'); });
$('q').addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter' && hits.length) { e.preventDefault(); choose(picked); }
  else if (e.key === 'Escape') { $('q').value = ''; drawHits(); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) {
    e.preventDefault();
    picked = (picked + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
    drawHits();
  }
});
addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input,textarea,[contenteditable]');
  if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    $('q').focus();
  } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyD' && !typing) {
    e.preventDefault();
    wins.hideAll();
  }
});

// ---- Keep it fresh ----
function draw() {
  const about = document.querySelector('[data-page=about]');
  about.hidden = !state.about;
  about.textContent = state.about;
  drawApps();
  drawWidgets();
  drawDock();
  $('summary').textContent = summary().short;
  for (const node of document.querySelectorAll('[data-panel]')) {
    const panel = panelFor(node.dataset.panel);
    if (panel) panel.draw(node);
    else wins.close(node.dataset.panel);
  }
}
let timer;
async function refresh(fresh = false) {
  clearTimeout(timer);
  try {
    const res = await fetch(fresh ? '/api/state?fresh=1' : '/api/state', { signal: AbortSignal.timeout(fresh ? 20e3 : 10e3) });
    if (!res.ok) throw new Error(String(res.status));
    const first = !state;
    state = await res.json();
    lost = false;
    notifyChanges();
    draw();
    if (first && !wins.restore() && innerWidth > 1240) wins.open('status', {});
  } catch {
    lost = true;
    if (state) draw();
    else $('summary').textContent = 'Can’t reach the server';
  }
  clearTimeout(timer);
  const starting = !state || state.apps.some((a) => a.up === null);
  if (!document.hidden) timer = setTimeout(refresh, lost || starting ? 4000 : 30e3);
}
document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : refresh()));

function tick() {
  const now = new Date();
  $('clock').textContent = phone.matches ? time(now) : now.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  setTimeout(tick, 60e3 - (now % 60e3) + 20);
}
$('summary').addEventListener('click', () => state && wins.open('status'));
for (const a of document.querySelectorAll('[data-page]')) {
  a.addEventListener('click', (e) => {
    if (!state || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    wins.open(a.dataset.page);
  });
}
tick();
refresh();
