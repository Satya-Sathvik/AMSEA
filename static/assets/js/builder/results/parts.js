/** Building blocks for the results pages. */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';

/** Which part of a page came from where. Every results page uses the same three labels. */
export const TAG = {
  model: '<span class="tag violet origin" title="Text or data written by the language model">Written by the model</span>',
  template: '<span class="tag origin" title="Produced by AMSEA’s own tested templates and rules">From the template</span>',
  measured: '<span class="tag green origin" title="Measured by running or scanning the generated code">Measured</span>',
  offline: '<span class="tag origin" title="Built from AMSEA’s reference designs, without a language model">Offline engine</span>',
};
/** Origin of an agent step, from the run's provenance record. */
export const origin = (ctx, step) => {
  const source = (ctx.data.provenance || []).find(p => p.step === step)?.source;
  return source ? TAG[source === 'llm' ? 'model' : 'offline'] : '';
};

export const sect = (title, body, { tag = '', note = '', side = '' } = {}) => (body ? `<section class="rs"><header><h2>${esc(title)}</h2>${tag}${side ? `<span class="rs-side">${side}</span>` : ''}</header>${note ? `<p class="rs-note">${note}</p>` : ''}${body}</section>` : '');
export const list = items => (items?.length ? `<ul class="rlist">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
export const grid = (heads, rows, cls = '') => (rows.length ? `<div class="rtable ${cls}"><table><thead><tr>${heads.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td data-label="${esc(heads[i])}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '');
/** A line of figures. Each entry: [value, label, tone?] */
export const figures = rows => `<dl class="figs">${rows.filter(r => r[0] != null && r[0] !== '').map(([v, l, tone]) => `<div><dt>${esc(l)}</dt><dd class="${tone || ''}">${esc(v)}</dd></div>`).join('')}</dl>`;
export const codeLink = (file, line) => `<a class="link mono" href="#" data-code="${esc(file)}" data-line="${line || ''}">${esc(file)}${line ? `:${line}` : ''}</a>`;

/** Reading layout: sections on the left, their names on the right. */
export function page(html, ctx) {
  const el = node(`<div class="rpage"><div class="rbody">${html}</div></div>`);
  const heads = $$('.rs > header h2', el);
  if (!ctx.compact && heads.length > 2) {
    heads.forEach((h, i) => { h.id = `s${i}`; h.tabIndex = -1; });
    const toc = node(`<nav class="rtoc" aria-label="On this page"><h2>On this page</h2><ul>${heads.map((h, i) => `<li><button data-to="s${i}">${esc(h.textContent)}</button></li>`).join('')}</ul></nav>`);
    toc.addEventListener('click', e => { const b = e.target.closest('[data-to]'); if (b) { const h = $(`#${b.dataset.to}`, el); h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }); } });
    el.append(toc);
  }
  return el;
}
export const missing = (what, why = '') => node(`<div class="empty">${icon('file', 26)}<h2>No ${esc(what)}</h2><p>${esc(why || 'The build stopped before this was produced.')}</p></div>`);
/** One pressed button in a group of filters. */
export const seg = (name, options, value) => `<div class="seg" role="group" aria-label="${esc(name)}">${options.map(([k, t]) => `<button data-filter="${esc(k)}" aria-pressed="${k === value}">${esc(t)}</button>`).join('')}</div>`;
