/** Shared interface behaviour: toasts, copy buttons, dialogs. */
import { $, esc, node } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { mark } from './mark.js';

export function toast(message, kind = 'ok') {
  let host = $('.toasts');
  if (!host) { host = node('<div class="toasts" role="status" aria-live="polite"></div>'); document.body.append(host); }
  const t = node(`<div class="toast ${kind}">${icon({ ok: 'check', bad: 'alert', info: 'info' }[kind], 16)}<span>${esc(message)}</span></div>`);
  host.append(t);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 260); }, kind === 'bad' ? 6000 : 3200);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no permission, or not a secure page */ }
  const area = node('<textarea class="sr-only" aria-hidden="true"></textarea>');
  area.value = text;
  (document.querySelector('dialog[open]') || document.body).append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

/** Copies, then confirms on the button itself. */
export async function copyFrom(button, text) {
  const ok = await copyText(typeof text === 'function' ? text() : text);
  if (!ok) { toast('The browser blocked copying. Select the text and press Ctrl+C.', 'bad'); return; }
  if (button.classList.contains('is-done')) return;
  const before = button.innerHTML;
  button.classList.add('is-done');
  button.innerHTML = button.classList.contains('icon-btn') ? icon('check', 16) : `${icon('check', 15)}Copied`;
  setTimeout(() => { button.classList.remove('is-done'); button.innerHTML = before; }, 1500);
}

/** Native modal dialog, removed from the page when it closes. Returns the element. */
export function dialog({ title, body, foot = '', width = 560, cls = '' }) {
  const d = node(`<dialog class="modal ${cls}" style="width:min(${width}px, calc(100vw - 32px))" aria-labelledby="dlg-title">
    <div class="modal-head"><h2 id="dlg-title">${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">${icon('close', 18)}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</dialog>`);
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

export const loading = (text = 'Loading') => `<div class="empty" role="status">${markLoading()}<p>${esc(text)}</p></div>`;
export const markLoading = (size = 40) => mark({ size, cls: 'mark-loading' });
export const emptyState = ({ glyph = '', title, text = '', actions = '' }) =>
  `<div class="empty">${glyph}<h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
export const notice = (kind, html, glyph) => `<div class="notice ${kind}">${icon(glyph || { warn: 'alert', bad: 'error', ok: 'check', info: 'info' }[kind], 16)}<div>${html}</div></div>`;
