/** Model settings: where the model runs, which one, and what happens without one. */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { copyFrom, notice, toast } from '../../components/ui.js';
import { SITE } from '../../site-config.js';
import { app, onApp, readiness, refreshInfo, saveSettings } from '../state.js';
import { describe, validUrl } from '../connection.js';

const SIDES = {
  remote: { title: 'Google Colab', glyph: 'cloud', lead: 'A free GPU in a notebook. Suits larger models, and needs an internet connection.', label: 'Address printed by the notebook', hint: 'It looks like https://some-words.trycloudflare.com', placeholder: 'https://',
    steps: [`Open <a class="link" href="https://colab.research.google.com" target="_blank" rel="noopener">Google Colab</a> and upload <code>${SITE.notebook}</code> from the AMSEA folder.`, 'Choose Runtime, Change runtime type, <b>T4 GPU</b>. Then choose Runtime, <b>Run all</b>. The first run takes a few minutes.', 'Copy the address it prints, paste it here and test it.'],
    note: 'Free sessions end after a while without activity, and the address changes each time. Whoever has the address can use the model, so keep it to yourself.' },
  local: { title: 'This computer', glyph: 'laptop', lead: 'Ollama on your own machine. Works offline, and its speed depends on your hardware.', label: 'Ollama address', hint: 'Normally http://127.0.0.1:11434', placeholder: 'http://127.0.0.1:11434',
    steps: ['Install <a class="link" href="https://ollama.com/download" target="_blank" rel="noopener">Ollama</a> and start it.', 'Download a model. This one fits a laptop without a GPU: <span class="cmd"><code>ollama pull qwen2.5-coder:1.5b</code><button class="icon-btn" data-cmd="ollama pull qwen2.5-coder:1.5b" aria-label="Copy the command">' + icon('copy', 14) + '</button></span>', 'Test the connection.'],
    note: 'Larger models write better answers but need more memory. With 8 GB of memory, stay with a 1.5B or 3B model.' },
};
const MODES = [
  ['required', 'Require a model', 'A build only runs with a real language model. If a step gets no usable answer, the build stops and says why.'],
  ['auto', 'Use the offline engine as a backup', 'The model does the work. If it cannot be reached or a required answer fails the checks, a fixed reference design fills in and is marked.'],
  ['off', 'Offline engine only', 'No model at all. Builds take seconds and come from fixed reference designs.'],
];

export function mount(host, route, { setTop }) {
  setTop([['Model settings']]);
  const el = node(`<div class="set"><header><h1>Model settings</h1><p class="muted">AMSEA needs one open-source model. It uses Google Colab when that is connected, and this computer otherwise. Neither needs an API key.</p></header>
    <div class="set-now" role="status"></div>
    <div class="set-sides">${Object.entries(SIDES).map(([k, s]) => `<section class="side-card" data-side="${k}" aria-labelledby="${k}-title">
      <header>${icon(s.glyph, 20)}<div><h2 id="${k}-title">${s.title}</h2><p>${s.lead}</p></div><span class="tag violet" data-used hidden>In use</span></header>
      <div class="field"><label for="${k}-url">${s.label}</label><input class="input mono" id="${k}-url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${s.placeholder}" aria-describedby="${k}-hint"><p class="hint" id="${k}-hint">${s.hint}</p></div>
      <div class="field"><label for="${k}-model">Model</label><select class="select" id="${k}-model"></select></div>
      <div class="side-act"><button class="btn" data-test>${icon('plug', 15)}Test Connection</button></div>
      <div class="side-state" role="status" aria-live="polite"></div>
      <details class="fold" data-guide><summary>${icon('chevron', 14)}How to set it up</summary><ol>${s.steps.map(x => `<li>${x}</li>`).join('')}</ol><p class="hint">${s.note}</p></details></section>`).join('')}</div>
    <fieldset class="set-modes"><legend>Without a usable answer</legend>${MODES.map(([k, t, d]) => `<label><input type="radio" name="mode" value="${k}"><span><b>${t}</b>${k === 'required' ? '<span class="tag">Default</span>' : ''}<small>${d}</small></span></label>`).join('')}</fieldset>
    <div class="set-save"><p role="status"></p><button class="btn btn-ghost" data-undo>Undo changes</button><button class="btn btn-primary" data-save>Save changes</button></div></div>`);
  host.append(el);
  const side = k => $(`[data-side="${k}"]`, el), url = k => $(`#${k}-url`, el), model = k => $(`#${k}-model`, el);
  const seen = { remote: null, local: null };       // last check of each side in this visit
  let loaded = false, testing = {};

  const form = () => ({ remote_url: url('remote').value.trim(), remote_model: model('remote').value, local_url: url('local').value.trim(), local_model: model('local').value, mode: $('[name=mode]:checked', el)?.value || 'required' });
  const changes = () => { const f = form(), s = app.settings || {}; return Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== (s[k] ?? ''))); };

  function models(k, names = [], wanted = 'auto') {
    const list = ['auto', ...names.filter(m => !/embed/.test(m))];
    if (wanted && !list.includes(wanted)) list.push(wanted);
    model(k).innerHTML = list.map(m => `<option value="${esc(m)}" ${m === wanted ? 'selected' : ''}>${m === 'auto' ? 'Automatic (best one installed)' : esc(m)}${m !== 'auto' && names.length && !names.includes(m) ? ' (not installed)' : ''}</option>`).join('');
  }
  function fill() {
    const s = app.settings;
    for (const k of ['remote', 'local']) { url(k).value = s[`${k}_url`] || ''; models(k, seen[k]?.models || [], s[`${k}_model`] || 'auto'); }
    $(`[name=mode][value="${s.mode}"]`, el).checked = true;
    loaded = true; dirty();
  }
  function state(k, html) { $('.side-state', side(k)).innerHTML = html; }
  const line = d => `<div class="cstate ${d.tone}" data-state="${d.key}"><span class="dot ${d.tone}"></span><div><b>${esc(d.title)}</b><p>${esc(d.text)}</p></div></div>`;
  function show(k) {
    if (testing[k]) return;
    const v = validUrl(url(k).value), s = app.settings, same = url(k).value.trim() === (s?.[`${k}_url`] || ''), r = seen[k];
    url(k).setAttribute('aria-invalid', !!v.error);
    if (v.empty) state(k, line({ key: 'none', tone: '', title: 'Not configured', text: k === 'remote' ? 'Paste an address to use Colab. It is optional when Ollama runs on this computer.' : 'Enter the address of Ollama on this computer.' }));
    else if (v.error) state(k, line({ key: 'invalid', tone: 'bad', title: 'Invalid URL', text: v.error }));
    else if (r && r.for === v.url) state(k, line(describe(r, k)));
    else state(k, line({ key: 'unknown', tone: '', title: 'Not checked', text: !same ? 'Test the new address before you save it.' : app.status?.mode === 'off' ? 'AI is switched off, so nothing was contacted.' : app.status?.available ? 'Another connection is in use, so this one was not contacted.' : 'Test the connection to see its state.' }));
  }
  function dirty() {
    const n = Object.keys(changes()).length, bar = $('.set-save', el);
    bar.classList.toggle('on', n > 0); bar.inert = !n;
    $('p', bar).textContent = n ? 'You have unsaved changes.' : '';
  }
  const off = onApp(() => {
    const r = readiness();
    $('.set-now', el).innerHTML = r.key === 'server' ? notice('bad', `<strong>The workspace lost its server.</strong> ${esc(app.error)}`)
      : r.key === 'ready' ? notice('ok', `<strong>Ready.</strong> The next build uses <span class="mono">${esc(r.label)}</span> on ${esc(r.kind === 'local' ? 'this computer' : r.kind === 'colab' ? 'Google Colab' : 'a remote server')}.`)
      : r.key === 'none' ? notice('warn', '<strong>No model is connected.</strong> Set up one of the two options below. Builds stay disabled until a model answers.', 'unplug')
      : r.key === 'checking' ? notice('info', 'Checking your connections.') : notice('info', `<strong>Builds use the offline engine.</strong> ${r.key === 'offline' ? 'AI is switched off below.' : 'No model is connected, and the backup is allowed.'}`);
    for (const e of app.status?.endpoints || []) { const k = e.kind === 'local' ? 'local' : 'remote'; if (!testing[k] && !(seen[k]?.tested && seen[k].for === e.url)) seen[k] = { ...e, for: e.url }; }
    if (app.settings && !loaded) fill();
    for (const k of ['remote', 'local']) { $('[data-used]', side(k)).hidden = !(app.status?.available && (app.status.kind === 'local') === (k === 'local')); show(k); }
    if (loaded) { const none = !app.status?.available; $$('[data-guide]', el).forEach(d => { if (none && !d.dataset.touched) { d.open = true; d.dataset.touched = 1; } }); }
  });
  refreshInfo();

  async function test(k) {
    const v = validUrl(url(k).value), b = $('[data-test]', side(k));
    if (v.empty || v.error) { show(k); url(k).focus(); return; }
    testing[k] = true; b.disabled = true;
    const begin = Date.now(), wait = () => state(k, line({ key: 'connecting', tone: 'busy', title: 'Connecting', text: Date.now() - begin > 6000 ? 'Connected. Loading the model into memory, which can take a minute the first time.' : 'Contacting the address and checking its models.' }));
    wait();
    try {
      // First only the address, so a wrong one fails fast. Then the model itself.
      let r = await api.testModel(v.url, model(k).value, false);
      if (r.model && !r.error) {
        models(k, r.models, model(k).value);
        state(k, line({ key: 'connecting', tone: 'busy', title: 'Connecting', text: `Found ${r.model}. Loading it, which can take a minute the first time.` }));
        r = await api.testModel(v.url, model(k).value, true);
      }
      seen[k] = { ...r, for: v.url, tested: true };
      models(k, r.models, model(k).value);
    } catch (e) { seen[k] = { error: e.message, for: v.url, tested: true, models: [] }; }
    testing[k] = false; b.disabled = false;
    show(k); dirty();
    if (!seen[k].error && Object.keys(changes()).length) toast('Connection works. Save to use it.', 'info');
    else if (!seen[k].error) refreshInfo(true);
  }
  async function save(b) {
    for (const k of ['remote', 'local']) { const v = validUrl(url(k).value); if (v.error) { show(k); url(k).focus(); return; } if (v.url) url(k).value = v.url; }
    const sent = changes();
    b.disabled = true; b.textContent = 'Saving';
    try {
      const r = await saveSettings(sent), kept = Object.keys(sent).filter(k => String(r.settings[k]) !== String(sent[k]));
      fill();
      if (kept.length) toast('Saved, but an environment variable overrides part of it.', 'info');
      else toast(readiness().key === 'ready' ? `Saved. Builds use ${readiness().label}` : readiness().canStart ? 'Saved' : 'Saved, but no model answers yet.', readiness().canStart ? 'ok' : 'info');
    } catch (e) { toast(e.message, 'bad'); }
    b.disabled = false; b.textContent = 'Save changes';
  }
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-test]'), c = e.target.closest('[data-cmd]'), s = e.target.closest('[data-save]');
    if (t) test(t.closest('[data-side]').dataset.side);
    else if (c) copyFrom(c, c.dataset.cmd);
    else if (s) save(s);
    else if (e.target.closest('[data-undo]')) { fill(); show('remote'); show('local'); }
  });
  el.addEventListener('input', e => { const k = e.target.closest('[data-side]')?.dataset.side; if (k) show(k); dirty(); });
  $$('.input', el).forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') test(i.closest('[data-side]').dataset.side); }));
  return { destroy: off };
}
