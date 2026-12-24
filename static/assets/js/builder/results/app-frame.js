/** The generated application, running inside this server. */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { copyFrom } from '../../components/ui.js';

const SIZES = { desktop: ['monitor', 'Desktop', '100%'], tablet: ['tablet', 'Tablet', '820px'], phone: ['phone', 'Phone', '390px'] };

export function appFrame(ctx) {
  const url = api.previewUrl(ctx.id), demo = ctx.data.architecture?.contract?.demo, name = ctx.data.requirements?.project_name || 'the application';
  const logins = [['Customer', demo?.user], ['Admin', demo?.admin]].filter(x => x[1]?.email);
  const el = node(`<div class="frame">
    <div class="frame-bar">
      <div class="seg" role="group" aria-label="Preview width">${Object.entries(SIZES).map(([k, [g, t]]) => `<button data-size="${k}" aria-pressed="${k === 'desktop'}" title="${t}">${icon(g, 15)}<span>${t}</span></button>`).join('')}</div>
      <button class="icon-btn" data-reload aria-label="Reload the application" title="Reload">${icon('refresh', 16)}</button>
      ${logins.length ? `<div class="frame-login"><button class="btn btn-sm btn-ghost" aria-expanded="false" data-logins>${icon('key', 14)}Demo logins</button>
        <div class="frame-pop" hidden><p>Built-in accounts for trying the app. Change them before anyone else uses it.</p>${logins.map(([who, l]) => `<div><b>${who}</b><code>${esc(l.email)}</code><button class="icon-btn" data-copy="${esc(l.email)}" aria-label="Copy the ${who.toLowerCase()} email">${icon('copy', 14)}</button><code>${esc(l.password)}</code><button class="icon-btn" data-copy="${esc(l.password)}" aria-label="Copy the ${who.toLowerCase()} password">${icon('copy', 14)}</button></div>`).join('')}</div></div>` : ''}
    </div>
    <div class="frame-stage" data-size="desktop"><iframe src="${url}" title="${esc(name)}, running" loading="eager"></iframe></div></div>`);
  const frame = $('iframe', el), pop = $('.frame-pop', el), toggle = $('[data-logins]', el);
  const closePop = () => { if (pop && !pop.hidden) { pop.hidden = true; toggle.setAttribute('aria-expanded', false); } };
  el.addEventListener('pointerdown', e => { if (!e.target.closest('.frame-login')) closePop(); });
  addEventListener('blur', function leave() { if (el.isConnected) closePop(); else removeEventListener('blur', leave); });      // a click inside the app
  el.addEventListener('click', e => {
    const size = e.target.closest('[data-size]:is(button)'), copy = e.target.closest('[data-copy]');
    if (size) { $('.frame-stage', el).dataset.size = size.dataset.size; $$('button[data-size]', el).forEach(b => b.setAttribute('aria-pressed', b === size)); }
    else if (e.target.closest('[data-reload]')) { try { frame.contentWindow.location.reload(); } catch { frame.src = url; } }
    else if (copy) copyFrom(copy, copy.dataset.copy);
    else if (e.target.closest('[data-logins]')) { pop.hidden = !pop.hidden; toggle.setAttribute('aria-expanded', !pop.hidden); }
  });
  el.addEventListener('keydown', e => { if (e.key === 'Escape' && pop && !pop.hidden) { closePop(); toggle.focus(); } });
  return el;
}
