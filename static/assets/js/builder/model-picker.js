/** Model selector: shows what is connected and switches between the models that are installed there. */
import { $, $$, esc, node, rove } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast } from '../components/ui.js';
import { app, onApp, readiness, saveSettings, shortWhere } from './state.js';

export function modelPicker() {
  const el = node(`<div class="picker"><button type="button" class="picker-btn" aria-haspopup="menu" aria-expanded="false"></button><div class="picker-pop" hidden></div></div>`);
  const btn = $('.picker-btn', el), pop = $('.picker-pop', el);
  let busy = false;

  const paint = () => {
    const r = readiness();
    btn.innerHTML = `<span class="dot ${busy ? 'busy' : r.dot}"></span><span class="picker-name">${esc(r.key === 'none' ? 'No model' : r.label)}</span><span class="picker-where">${esc(shortWhere(r.where))}</span>${icon('down', 14)}`;
    btn.setAttribute('aria-label', `Model: ${r.label}${r.where ? `, ${shortWhere(r.where)}` : ''}. Change`);
    if (!pop.hidden) menu();
  };
  const menu = () => {
    const s = app.status, r = readiness(), end = s?.endpoints?.find(e => e.url === s.url);
    const key = end && end.kind === 'local' ? 'local_model' : 'remote_model', wanted = app.settings?.[key] || 'auto';
    const models = (end?.models || []).filter(m => !/embed/.test(m));
    pop.innerHTML = (r.key === 'ready' ? `<p class="picker-head">Installed on ${esc(shortWhere(s.where))}</p><div role="menu" aria-label="Models">${['auto', ...models].map(m =>
      `<button type="button" role="menuitemradio" data-model="${esc(m)}" aria-checked="${m === wanted}"><span>${m === 'auto' ? 'Automatic' : esc(m)}</span>${m === 'auto' ? `<small>Best installed, now ${esc(s.model)}</small>` : ''}${m === wanted ? icon('check', 15) : ''}</button>`).join('')}</div>`
      : `<p class="picker-note">${esc(r.key === 'offline' ? 'AI is switched off in Model settings. Builds use fixed reference designs.' : r.key === 'server' ? app.error : 'No model is connected yet.')}</p>`)
      + `<a class="picker-foot" href="#/settings">${icon('sliders', 15)}Model settings</a>`;
    pop.dataset.key = key;
  };
  const show = on => {
    if (on) menu();
    pop.hidden = !on;
    btn.setAttribute('aria-expanded', on);
    if (on) ($('[aria-checked="true"]', pop) || $('button,a', pop))?.focus();
  };
  btn.addEventListener('click', () => show(pop.hidden));
  el.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); show(false); btn.focus(); } });
  const outside = e => { if (!el.contains(e.target)) show(false); };
  document.addEventListener('pointerdown', outside);
  el.addEventListener('focusout', e => { if (e.relatedTarget && !el.contains(e.relatedTarget)) show(false); });
  rove(pop, '[data-model]', { vertical: true, click: false });
  pop.addEventListener('click', async e => {
    const b = e.target.closest('[data-model]');
    if (!b) return;
    const model = b.dataset.model;
    show(false); btn.focus(); busy = true; paint();
    try {
      await saveSettings({ [pop.dataset.key]: model });
      const r = readiness();
      toast(r.key === 'ready' ? `Next builds use ${r.label}` : 'The model did not answer after switching', r.key === 'ready' ? 'ok' : 'bad');
    } catch (err) { toast(err.message, 'bad'); }
    busy = false; paint();
  });
  const off = onApp(paint);
  return { el, destroy() { off(); document.removeEventListener('pointerdown', outside); } };
}
