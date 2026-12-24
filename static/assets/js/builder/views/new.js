/** New project: one prompt, one button. */
import { $, $$, esc, node, reducedMotion, store } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { clock } from '../../core/format.js';
import { dialog, notice, toast } from '../../components/ui.js';
import { STARTERS } from '../../data/examples.js';
import { modelPicker } from '../model-picker.js';
import { app, onApp, readiness, refreshInfo } from '../state.js';
import { runningBuild, watchRun } from '../session.js';
import { go } from '../router.js';

const DRAFT = 'amsea.draft', MAX = 2000, MIN = 5;
const HINTS = ['library', 'food', 'hotel', 'course', 'task'].map(id => STARTERS.find(s => s.id === id).prompt);

export function mount(host, route, { setTop }) {
  setTop([['New project']]);
  const el = node(`<div class="new">
    <h1>What would you like to build?</h1>
    <p class="new-lead">Describe your application and let seven AI agents take it from requirements to documentation.</p>
    <form class="composer">
      <div class="composer-field"><label class="sr-only" for="prompt">Describe your application</label>
        <textarea id="prompt" rows="4" maxlength="${MAX}" aria-describedby="composer-help" spellcheck="true"></textarea>
        <span class="composer-ghost" aria-hidden="true"></span></div>
      <div class="composer-bar"><span class="composer-model"></span><span class="composer-count num" hidden></span>
        <span class="composer-keys" aria-hidden="true"><span class="kbd">Ctrl</span><span class="kbd">Enter</span></span>
        <button class="btn btn-primary" type="submit">Start Building</button></div>
    </form>
    <div class="composer-state" role="status"></div>
    <p class="hint composer-scope" id="composer-help">You get one FastAPI and SQLite web app with one main kind of item and at most one main action, such as booking or borrowing. In the recorded runs, a 1.5B model on a laptop took 8 to 10 minutes.</p>
    <section class="starters" aria-labelledby="starters-title"><h2 id="starters-title">Or start from an example</h2>
      <ul>${STARTERS.map((s, i) => `<li><button type="button" data-starter="${i}">${icon(s.icon, 18)}<span><b>${esc(s.name)}</b><small>${esc(s.text)}</small></span></button></li>`).join('')}</ul></section>
  </div>`);
  host.append(el);
  const area = $('textarea', el), ghost = $('.composer-ghost', el), form = $('form', el), start = $('[type=submit]', el), count = $('.composer-count', el), state = $('.composer-state', el);
  const picker = modelPicker();
  $('.composer-model', el).append(picker.el);

  /* text */
  area.value = route.q?.prompt?.slice(0, MAX) || store.get(DRAFT, '');
  if (route.q?.prompt) { store.set(DRAFT, area.value); history.replaceState(null, '', '#/new'); }
  const sync = () => {
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, Math.max(180, innerHeight * .42))}px`;
    const n = area.value.length;
    ghost.hidden = n > 0;
    count.hidden = n < MAX * .8;
    count.textContent = `${n} / ${MAX}`;
    ready();
  };
  const fill = text => { area.value = text; store.set(DRAFT, text); sync(); area.focus(); area.setSelectionRange(text.length, text.length); };
  area.addEventListener('input', () => { store.set(DRAFT, area.value); sync(); });
  $$('[data-starter]', el).forEach(b => b.addEventListener('click', () => fill(STARTERS[+b.dataset.starter].prompt)));

  /* rotating examples, only while the field is empty and not being used */
  let hint = 0;
  const rotate = () => { ghost.textContent = HINTS[hint]; if (!reducedMotion()) ghost.animate([{ opacity: 0 }, { opacity: 1 }], 260); };
  rotate();
  const timer = setInterval(() => { if (!area.value && document.activeElement !== area && !document.hidden) { hint = (hint + 1) % HINTS.length; rotate(); } }, 4500);

  /* connection */
  let starting = false;
  function ready() {
    const r = readiness(), text = area.value.trim().length >= MIN;
    start.disabled = starting || !r.canStart || !text;
    start.title = !r.canStart ? 'Connect a model first' : !text ? 'Describe your application first' : '';
  }
  const off = onApp(() => {
    const r = readiness();
    state.innerHTML = {
      none: () => notice('warn', `<strong>No model is connected.</strong> The agents think with an open-source model, so a build cannot start without one. Run it on this computer with Ollama, or on a free Google Colab GPU. Your description is kept.
        <div class="actions"><a class="btn btn-sm btn-primary" href="#/settings">Configure Model</a><button type="button" class="btn btn-sm" data-check>${icon('refresh', 14)}Check again</button></div>`, 'unplug'),
      fallback: () => notice('info', `<strong>No model is connected.</strong> This build would use the offline engine: fixed reference designs, with no AI involved. <a class="link" href="#/settings">Connect a model</a>`),
      offline: () => notice('info', `<strong>AI is switched off.</strong> Builds use the offline engine: fixed reference designs. <a class="link" href="#/settings">Change this in Model settings</a>`),
      server: () => notice('bad', `<strong>The workspace lost its server.</strong> ${esc(app.error)}<div class="actions"><button type="button" class="btn btn-sm" data-check>${icon('refresh', 14)}Try again</button></div>`),
    }[r.key]?.() || '';
    ready();
  });
  state.addEventListener('click', async e => {
    const b = e.target.closest('[data-check]');
    if (!b) return;
    b.disabled = true; b.innerHTML = `${icon('refresh', 14)}Checking`;
    await refreshInfo(true);
    if (!readiness().canStart) toast('Still no model. Model settings shows the reason.', 'info');
  });

  /* start: exactly one build per press, and never beside a running one without asking */
  async function submit(force = false) {
    if (start.disabled && !force) return;
    starting = true; ready(); start.textContent = 'Starting';
    const reset = () => { starting = false; start.textContent = 'Start Building'; ready(); };
    const prompt = area.value.trim();
    if (!force) {
      const other = await runningBuild();
      if (other) { reset(); askBusy(other); return; }
    }
    try {
      const { id } = await api.startRun(prompt);
      store.del(DRAFT);
      watchRun(id, { prompt });
      go(`#/build/${id}`);
    } catch (e) { reset(); toast(e.message, 'bad'); refreshInfo(true); }
  }
  function askBusy(other) {
    const d = dialog({
      title: 'A build is already running', width: 480,
      body: `<p class="muted">“${esc(other.prompt)}” has been running for ${clock(other.elapsed)}. Both builds would share one model, so each of them would take longer.</p>`,
      foot: '<button class="btn btn-ghost" data-anyway>Start anyway</button><button class="btn btn-primary" data-view-run>View running build</button>',
    });
    $('[data-view-run]', d).addEventListener('click', () => { d.close(); watchRun(other.id, { prompt: other.prompt, created: other.created }); go(`#/build/${other.id}`); });
    $('[data-anyway]', d).addEventListener('click', () => { d.close(); submit(true); });
  }
  form.addEventListener('submit', e => { e.preventDefault(); submit(); });
  area.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } });
  addEventListener('resize', sync);
  sync();
  if (matchMedia('(hover: hover)').matches) area.focus({ preventScroll: true });
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('.composer-keys .kbd', el).textContent = 'Cmd';

  return {
    update(r) { if (r.q?.prompt) { fill(r.q.prompt.slice(0, MAX)); history.replaceState(null, '', '#/new'); } },
    destroy() { clearInterval(timer); off(); picker.destroy(); removeEventListener('resize', sync); },
  };
}
