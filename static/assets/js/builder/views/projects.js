/** Every build saved in the workspace folder. */
import { $, $$, esc, node, plural } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { dateTime, duration } from '../../core/format.js';
import { mark } from '../../components/mark.js';
import { emptyState, notice } from '../../components/ui.js';
import { splitModel } from '../state.js';

const memo = { term: '', show: 'all', sort: 'new' };

export function mount(host, route, { setTop }) {
  setTop([['Project history']], `<a class="btn btn-sm btn-primary" href="#/new">${icon('plus', 14)}New project</a>`);
  const el = node(`<div class="hist"><header><h1>Project history</h1><p class="muted" id="hist-count"></p></header>
    <div class="hist-tools" hidden><div class="search">${icon('search', 15)}<input class="input" type="search" placeholder="Search names and prompts" aria-label="Search names and prompts"></div>
      <div class="seg" role="group" aria-label="Status">${[['all', 'All'], ['ok', 'Completed'], ['bad', 'Unfinished']].map(([k, t]) => `<button data-show="${k}">${t}</button>`).join('')}</div>
      <select class="select" aria-label="Sort"><option value="new">Newest first</option><option value="old">Oldest first</option></select></div>
    <div class="hist-list" aria-busy="true">${'<div class="skeleton hist-skel"></div>'.repeat(5)}</div></div>`);
  host.append(el);
  const out = $('.hist-list', el), input = $('input', el), sort = $('.select', el);
  input.value = memo.term; sort.value = memo.sort;
  let all = [], dead = false;
  load();
  async function load() {
    try { all = await api.projects(); } catch (e) {
      if (!dead) { out.innerHTML = notice('bad', `<strong>The history could not be loaded.</strong> ${esc(e.message)}<div class="actions"><button class="btn btn-sm" data-retry>Try again</button></div>`); out.removeAttribute('aria-busy'); }
      return;
    }
    if (dead) return;
    out.removeAttribute('aria-busy');
    $('.hist-tools', el).hidden = !all.length;
    draw();
  }
  function draw() {
    $$('[data-show]', el).forEach(b => b.setAttribute('aria-pressed', b.dataset.show === memo.show));
    if (!all.length) {
      $('#hist-count', el).textContent = '';
      out.innerHTML = emptyState({ glyph: mark({ size: 48, states: {} }), title: 'Your first application starts here.', text: 'Finished and unfinished builds are listed on this page.', actions: '<a class="btn btn-primary" href="#/new">Create Project</a>' });
      return;
    }
    const term = memo.term.toLowerCase(), rows = all.filter(p => (memo.show === 'all' || (memo.show === 'ok') === !!p.success) && (!term || `${p.name} ${p.prompt}`.toLowerCase().includes(term)))
      .sort((a, b) => (memo.sort === 'new' ? b.created - a.created : a.created - b.created));
    $('#hist-count', el).textContent = rows.length === all.length ? `${plural(all.length, 'build')} saved on this computer` : `${rows.length} of ${plural(all.length, 'build')}`;
    out.innerHTML = !rows.length ? emptyState({ glyph: icon('search', 26), title: 'No build matches', text: 'Try another word, or show all builds.', actions: '<button class="btn" data-clear>Clear filters</button>' })
      : `<table class="hist-table"><thead><tr><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Model</th><th scope="col">Time</th><th scope="col">Tests</th><th scope="col">Score</th><th scope="col">Date</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table>`;
  }
  function row(p) {
    const m = splitModel(p.llm), built = p.built, name = p.name && p.name !== 'Project' ? p.name : '', href = `#/project/${esc(p.id)}`;
    const allPass = p.tests_total && p.tests_passed === p.tests_total;
    return `<tr data-href="${href}"><td class="h-name"><span class="h-mark">${mark({ size: 24, states: p.agents || {} })}</span><div><a href="${href}">${esc(name || 'Unfinished project')}</a><p title="${esc(p.prompt)}">${esc(p.prompt)}</p></div></td>
      <td data-label="Status"><span class="tag ${p.success ? 'green' : built ? 'orange' : 'red'}">${p.success ? 'Completed' : built ? 'Partly finished' : 'Failed'}</span></td>
      <td data-label="Model" class="h-model"><span class="${/:/.test(m.model) ? 'mono' : ''}">${esc(m.model)}</span><small>${esc(m.where)}</small></td>
      <td data-label="Time" class="num">${p.wall_seconds != null ? duration(p.wall_seconds) : '–'}</td>
      <td data-label="Tests" class="num ${p.tests_total ? (allPass ? 'good' : 'bad') : 'dim'}">${p.tests_total ? `${p.tests_passed}/${p.tests_total}` : '–'}</td>
      <td data-label="Score" class="num ${p.score == null ? 'dim' : ''}">${p.score ?? '–'}</td>
      <td data-label="Date" class="h-date">${dateTime(p.created)}</td>
      <td class="h-act"><a class="btn btn-sm btn-ghost" href="#/new?prompt=${encodeURIComponent(p.prompt)}" title="Copy this prompt into a new project">Reuse prompt</a></td></tr>`;
  }
  el.addEventListener('click', e => {
    const show = e.target.closest('[data-show]');
    if (show) { memo.show = show.dataset.show; draw(); }
    else if (e.target.closest('[data-clear]')) { Object.assign(memo, { term: '', show: 'all' }); input.value = ''; draw(); }
    else if (e.target.closest('[data-retry]')) load();
    else if (!e.target.closest('a, button') && !String(getSelection())) { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; }
  });
  input.addEventListener('input', () => { memo.term = input.value.trim(); draw(); });
  sort.addEventListener('change', () => { memo.sort = sort.value; draw(); });
  return { destroy() { dead = true; } };
}
