/** Small DOM helpers. Anything that comes from a model, a user or the server goes through esc() before innerHTML. */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ENTITIES[c]);

/** First element of an HTML string. */
export function node(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Local storage that never throws (private windows, blocked storage, full quota). */
export const store = {
  get(key, fallback = null) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

/** Arrow-key movement between the buttons of a tab list, toolbar or menu. `click: false` only moves the focus. */
export function rove(root, selector, { vertical = false, click = true } = {}) {
  root.addEventListener('keydown', e => {
    const next = vertical ? ['ArrowDown', 'ArrowRight'] : ['ArrowRight', 'ArrowDown'];
    const prev = vertical ? ['ArrowUp', 'ArrowLeft'] : ['ArrowLeft', 'ArrowUp'];
    const items = $$(selector, root).filter(x => !x.disabled);
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    let j = -1;
    if (next.includes(e.key)) j = (i + 1) % items.length;
    else if (prev.includes(e.key)) j = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    if (j < 0) return;
    e.preventDefault();
    items[j].focus();
    if (click) items[j].click();
  });
}
