/** Workspace shell: routing, sidebar, top bar. Every view is a module with mount(host, route, {setTop}) -> {update?, destroy?}. */
import { $, $$, esc, reducedMotion, store } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { mark, wordmark } from '../components/mark.js';
import { emptyState, toast } from '../components/ui.js';
import { onApp, readiness, refreshInfo, shortWhere, app } from './state.js';
import { live, onLive, restoreRun } from './session.js';
import { go, parse, setNavigator } from './router.js';
import * as New from './views/new.js';
import * as Build from './views/build.js';
import * as Projects from './views/projects.js';
import * as Project from './views/project.js';
import * as Settings from './views/settings.js';
import * as Docs from './views/docs.js';

const VIEWS = { new: New, build: Build, projects: Projects, project: Project, settings: Settings, docs: Docs };
const shell = $('#shell'), side = $('#side'), top = $('#top'), main = $('#main');
let current = null, name = '';

/* ---------------------------------------------------------------- sidebar */
const NAV = [
  ['Workspace', [['new', 'plus', 'New project'], ['build', 'live', 'Live build'], ['projects', 'history', 'Project history']]],
  ['Configuration', [['settings', 'sliders', 'Model settings'], ['docs', 'docs', 'Documentation']]],
];
side.innerHTML = `
  <div class="side-head"><a href="index.html" class="side-logo" aria-label="AMSEA home page">${wordmark(22)}</a>
    <button class="icon-btn side-fold" id="fold" aria-label="Collapse sidebar">${icon('panel', 17)}</button>
    <button class="icon-btn side-shut" id="shut" aria-label="Close menu">${icon('close', 18)}</button></div>
  <nav aria-label="Workspace">${NAV.map(([title, items]) => `<div class="side-group"><h2>${title}</h2><ul>${items.map(([id, glyph, label]) =>
    `<li><a href="#/${id}" data-nav="${id}">${icon(glyph, 17)}<span class="side-label">${label}</span>${id === 'build' ? '<span class="side-run" id="side-run"></span>' : ''}</a></li>`).join('')}</ul></div>`).join('')}</nav>
  <a class="side-model" id="side-model" href="#/settings"></a>`;

const folded = () => store.get('amsea.side', innerWidth < 1280 ? 'folded' : 'open') === 'folded';
function paintFold() {
  const f = folded();
  shell.classList.toggle('folded', f);
  $('#fold').setAttribute('aria-label', f ? 'Expand sidebar' : 'Collapse sidebar');
  $('#fold').setAttribute('aria-expanded', !f);
  $$('[data-nav]', side).forEach(a => { a.title = f ? $('.side-label', a).textContent : ''; });
}
$('#fold').addEventListener('click', () => { shell.classList.add('moves'); store.set('amsea.side', folded() ? 'open' : 'folded'); paintFold(); });
paintFold();

const drawer = matchMedia('(max-width: 899px)');
function setDrawer(open) {
  shell.classList.toggle('drawer', open);
  $('#scrim').hidden = !open;
  side.inert = drawer.matches && !open;
  $('#menu')?.setAttribute('aria-expanded', open);
  if (open) $('#shut').focus();
}
$('#shut').addEventListener('click', () => { setDrawer(false); $('#menu')?.focus(); });
$('#scrim').addEventListener('click', () => setDrawer(false));
side.addEventListener('click', e => { if (e.target.closest('a')) setDrawer(false); });
addEventListener('keydown', e => { if (e.key === 'Escape' && shell.classList.contains('drawer')) { setDrawer(false); $('#menu')?.focus(); } });
drawer.addEventListener('change', () => setDrawer(false));

/* ---------------------------------------------------------------- top bar */
top.innerHTML = `<button class="icon-btn top-menu" id="menu" aria-label="Open menu" aria-expanded="false" aria-controls="side">${icon('menu', 19)}</button>
  <nav class="crumbs" aria-label="Breadcrumb"><ol id="crumbs"></ol></nav>
  <div class="top-actions" id="top-actions"></div>
  <a class="top-model" id="top-model" href="#/settings"></a>`;
$('#menu').addEventListener('click', () => setDrawer(true));
setDrawer(false);

/** Views call this to name themselves. @param {[string, string?][]} trail  text and optional link */
function setTop(trail, actions = '', title = '') {
  $('#crumbs').innerHTML = trail.map(([text, href], i) => `<li${i === trail.length - 1 ? ' aria-current="page"' : ''}>${href ? `<a href="${href}">${esc(text)}</a>` : `<span>${esc(text)}</span>`}</li>`).join('');
  $('#top-actions').innerHTML = actions;
  pageTitle = title || trail.at(-1)[0];
  paintTitle();
}
let pageTitle = 'Workspace';
function paintTitle() {
  const s = live.session, busy = s && s.status === 'running';
  document.title = busy ? `(${s.finished}/7) Building ${s.name || 'your app'}, AMSEA` : `${pageTitle}, AMSEA`;
}

/* ---------------------------------------------------------------- connection and running build */
onApp(() => {
  const r = readiness(), full = `${r.label}${r.where ? `, ${shortWhere(r.where)}` : ''}`;
  const state = { ready: 'Connected', none: 'Not connected', offline: 'AI switched off', fallback: 'No model connected', server: 'No connection', checking: 'Checking' }[r.key];
  $('#side-model').innerHTML = `<span class="dot ${r.dot}"></span><span class="side-label"><b>${esc(r.key === 'none' ? 'No model connected' : r.label)}</b><small>${esc(r.key === 'ready' ? `On ${shortWhere(r.where).replace('This', 'this')}` : r.key === 'none' ? 'Set one up' : state)}</small></span>${icon('settings', 16, 'side-gear')}`;
  $('#side-model').setAttribute('aria-label', `Model: ${full}. ${state}. Open settings`);
  $('#side-model').title = full;
  $('#top-model').innerHTML = `<span class="dot ${r.dot}"></span><span>${esc(r.label)}</span>`;
  $('#top-model').title = `${full}. Open model settings`;
});
let before = '';
onLive(s => {
  const el = $('#side-run'), st = s?.status || '';
  el.innerHTML = !s || st === 'missing' ? '' : mark({ size: 18, states: s.states, label: st === 'running' ? `${s.finished} of 7 agents finished` : '' });
  paintTitle();
  if (before === `${s?.id}:running` && s.over && name !== 'build') {
    const ok = st === 'done';
    toast(ok ? `${s.name || 'Your application'} is ready. Open Live build to see it.` : 'The build ended early. Open Live build for the reason.', ok ? 'ok' : 'bad');
  }
  before = `${s?.id}:${st}`;
});
refreshInfo();
setInterval(() => { if (!document.hidden && live.session?.status !== 'running' && Date.now() - app.checked > 25000) refreshInfo(); }, 5000);

/* ---------------------------------------------------------------- routing */
async function route() {
  const r = parse(location.hash);
  if (r.redirect) { go(r.redirect, true); return; }
  const View = VIEWS[r.view];
  $$('[data-nav]', side).forEach(a => {
    const on = a.dataset.nav === r.view || (r.view === 'project' && a.dataset.nav === 'projects');
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (!View) {
    current?.destroy?.(); current = null; name = '';
    setTop([['Not found']]);
    main.innerHTML = emptyState({ glyph: icon('search', 28), title: 'This page does not exist', text: 'The address may be old or mistyped.', actions: '<a class="btn btn-primary" href="#/new">New project</a><a class="btn" href="#/projects">Project history</a>' });
    return;
  }
  if (name === r.view && current?.update && current.update(r) !== false) return;
  current?.destroy?.();
  name = r.view;
  main.dataset.view = r.view;
  main.replaceChildren();
  main.scrollTop = 0;
  current = View.mount(main, r, { setTop }) || {};
  if (!reducedMotion()) main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
}
setNavigator(route);
addEventListener('hashchange', route);
$('#skip').addEventListener('click', e => { e.preventDefault(); main.focus(); });
$$('.wordmark .mark', side).forEach(m => m.setAttribute('focusable', 'false'));

/* The build must be known before a view asks for it. */
restoreRun().finally(route);
