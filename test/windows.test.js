import assert from 'node:assert/strict';
import { test } from 'node:test';

class FakeClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach((n) => this.set.add(n)); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : Boolean(force);
    if (on) this.set.add(name);
    else this.set.delete(name);
    return on;
  }
  contains(name) { return this.set.has(name); }
}

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.style = {};
    this.hidden = false;
    this.parentNode = null;
    this.clientWidth = 1400;
  }
  set className(v) {
    this.classList = new FakeClassList();
    for (const part of String(v).split(/\s+/).filter(Boolean)) this.classList.add(part);
  }
  get className() { return [...this.classList.set].join(' '); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.get(k); }
  append(...nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') n.parentNode = this;
      this.children.push(n);
    }
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter((f) => f !== fn));
  }
  closest() { return null; }
  setPointerCapture() {}
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn({ target: this, preventDefault() {}, ...event });
  }
  getBoundingClientRect() { return { top: 56 }; }
  focus() { this.focused = true; }
  queryAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) if (c instanceof FakeElement) c.queryAll(pred, out);
    return out;
  }
}

const storage = new Map();
globalThis.document = {
  body: new FakeElement('body'),
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
};
globalThis.Image = class extends FakeElement { constructor() { super('img'); } };
globalThis.matchMedia = () => ({ matches: false });
globalThis.addEventListener = () => {};
globalThis.scrollY = 0;
globalThis.innerWidth = 1400;
globalThis.innerHeight = 900;
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};

const { Windows } = await import('../public/windows.js');

function makeWins(extra = {}, reset = true) {
  if (reset) storage.clear();
  const layer = new FakeElement('div');
  let changes = 0;
  const reloads = [];
  const wins = new Windows(layer, {
    changed: () => { changes++; },
    content: (id) => {
      if (id === 'missing') return null;
      const base = { title: `App ${id}`, node: new FakeElement('div'), ...extra[id] };
      if (extra[id]?.reload === true) base.reload = () => reloads.push(id);
      return base;
    },
  });
  return { wins, layer, reloads, changes: () => changes };
}

test('open mounts a window, brings existing to front, and ignores missing content', () => {
  const { wins, layer, changes } = makeWins();
  assert.equal(wins.open('missing'), null);
  const a = wins.open('a');
  const b = wins.open('b');
  assert.equal(layer.children.length, 2);
  assert.equal(wins.front(), b);
  assert.ok(b.z > a.z);
  const aAgain = wins.open('a');
  assert.equal(aAgain, a);
  assert.equal(layer.children.length, 2);
  assert.equal(wins.front(), a);
  assert.ok(changes() >= 3);
});

test('hide, toggle, fill, and close update window state', () => {
  const { wins, layer } = makeWins();
  const a = wins.open('a');
  const b = wins.open('b');
  wins.toggle('b');
  assert.equal(b.min, true);
  assert.equal(b.el.hidden, true);
  assert.equal(wins.front(), a);
  wins.toggle('b');
  assert.equal(b.min, false);
  assert.equal(b.el.hidden, false);
  assert.equal(wins.front(), b);
  wins.fill(b);
  assert.equal(b.max, true);
  assert.equal(b.el.classList.contains('max'), true);
  wins.fill(b);
  assert.equal(b.max, false);
  wins.close('b');
  assert.equal(wins.list.has('b'), false);
  assert.equal(layer.children.length, 1);
});

test('save and restore persist geometry and ignore corrupted or invalid entries', () => {
  const { wins } = makeWins();
  wins.open('a', { x: 100, y: 80, w: 600, h: 420, min: false, max: true });
  wins.open('b', { x: 140, y: 120, w: 500, h: 380, min: true, max: false });

  const second = makeWins({}, false);
  assert.equal(second.wins.restore(), true);
  assert.equal(second.wins.list.get('a').x, 100);
  assert.equal(second.wins.list.get('a').max, true);
  assert.equal(second.wins.list.get('b').min, true);
  assert.equal(second.wins.list.get('b').el.hidden, true);

  storage.set('windows.v1', '{broken');
  assert.equal(makeWins({}, false).wins.restore(), false);

  storage.set('windows.v1', JSON.stringify([{ id: 'a', x: 'bad', y: 0, w: 400, h: 300 }, { id: 'b', x: 10, y: 20, w: 400, h: 300 }]));
  const third = makeWins({}, false);
  assert.equal(third.wins.restore(), true);
  assert.equal(third.wins.list.has('a'), false);
  assert.equal(third.wins.list.has('b'), true);
});

test('reload button renders only when content provides reload()', () => {
  const { wins, reloads } = makeWins({ withReload: { reload: true }, plain: {} });
  const w1 = wins.open('withReload');
  const w2 = wins.open('plain');
  const reloadBtn1 = w1.el.queryAll((n) => n.tagName === 'BUTTON' && n.title === 'Reload');
  const reloadBtn2 = w2.el.queryAll((n) => n.tagName === 'BUTTON' && n.title === 'Reload');
  assert.equal(reloadBtn1.length, 1);
  assert.equal(reloadBtn2.length, 0);
  reloadBtn1[0].dispatch('click');
  assert.deepEqual(reloads, ['withReload']);
});

test('snap tiles left/right, toggles off, clears on fill, and sanitizes on restore', () => {
  const { wins } = makeWins();
  const w = wins.open('a');
  wins.snap(w, 'left');
  assert.equal(w.snap, 'left');
  assert.equal(w.el.classList.contains('snapped'), true);
  assert.equal(w.el.style.left, '0px');
  assert.equal(w.el.style.width, '700px');

  wins.snap(w, 'right');
  assert.equal(w.snap, 'right');
  assert.equal(w.el.style.left, '700px');

  wins.snap(w, 'right');
  assert.equal(w.snap, null);
  assert.equal(w.el.classList.contains('snapped'), false);

  wins.snap(w, 'left');
  wins.fill(w);
  assert.equal(w.max, true);
  assert.equal(w.snap, null);

  wins.fill(w);
  wins.snap(w, 'right');
  const restored = makeWins({}, false);
  assert.equal(restored.wins.restore(), true);
  assert.equal(restored.wins.list.get('a').snap, 'right');

  storage.set('windows.v1', JSON.stringify([{ id: 'b', x: 10, y: 20, w: 400, h: 300, snap: 'diagonal' }, { id: 'c', x: 10, y: 20, w: 400, h: 300, max: true, snap: 'left' }]));
  const sanitized = makeWins({}, false);
  assert.equal(sanitized.wins.restore(), true);
  assert.equal(sanitized.wins.list.get('b').snap, null);
  assert.equal(sanitized.wins.list.get('c').max, true);
  assert.equal(sanitized.wins.list.get('c').snap, null);
});

test('dragging a snapped window ignores <=6px jitter and unsnaps from its snapped position', () => {
  const { wins } = makeWins();
  const w = wins.open('a', { x: 40, y: 60, w: 500, h: 400 });
  wins.snap(w, 'right');
  const bar = w.el.children[0];

  // Small jitter near edge should keep the window snapped and show no preview.
  bar.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 1390, clientY: 10 });
  bar.dispatch('pointermove', { clientX: 1395, clientY: 12 });
  assert.equal(w.snap, 'right');
  assert.equal(wins.snapPreview, null);
  bar.dispatch('lostpointercapture');
  assert.equal(w.snap, 'right');

  // Drag past 6px should unsnap relative to the right-half box (x=700, y=0), not stale x=40.
  bar.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 900, clientY: 20 });
  bar.dispatch('pointermove', { clientX: 920, clientY: 45 });
  assert.equal(w.snap, null);
  assert.equal(w.x, 720);
  assert.equal(w.y, 25);
  bar.dispatch('lostpointercapture');
  assert.equal(w.snap, null);
});

test('keyboard shortcuts snap, maximize, and close focused windows', () => {
  const { wins } = makeWins();
  const w = wins.open('a');
  w.el.dispatch('keydown', { altKey: true, key: 'ArrowLeft' });
  assert.equal(w.snap, 'left');
  w.el.dispatch('keydown', { altKey: true, key: 'ArrowRight' });
  assert.equal(w.snap, 'right');
  w.el.dispatch('keydown', { altKey: true, key: 'ArrowUp' });
  assert.equal(w.max, true);
  assert.equal(w.snap, null);
  w.el.dispatch('keydown', { key: 'Escape' });
  assert.equal(wins.list.has('a'), false);
});

test('hideAll minimises all windows and closeAll removes them', () => {
  const { wins, layer } = makeWins();
  const a = wins.open('a');
  const b = wins.open('b');
  wins.hideAll();
  assert.equal(a.min, true);
  assert.equal(b.min, true);
  assert.equal(a.el.hidden, true);
  assert.equal(b.el.hidden, true);
  assert.equal(wins.front(), undefined);

  wins.closeAll();
  assert.equal(wins.list.size, 0);
  assert.equal(layer.children.length, 0);
});
