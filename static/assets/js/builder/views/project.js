/** Results of one build. Route: #/project/<id>/<tab> */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { loading, emptyState } from '../../components/ui.js';
import { mark } from '../../components/mark.js';
import { live } from '../session.js';
import { go } from '../router.js';
import { unfinished } from './complete.js';
import { appFrame } from '../results/app-frame.js';
import { metrics } from '../results/metrics.js';
import { code } from '../results/code.js';
import { requirements } from '../results/requirements.js';
import { architecture } from '../results/architecture.js';
import { plan } from '../results/plan.js';
import { tests } from '../results/tests.js';
import { review } from '../results/review.js';
import { docs } from '../results/docs.js';
import { trace } from '../results/trace.js';

/** id, label, icon, renderer, count, fills the pane (own scrolling) */
const GROUPS = [
  ['Overview', [['app', 'Live app', 'app', appFrame, null, true], ['metrics', 'Metrics', 'gauge', metrics]]],
  ['Development', [['code', 'Code', 'codegen', code, c => c.files.length, true], ['requirements', 'Requirements', 'requirements', requirements, c => c.data.requirements?.functional.length], ['architecture', 'Architecture', 'architecture', architecture], ['plan', 'Plan', 'planning', plan, c => c.data.taskList?.task_count]]],
  ['Quality', [['tests', 'Tests', 'testing', tests, c => c.data.testResults && `${c.data.testResults.passed}/${c.data.testResults.total}`], ['review', 'Code review', 'review', review, c => c.data.review?.score]]],
  ['Documentation', [['docs', 'Docs', 'documentation', docs, c => c.data.docs?.files?.length, true], ['trace', 'LLM trace', 'trace', trace, c => c.data.llmTrace?.length || null, true]]],
];
const TABS = Object.fromEntries(GROUPS.flatMap(g => g[1]).map(t => [t[0], t]));

export function mount(host, route, { setTop }) {
  const id = route.id;
  let ctx = null, el = null, dead = false;
  setTop([['Project history', '#/projects'], ['Project']]);
  host.innerHTML = loading('Opening the project');
  load();
  async function load() {
    try {
      const [data, files, stream] = await Promise.all([api.project(id), api.files(id), eventsOf(id)]);
      if (dead) return;
      ctx = { id, data, files, events: stream, memo: {} };
      build();
    } catch (e) {
      if (dead) return;
      if (e.status === 409 && live.session?.id === id && live.session.status === 'running') { go(`#/build/${id}`, true); return; }
      host.innerHTML = e.status === 409 ? emptyState({ glyph: mark({ size: 44, states: {} }), title: 'This build has no results', text: 'It is still running, or it was interrupted before it could be saved.', actions: `<a class="btn btn-primary" href="#/build/${esc(id)}">Open the build</a><a class="btn" href="#/projects">Project history</a>` })
        : emptyState({ glyph: icon(e.status === 404 ? 'search' : 'unplug', 28), title: e.status === 404 ? 'Project not found' : 'The project could not be opened', text: e.status === 404 ? 'It may have been deleted from the workspace folder.' : e.message, actions: `<button class="btn btn-primary" data-retry>Try again</button><a class="btn" href="#/projects">Project history</a>` });
      $('[data-retry]', host)?.addEventListener('click', () => { host.innerHTML = loading('Opening the project'); load(); });
    }
  }
  function build() {
    const d = ctx.data, name = d.requirements?.project_name || 'Unfinished project', built = !!d.codeArtifacts;
    setTop([['Project history', '#/projects'], [name]], built ? `<a class="btn btn-sm" href="${api.downloadUrl(id)}" download>${icon('download', 14)}<span>Download ZIP</span></a><a class="btn btn-sm btn-primary" href="${api.previewUrl(id)}" target="_blank" rel="noopener">${icon('external', 14)}<span>Open Application</span></a>` : '', name);
    const states = Object.fromEntries(ctx.events.filter(e => e.type === 'agent').map(e => [e.agent, e.status]));
    const has = { app: built, code: ctx.files.length, requirements: d.requirements, architecture: d.architecture, plan: d.taskList, tests: d.testResults || d.testArtifacts, review: d.review, docs: d.docs?.files?.length, trace: true, metrics: true };
    el = node(`<div class="proj"><aside class="proj-nav">
      <div class="proj-id">${mark({ size: 30, states, label: `${Object.values(states).filter(s => s === 'done').length} of 7 agents finished` })}<div><h1 class="truncate">${esc(name)}</h1><p title="${esc(d.prompt || '')}">${esc(d.prompt || '')}</p></div></div>
      <nav aria-label="Results">${GROUPS.map(([g, tabs]) => `<div class="proj-group"><h2>${g}</h2><ul>${tabs.map(([k, label, glyph, , count]) => { const n = has[k] && count ? count(ctx) : null; return `<li><a href="#/project/${esc(id)}/${k}" data-tab="${k}" ${has[k] ? '' : 'class="is-empty"'}>${icon(glyph, 16)}<span>${label}</span>${n != null ? `<span class="count">${esc(n)}</span>` : ''}</a></li>`; }).join('')}</ul></div>`).join('')}</nav></aside><section class="proj-main" tabindex="-1"></section></div>`);
    host.replaceChildren(el);
    show(route);
  }
  function show(r) {
    if (!el) return;
    const built = ctx.data.codeArtifacts, k = TABS[r.tab] ? r.tab : built ? 'app' : 'stop', out = $('.proj-main', el);
    $$('[data-tab]', el).forEach(a => { if (a.dataset.tab === k) { a.setAttribute('aria-current', 'page'); const n = a.closest('nav'); if (n.scrollWidth > n.clientWidth) n.scrollTo({ left: a.offsetLeft - 40 }); } else a.removeAttribute('aria-current'); });
    out.dataset.fill = !!TABS[k]?.[5];
    if (k === 'app' && !built || k === 'stop') { out.dataset.fill = false; out.replaceChildren(unfinished(ctx.data, ctx.events, id)); } else out.replaceChildren(TABS[k][3](ctx, r.q));
    out.scrollTop = 0;
  }
  host.addEventListener('click', onCode);
  function onCode(e) {
    const a = e.target.closest('a[data-code]');
    if (a) { e.preventDefault(); go(`#/project/${id}/code?file=${encodeURIComponent(a.dataset.code)}&line=${a.dataset.line}`); }
  }
  return {
    update(r) { if (r.id !== id) return false; route = r; show(r); return true; },
    destroy() { dead = true; host.removeEventListener('click', onCode); },
  };
}
/** The recorded events of a finished run. The endpoint streams them and then closes. */
async function eventsOf(id) {
  try { return (await api.eventsText(id)).split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6))); } catch { return []; }
}
