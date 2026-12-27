// Window manager: open, focus, drag, resize, fill, minimise, close, remember.
const SAVE = 'windows.v1';
const MIN_W = 320;
const MIN_H = 220;
const DOCK = 112; // Height the dock covers, with a little air above it.
const STEP = 30;
const icon = (d) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
};
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, Math.max(lo, hi)));

export class Windows {
  /** content(id) returns { title, icon?, href?, reload?, node, width?, height? } or null. */
  constructor(layer, { content, changed }) {
    this.layer = layer;
    this.content = content;
    this.changed = changed;
    this.list = new Map();
    this.z = 1;
    this.phone = matchMedia('(max-width:760px)');
    this.snapPreview = null;
    addEventListener('resize', () => this.list.forEach((w) => this.place(w)));
  }

  /** The visible work area: below the bar, down to the dock. */
  area() {
    const top = this.layer.getBoundingClientRect().top + scrollY;
    return { w: this.layer.clientWidth, h: Math.max(MIN_H, innerHeight - top) };
  }

  open(id, box) {
    const known = this.list.get(id);
    if (known) {
      this.show(known);
      if (!box) known.el.focus({ preventScroll: true });
      return known;
    }
    const c = this.content(id);
    if (!c) return null;
    const el = document.createElement('section');
    el.className = 'win';
    el.tabIndex = -1;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', c.title);
    const bar = document.createElement('header');
    if (c.icon) bar.append(Object.assign(new Image(), { src: c.icon, alt: '', draggable: false }));
    bar.append(Object.assign(document.createElement('h2'), { textContent: c.title }));
    const button = (label, d, run, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.title = label;
      b.setAttribute('aria-label', `${label}: ${c.title}`);
      b.append(icon(d));
      b.addEventListener('click', run);
      bar.append(b);
    };
    const w = { id, el, min: false, max: false, snap: null, ...this.start(c), ...box };
    if (w.snap !== 'left' && w.snap !== 'right') w.snap = null;
    if (w.max) w.snap = null;
    if (c.href) {
      const a = document.createElement('a');
      Object.assign(a, { href: c.href, target: '_blank', rel: 'noopener', title: 'Open in a new tab' });
      a.setAttribute('aria-label', `Open in a new tab: ${c.title}`);
      a.append(icon('M9 2h5v5M14 2 7.500 8.500M12 9.500V14H2V4h4.500'));
      bar.append(a);
    }
    if (c.reload) button('Reload', 'M13.5 8a5.5 5.5 0 1 1-1.3-3.6M13.5 2.5v3h-3', () => c.reload());
    button('Minimise', 'M3 8h10', () => this.hide(w), 'wide-only');
    button('Fill the screen', 'M3 3h10v10H3z', () => this.fill(w), 'wide-only');
    button('Close', 'M3 3l10 10M13 3 3 13', () => this.close(id));
    const body = document.createElement('div');
    body.className = 'body';
    // Clicks inside an app never reach this page, so a pane over each back
    // window catches the click that should bring it forward.
    const shield = Object.assign(document.createElement('div'), { className: 'shield' });
    body.append(c.node, shield);
    const grip = Object.assign(document.createElement('div'), { className: 'grip' });
    el.append(bar, body, grip);
    el.addEventListener('pointerdown', () => this.show(w), true);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close(id);
      else if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); this.snap(w, 'left'); }
      else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); this.snap(w, 'right'); }
      else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); this.fill(w); }
    });
    bar.addEventListener('dblclick', (e) => !e.target.closest('button,a') && this.fill(w));
    this.drag(bar, w, (dx, dy, from, e) => {
      if (w.max) return null;
      if (w.snap) {
        if (Math.abs(dx) <= 6 && Math.abs(dy) <= 6) return null;
        const half = Math.floor(this.area().w / 2);
        from.x = w.snap === 'right' ? half : 0;
        from.y = 0;
        w.snap = null;
        w.el.classList.remove('snapped');
      }
      const a = this.area();
      w.x = clamp(from.x + dx, 120 - w.w, a.w - 120);
      w.y = clamp(from.y + dy, 0, a.h - 60);
      const edge = e.clientX <= 24 ? 'left' : e.clientX >= innerWidth - 24 ? 'right' : null;
      this.previewSnap(edge);
      return edge;
    }, (edge) => {
      this.previewSnap(null);
      if (edge) {
        w.snap = edge;
        w.max = false;
        this.update();
      } else {
        this.save();
      }
    });
    this.drag(grip, w, (dx, dy, from) => {
      w.w = Math.max(MIN_W, from.w + dx);
      w.h = Math.max(MIN_H, from.h + dy);
    });
    this.list.set(id, w);
    this.layer.append(el);
    if (w.min) el.hidden = true;
    this.show(w, w.min);
    if (!box) el.focus({ preventScroll: true });
    return w;
  }

  start({ width = 980, height = 680 }) {
    const a = this.area();
    // Each new window steps down and right, so the ones behind stay reachable.
    const n = [...this.list.values()].filter((w) => !w.min).length % 4;
    const w = Math.min(width, a.w - 32);
    const h = Math.max(MIN_H, Math.min(height, a.h - DOCK - 26 - 3 * STEP));
    const left = clamp(a.w > 1240 ? 488 : 16, 8, a.w - w - 16 - 3 * STEP);
    return { w, h, x: left + n * STEP, y: 26 + n * STEP };
  }

  previewSnap(side) {
    if (!side) {
      if (this.snapPreview) this.snapPreview.hidden = true;
      return;
    }
    if (!this.snapPreview) {
      this.snapPreview = Object.assign(document.createElement('div'), { className: 'snap-preview', hidden: true });
      this.layer.append(this.snapPreview);
    }
    const a = this.area();
    const half = Math.floor(a.w / 2);
    const s = this.snapPreview.style;
    s.left = side === 'left' ? '0px' : `${half}px`;
    s.top = '0px';
    s.width = `${side === 'left' ? half : a.w - half}px`;
    s.height = `${a.h - DOCK}px`;
    this.snapPreview.hidden = false;
  }

  drag(handle, w, move, finish) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button,a') || this.phone.matches) return;
      e.preventDefault();
      const from = { ...w };
      let last;
      handle.setPointerCapture(e.pointerId);
      document.body.classList.add('moving');
      const onMove = (m) => {
        last = move(m.clientX - e.clientX, m.clientY - e.clientY, from, m);
        this.place(w);
      };
      const end = () => {
        handle.removeEventListener('pointermove', onMove);
        document.body.classList.remove('moving');
        if (finish) finish(last);
        else this.save();
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('lostpointercapture', end, { once: true });
    });
  }

  place(w) {
    const a = this.area();
    const s = w.el.style;
    const half = Math.floor(a.w / 2);
    w.el.classList.toggle('max', w.max);
    w.el.classList.toggle('snapped', Boolean(w.snap));
    const box = w.max
      ? { x: 0, y: 0, w: a.w, h: a.h - DOCK }
      : w.snap === 'left'
        ? { x: 0, y: 0, w: half, h: a.h - DOCK }
        : w.snap === 'right'
          ? { x: half, y: 0, w: a.w - half, h: a.h - DOCK }
          : { x: clamp(w.x, 120 - w.w, a.w - 120), y: clamp(w.y, 0, a.h - 60), w: Math.min(w.w, a.w), h: Math.min(w.h, a.h) };
    s.left = `${box.x}px`;
    s.top = `${box.y}px`;
    s.width = `${box.w}px`;
    s.height = `${box.h}px`;
  }

  front() {
    return [...this.list.values()].filter((w) => !w.min).sort((a, b) => b.z - a.z)[0];
  }

  show(w, quiet = false) {
    if (!quiet) {
      w.min = false;
      w.el.hidden = false;
    }
    if (this.front() !== w || !w.z) w.z = ++this.z;
    this.update();
  }

  hide(w) {
    w.min = true;
    w.el.hidden = true;
    this.update();
  }

  fill(w) {
    w.max = !w.max;
    if (w.max) w.snap = null;
    this.update();
  }

  snap(w, side) {
    if (side !== 'left' && side !== 'right') return;
    w.snap = w.snap === side ? null : side;
    if (w.snap) w.max = false;
    this.update();
  }

  hideAll() {
    for (const w of this.list.values()) {
      w.min = true;
      w.el.hidden = true;
    }
    this.update();
  }

  closeAll() {
    for (const w of this.list.values()) w.el.remove();
    this.list.clear();
    this.update();
  }

  close(id) {
    this.list.get(id)?.el.remove();
    this.list.delete(id);
    this.update();
  }

  /** What a dock icon does: open, bring forward, or tuck away if already in front. */
  toggle(id) {
    const w = this.list.get(id);
    if (w && !w.min && this.front() === w) this.hide(w);
    else this.open(id);
  }

  update() {
    const front = this.front();
    for (const w of this.list.values()) {
      w.el.style.zIndex = w.z;
      w.el.classList.toggle('back', w !== front);
      this.place(w);
    }
    this.save();
    this.changed();
  }

  save() {
    if (this.phone.matches || this.restoring) return;
    const out = [...this.list.values()].sort((a, b) => a.z - b.z).map(({ id, x, y, w, h, min, max, snap }) => ({ id, x, y, w, h, min, max, snap }));
    try {
      localStorage.setItem(SAVE, JSON.stringify(out));
    } catch {
      // Private browsing: the layout just won't be remembered.
    }
  }

  /** Reopens last time's windows. Returns false on a first visit. */
  restore() {
    if (this.phone.matches) return true;
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(SAVE));
    } catch {
      saved = null;
    }
    if (!Array.isArray(saved)) return false;
    this.restoring = true;
    for (const { id, ...box } of saved) {
      if ([box.x, box.y, box.w, box.h].every(Number.isFinite)) this.open(id, box);
    }
    this.restoring = false;
    return true;
  }
}
