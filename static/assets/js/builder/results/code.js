/** Read-only code explorer: folders, name search, file tabs, line numbers. */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { bytes } from '../../core/format.js';
import { highlight, language, redact } from '../../core/text.js';
import { copyFrom, notice } from '../../components/ui.js';
import { missing } from './parts.js';

const fileIcon = p => (/\.(py|html|sh|bat|js|css)$/.test(p) ? 'fileCode' : /\.md$/.test(p) ? 'fileText' : 'file');
const cache = new Map();

export function code(ctx, q = {}) {
  const files = ctx.files || [];
  if (!files.length) return missing('code');
  const rule = ctx.data.codeArtifacts?.llm_code?.validator, saved = ctx.memo.code ||= { tabs: [], open: '', shut: new Set(), query: '' };
  const el = node(`<div class="cx"><aside class="cx-tree"><div class="search">${icon('search', 15)}<input class="input" type="search" placeholder="Find a file" aria-label="Find a file"></div><nav aria-label="Files"></nav></aside>
    <section class="cx-main"><div class="cx-tabs" role="tablist" aria-label="Open files"></div><div class="cx-path"></div><div class="cx-note"></div><div class="cx-code" tabindex="0"></div></section></div>`);
  const nav = $('nav', el), search = $('input', el), box = $('.cx-code', el);

  const drawTree = () => {
    const term = search.value.trim().toLowerCase(), hit = files.filter(f => f.path.toLowerCase().includes(term));
    if (!hit.length) { nav.innerHTML = `<p class="hint cx-none">No file name contains “${esc(search.value)}”.</p>`; return; }
    const dirs = {};
    hit.forEach(f => { const i = f.path.lastIndexOf('/'); (dirs[i < 0 ? '' : f.path.slice(0, i)] ||= []).push(f); });
    const row = f => `<button class="cx-file" data-path="${esc(f.path)}" ${f.path === saved.open ? 'aria-current="true"' : ''}>${icon(fileIcon(f.path), 15)}<span class="truncate">${esc(f.path.split('/').pop())}</span></button>`;
    nav.innerHTML = Object.keys(dirs).filter(Boolean).sort().map(d => { const open = term || !saved.shut.has(d); return `<button class="cx-dir" data-dir="${esc(d)}" aria-expanded="${!!open}">${icon('chevron', 13)}${icon(open ? 'folderOpen' : 'folder', 15)}<span>${esc(d)}</span></button>${open ? `<div class="cx-in">${dirs[d].map(row).join('')}</div>` : ''}`; }).join('') + (dirs[''] || []).map(row).join('');
  };
  const drawTabs = () => {
    $('.cx-tabs', el).innerHTML = saved.tabs.map(p => `<span class="cx-tab ${p === saved.open ? 'on' : ''}"><button role="tab" aria-selected="${p === saved.open}" data-path="${esc(p)}">${esc(p.split('/').pop())}</button><button class="cx-x" data-shut="${esc(p)}" aria-label="Close ${esc(p)}">${icon('close', 12)}</button></span>`).join('');
  };
  async function open(path, line = 0) {
    if (!files.some(f => f.path === path)) path = files.find(f => f.path === 'backend/app.py')?.path || files[0].path;
    saved.open = path;
    if (!saved.tabs.includes(path)) saved.tabs.push(path);
    drawTree(); drawTabs();
    const f = files.find(x => x.path === path), key = `${ctx.id}:${path}`;
    $('.cx-path', el).innerHTML = `<span class="mono truncate">${esc(path.replace(/\//g, ' / '))}</span><span class="dim">${bytes(f.bytes)}</span><button class="btn btn-sm btn-ghost" data-copy>${icon('copy', 14)}Copy</button>`;
    $('.cx-note', el).innerHTML = '';
    if (!cache.has(key)) box.innerHTML = Array.from({ length: 8 }, (_, i) => `<div class="skeleton" style="height:12px;margin:9px 16px;width:${[42, 60, 35, 70, 52, 30, 64, 48][i]}%"></div>`).join('');
    try {
      if (!cache.has(key)) cache.set(key, redact(await api.file(ctx.id, path)));
    } catch (e) { if (saved.open === path) box.innerHTML = notice('bad', esc(e.message)); return; }
    if (saved.open !== path) return;
    const text = cache.get(key), src = text.split('\n');
    let from = -1, to = -1;
    if (rule && path === 'backend/app.py') {               // the one function in the backend that the model wrote itself
      from = src.findIndex(l => l.startsWith(`def ${rule.function}(`));
      if (from >= 0) { to = from + 1; while (to < src.length && (/^\s/.test(src[to]) || src[to] === '')) to++; while (src[to - 1] === '') to--; }
      if (from >= 0) $('.cx-note', el).innerHTML = `<p>${icon('user', 14)}Lines ${from + 1} to ${to} were written by <span class="mono">${esc(rule.model)}</span>. Everything else in this file comes from the template. <button class="link" data-line="${from + 1}">Show them</button></p>`;
    }
    if (!text.trim()) box.innerHTML = '<div class="empty"><p>This file is empty.</p></div>';
    else box.innerHTML = `<pre class="code lined">${highlight(text, language(path)).split('\n').map((l, i) => `<span id="L${i + 1}" class="${i >= from && i < to ? 'ai' : ''}${i + 1 === line ? ' hit' : ''}">${l || ' '}</span>`).join('')}</pre>`;
    if (line) $(`#L${line}`, box)?.scrollIntoView({ block: 'center' }); else box.scrollTop = 0;
  }
  el.addEventListener('click', e => {
    const p = e.target.closest('[data-path]'), dir = e.target.closest('[data-dir]'), shut = e.target.closest('[data-shut]'), l = e.target.closest('[data-line]'), copy = e.target.closest('[data-copy]');
    if (shut) {
      const i = saved.tabs.indexOf(shut.dataset.shut);
      saved.tabs.splice(i, 1);
      if (!saved.tabs.length) { saved.open = ''; drawTabs(); drawTree(); $('.cx-path', el).innerHTML = $('.cx-note', el).innerHTML = ''; box.innerHTML = '<div class="empty"><p>Choose a file on the left.</p></div>'; }
      else if (saved.open === shut.dataset.shut) open(saved.tabs[Math.max(0, i - 1)]); else drawTabs();
    } else if (p) open(p.dataset.path);
    else if (dir) { const d = dir.dataset.dir; saved.shut.has(d) ? saved.shut.delete(d) : saved.shut.add(d); drawTree(); $(`[data-dir="${CSS.escape(d)}"]`, nav)?.focus(); }
    else if (l) $(`#L${l.dataset.line}`, box)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    else if (copy) copyFrom(copy, () => cache.get(`${ctx.id}:${saved.open}`) || '');
  });
  search.addEventListener('input', drawTree);
  open(q.file || saved.open || 'backend/app.py', +q.line || 0);
  return el;
}
