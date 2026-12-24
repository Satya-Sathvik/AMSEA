/**
 * Live build. Three panes over one RunSession: who is working (left), what the model is writing (centre), what has
 * happened (right). Everything shown is an event, a file or a document the backend produced.
 */
import { $, $$, esc, node, reducedMotion, rove, store } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { AGENT, AGENTS, PHASES, agentName, phaseOf } from '../../core/agents.js';
import { api } from '../../core/api.js';
import { bytes, clock, duration, timeOfDay } from '../../core/format.js';
import { highlight, language, markdown, parsePartial, prettyJson, redact, tree } from '../../core/text.js';
import { mark } from '../../components/mark.js';
import { PipelineRail, STATUS_TEXT } from '../../components/graph.js';
import { copyFrom, emptyState, notice } from '../../components/ui.js';
import { explain, reason, stepTitle } from '../events.js';
import { shortWhere } from '../state.js';
import { live, onLive, watchRun } from '../session.js';
import { go } from '../router.js';
import { completion } from './complete.js';
import { DOCUMENTS } from '../results/documents.js';

const STATUS = { running: ['Running', 'violet'], done: ['Completed', 'green'], partial: ['Partly finished', 'orange'], failed: ['Failed', 'red'], interrupted: ['Interrupted', 'orange'], missing: ['Not found', ''] };
const NEEDS = { architecture: 'Requirement Analysis', planning: 'Architecture', codegen: 'Planning', testing: 'Planning', review: 'Code Generation and Testing', documentation: 'Code Review' };
const TAIL = 24000;     // while an answer streams, only its end is highlighted, however long it gets

export function mount(host, route, { setTop }) {
  if (route.id && route.id !== live.session?.id) watchRun(route.id, {}, false);
  const el = node('<div class="lb"></div>');
  host.append(el);
  let view = null;
  const off = onLive(s => {
    if (s && s.id !== view?.s.id) { view?.destroy(); el.replaceChildren(); view = s.status === 'missing' ? null : new BuildView(el, s, setTop); }
    if (!s || s.status === 'missing') { view?.destroy(); view = null; nothing(el, s, setTop); return; }
    view.render();
  });
  return {
    update(r) { if (r.id && r.id !== live.session?.id) watchRun(r.id, {}, false); return true; },
    destroy() { off(); view?.destroy(); },
  };
}
function nothing(el, s, setTop) {
  setTop([['Live build']]);
  el.innerHTML = s ? emptyState({ glyph: mark({ size: 44, states: {} }), title: 'This build is not on this computer', text: 'It may have been deleted from the workspace folder.', actions: '<a class="btn btn-primary" href="#/new">New project</a><a class="btn" href="#/projects">Project history</a>' })
    : emptyState({ glyph: mark({ size: 44, states: {} }), title: 'Nothing is building', text: 'Start a project and follow all seven agents here while they work.', actions: '<a class="btn btn-primary" href="#/new">New project</a>' });
}

class BuildView {
  constructor(el, s, setTop) {
    Object.assign(this, { el, s, setTop, pinned: null, doc: null, raw: store.get('amsea.raw', false), follow: true, blocks: new Map(), sig: {}, before: {}, wide: false });
    el.innerHTML = `
      <div class="bbar">
        <span class="bbar-mark"></span>
        <div class="bbar-title"><h1></h1><p class="truncate"></p></div>
        <dl class="bbar-facts"></dl>
        <div class="bbar-clock" role="timer" aria-label="Elapsed time"><span class="num mono"></span></div>
      </div>
      <div class="balert" role="status" aria-live="polite"></div>
      <div class="btabs" role="tablist" aria-label="Build panels">${[['rail', 'Agents'], ['out', 'Output'], ['log', 'Activity'], ['files', 'Artifacts']].map(([k, t]) => `<button role="tab" data-tab="${k}" aria-selected="${k === 'out'}">${t}</button>`).join('')}</div>
      <div class="bgrid" data-tab="out" data-side="log">
        <section class="bpane bpane-rail" aria-label="Agents"></section>
        <section class="bpane bpane-out" aria-label="Agent output"><header class="ohead"></header><div class="oscroll" tabindex="0"><div class="obody"></div></div><button class="btn btn-sm ojump" hidden>${icon('arrowDown', 14)}Jump to latest</button></section>
        <aside class="bpane bpane-side" aria-label="Activity and artifacts">
          <div class="tabs side-tabs" role="tablist"><button role="tab" data-side="log" aria-selected="true">Activity</button><button role="tab" data-side="files" aria-selected="false">Artifacts<span class="count"></span></button></div>
          <div class="slog" tabindex="0" aria-label="Activity, newest first"><ol></ol></div><div class="sfiles"></div>
        </aside>
      </div>`;
    this.grid = $('.bgrid', el); this.body = $('.obody', el); this.scroller = $('.oscroll', el); this.jump = $('.ojump', el);
    this.rail = new PipelineRail({ row: 66, head: 36, label: 'Agents. Choose one to see its output', onSelect: id => this.pick(id) });
    $('.bpane-rail', el).append(this.rail.el);
    rove($('.btabs', el), 'button'); rove($('.side-tabs', el), 'button');
    this.wire();
    this.timer = setInterval(() => this.tick(), 500);
  }
  destroy() { clearInterval(this.timer); this.gone = true; }

  wire() {
    $('.btabs', this.el).addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) this.tab(b.dataset.tab); });
    $('.side-tabs', this.el).addEventListener('click', e => { const b = e.target.closest('[data-side]'); if (b) this.side(b.dataset.side); });
    this.el.addEventListener('click', e => {
      const doc = e.target.closest('[data-doc]'), file = e.target.closest('[data-file]'), agent = e.target.closest('[data-go-agent]'), act = e.target.closest('[data-act]')?.dataset.act;
      if (doc) this.open({ kind: 'doc', key: doc.dataset.doc });
      else if (file) this.open({ kind: 'file', path: file.dataset.file });
      else if (agent) this.pick(agent.dataset.goAgent);
      else if (act) this.act(act, e.target.closest('[data-act]'));
    });
    // Reading further up pauses the auto-scroll. Coming back to the end resumes it.
    let last = 0;
    this.scroller.addEventListener('scroll', () => {
      const o = this.scroller, end = o.scrollHeight - o.scrollTop - o.clientHeight < 32;
      if (end) this.setFollow(true); else if (o.scrollTop < last - 1) this.setFollow(false);
      last = o.scrollTop;
    }, { passive: true });
    this.jump.addEventListener('click', () => { this.setFollow(true); this.render(); this.toEnd(true); });
  }
  act(name, b) {
    if (name === 'raw' || name === 'pretty') { this.raw = name === 'raw'; store.set('amsea.raw', this.raw); this.blocks.clear(); this.body.replaceChildren(); this.sig.out = this.sig.head = ''; this.render(); }
    else if (name === 'follow') { this.setFollow(!this.follow); this.render(); if (this.follow) this.toEnd(true); }
    else if (name === 'wide') { this.wide = !this.wide; this.grid.classList.toggle('wide', this.wide); this.sig.head = ''; this.render(); }
    else if (name === 'live' || name === 'summary') { this.pinned = null; this.doc = null; this.fresh(); this.render(); }
    else if (name === 'copy') { const c = this.s.calls[b.dataset.call]; copyFrom(b, () => redact(c.text)); }
    else if (name === 'copy-doc') copyFrom(b, () => this.docText || '');
    else if (name === 'again') go(`#/new?prompt=${encodeURIComponent(this.s.prompt)}`);
  }
  tab(k) {
    this.grid.dataset.tab = k;
    $$('.btabs button', this.el).forEach(b => { const on = b.dataset.tab === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
    if (k === 'log' || k === 'files') this.side(k);
    if (k === 'out' && this.follow) this.toEnd();
  }
  side(k) {
    this.grid.dataset.side = k;
    $$('.side-tabs button', this.el).forEach(b => { const on = b.dataset.side === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  }
  pick(id) {
    this.pinned = id; this.doc = null; this.fresh(); this.tab('out'); this.render();
    if (!this.live(id)) this.scroller.scrollTop = 0;       // a finished agent is read from the top
  }
  live(id) { return !this.s.over && this.s.agents[id].status === 'running'; }
  open(doc) { this.doc = doc; this.fresh(); this.follow = false; this.tab('out'); this.render(); this.scroller.scrollTop = 0; }
  fresh() { this.blocks.clear(); this.body.replaceChildren(); this.sig.out = this.sig.head = ''; this.follow = true; this.held = null; this.jump.hidden = true; this.docText = ''; }
  setFollow(on) {
    if (this.doc || this.isSummary() || (this.pinned && !this.live(this.pinned))) on = true;
    if (this.follow === on) return;
    this.held = on ? null : this.shown;        // do not switch agents under somebody who is reading
    this.follow = on;
    this.jump.hidden = on;
    const b = $('[data-act="follow"]', this.el);
    if (b) { b.setAttribute('aria-pressed', on); b.title = on ? 'Auto-scroll is on' : 'Auto-scroll is paused'; }
  }
  toEnd(smooth = false) {
    this.scroller.scrollTo({ top: this.scroller.scrollHeight, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
  }

  /* ------------------------------------------------------------ what is being shown */
  isSummary() { return this.s.over && !this.pinned && !this.held && !this.doc; }
  /** Follows the working agent until somebody picks one. While two work, Code Generation comes first unless only Testing is writing. */
  get shown() {
    if (this.pinned || this.held) return this.pinned || this.held;
    const s = this.s, on = s.active;
    if (on.length > 1) return !this.writing('codegen') && this.writing('testing') ? 'testing' : 'codegen';
    return on[0] || [...AGENTS].reverse().find(a => s.agents[a.id].status !== 'waiting')?.id || 'requirements';
  }
  writing(id) { return this.s.items[id].some(i => i.status === 'running'); }

  render() {
    if (this.gone) return;
    const s = this.s;
    this.bar(); this.pipeline(); this.log(); this.artifacts(); this.alert();
    if (this.doc) { this.showDoc(); return; }
    if (this.isSummary()) { this.summary(); return; }
    this.head(); this.output();
    if (this.follow && this.live(this.shown)) this.toEnd();
  }

  bar() {
    const s = this.s, [label, tone] = STATUS[s.status], st = JSON.stringify(s.states), phase = s.over ? '' : [...new Set(s.active.map(phaseOf))].map(p => PHASES[p].title)[0] || 'Starting';
    const model = s.model?.available ? s.model.model : s.model ? (s.model.mode === 'required' ? 'None' : 'Offline engine') : '';
    const sig = [st, s.status, s.name, s.prompt, model, phase, s.link].join('|');
    if (sig !== this.sig.bar) {
      this.sig.bar = sig;
      const title = s.name || (s.over ? 'Unfinished project' : 'New project');
      $('.bbar-mark', this.el).innerHTML = mark({ size: 34, states: s.states });
      $('.bbar-title h1', this.el).textContent = title;
      const p = $('.bbar-title p', this.el); p.textContent = s.prompt; p.title = s.prompt;
      $('.bbar-facts', this.el).innerHTML = [
        ['Status', `<span class="tag ${tone}">${label}</span>`], ...(phase ? [['Phase', esc(phase)]] : []), ['Agents', `<span class="num">${s.finished} of 7</span> done`],
        ...(model ? [['Model', `<span class="mono" title="${esc(shortWhere(s.model.where))}">${esc(model)}</span>`]] : []),
      ].map(([k, v]) => `<div class="fact-${k.toLowerCase()}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
      this.setTop([['Live build', '#/build'], [title]], s.memory.codeArtifacts && s.over ? `<a class="btn btn-sm" href="#/project/${s.id}">Results</a>` : '', title);
    }
    this.tick();
  }
  tick() {
    const s = this.s, text = clock(s.elapsed), c = $('.bbar-clock span', this.el);
    if (c.textContent !== text) c.textContent = text;
    if (!s.over) { this.times(); this.waiting(); }
  }
  times() {
    const s = this.s, t = s.elapsed;
    this.rail.update(Object.fromEntries(AGENTS.map(a => {
      const g = s.agents[a.id];
      return [a.id, {
        status: g.status === 'running' && s.over ? 'failed' : g.status,
        time: g.status === 'running' ? clock(t - g.start) : g.status === 'done' ? duration(g.seconds) : '',
        activity: g.status === 'failed' ? explain(a.id, g.error).title : g.status === 'skipped' ? explain(a.id, g.error).text : g.status === 'running' ? g.activity : g.summary || '',
      }];
    })));
  }
  pipeline() {
    const s = this.s;
    this.times();
    if (this.agents !== s.agents) { this.agents = s.agents; this.before = {}; }      // a replayed stream must not replay the hand-offs
    for (const [from, to] of [['requirements', 'architecture'], ['architecture', 'planning'], ['planning', 'codegen'], ['planning', 'testing'], ['codegen', 'review'], ['testing', 'review'], ['review', 'documentation']])
      if (this.before[to] === 'waiting' && s.agents[to].status === 'running') this.rail.handOff(from, to);
    this.before = s.states;
    if (this.rail.repair !== s.repair) this.rail.setRepair(s.repair);
    const sel = this.doc ? '' : this.isSummary() ? '' : this.shown;
    if (this.rail.selected !== sel) this.rail.select(sel);
    if (!sel) $('.rail-row', this.rail.el).tabIndex = 0;
  }

  alert() {
    const s = this.s;
    const html = s.status === 'interrupted' ? notice('warn', `<strong>This build was interrupted.</strong> The AMSEA server stopped while it was running, and an unfinished build cannot be continued. Whatever the agents had written so far is still listed here.
        <div class="actions"><button class="btn btn-sm btn-primary" data-act="again">Use this prompt again</button></div>`)
      : s.link === 'retrying' && !s.over ? notice('warn', '<strong>Reconnecting to the AMSEA server.</strong> The build carries on there as long as the server window stays open. This page catches up by itself.', 'unplug') : '';
    if (html === this.sig.alert) return;
    this.sig.alert = html;
    $('.balert', this.el).innerHTML = html;
  }

  /* ------------------------------------------------------------ centre: header */
  head() {
    const s = this.s, id = this.shown, a = AGENT[id], g = s.agents[id], both = s.active.length > 1 && s.active.includes(id), status = s.over && g.status === 'running' ? 'stopped' : g.status;
    const task = status === 'running' ? g.activity : status === 'stopped' ? 'Stopped' : STATUS_TEXT[status];
    const sig = [id, task, both && this.writing('codegen'), both && this.writing('testing'), this.raw, this.wide, !!this.pinned, s.over].join('|');
    if (sig === this.sig.head) return;
    this.sig.head = sig;
    $('.ohead', this.el).innerHTML = `
      <span class="oglyph ${a.phase}">${icon(id, 17)}</span>
      <div class="otitle"><h2>${esc(a.name)}</h2><p class="truncate ${status === 'running' ? 'is-live' : ''}">${esc(task)}</p></div>
      ${both ? `<div class="seg oswitch" role="group" aria-label="Agents working in parallel">${['codegen', 'testing'].map(x => `<button data-go-agent="${x}" aria-pressed="${x === id}">${this.writing(x) ? '<span class="dot busy"></span>' : ''}${AGENT[x].short}</button>`).join('')}</div>` : ''}
      <div class="otools">
        ${this.pinned ? `<button class="btn btn-sm" data-act="${s.over ? 'summary' : 'live'}">${s.over ? 'Back to summary' : 'Follow live'}</button>` : ''}
        <div class="seg oformat" role="group" aria-label="Answer format"><button data-act="pretty" aria-pressed="${!this.raw}">Fields</button><button data-act="raw" aria-pressed="${this.raw}">Raw</button></div>
        <button class="icon-btn" data-act="follow" aria-pressed="${this.follow}" aria-label="Auto-scroll" title="${this.follow ? 'Auto-scroll is on' : 'Auto-scroll is paused'}">${icon('down', 16)}</button>
        <button class="icon-btn owide" data-act="wide" aria-pressed="${this.wide}" aria-label="Expand output" title="${this.wide ? 'Show all panels' : 'Expand output'}">${icon(this.wide ? 'collapse' : 'expand', 16)}</button>
      </div>`;
  }

  /* ------------------------------------------------------------ centre: transcript */
  output() {
    const s = this.s, id = this.shown, g = s.agents[id], items = s.items[id];
    if (this.sig.out !== id || this.items !== items) {      // another agent, or the stream was replayed after a reconnect
      this.items = items;
      this.sig.out = id; this.blocks.clear(); this.body.replaceChildren(node('<div class="osteps"></div>'), node('<div class="oend"></div>'));
    }
    const list = $('.osteps', this.body), end = $('.oend', this.body);
    items.forEach((it, i) => {
      const key = it.type === 'call' ? it.id : `log${i}`;
      let b = this.blocks.get(key);
      if (!b) { b = it.type === 'call' ? this.callBlock(it) : this.logBlock(it); this.blocks.set(key, b); list.append(b.el); }
      b.update?.(it);
    });
    const html = this.ending(id, g, items);
    if (html !== this.sig.end) { this.sig.end = html; end.innerHTML = html; } else if (!end.innerHTML && html) end.innerHTML = html;
  }
  ending(id, g, items) {
    const s = this.s;
    if (g.status === 'waiting') return `<div class="oidle">${icon(id, 22)}<p><b>${esc(AGENT[id].idle)}.</b></p><p>${s.over ? 'This agent never started.' : NEEDS[id] ? `Starts when ${NEEDS[id]} ${/ and /.test(NEEDS[id]) ? 'are' : 'is'} done.` : 'Starting now.'}</p></div>`;
    if (g.status === 'skipped') { const x = explain(id, g.error); return `<div class="oidle">${icon('skip', 22)}<p><b>${esc(x.title)}</b></p><p>${esc(x.text)}</p></div>`; }
    if (g.status === 'failed') { const x = explain(id, g.error); return notice('bad', `<strong>${esc(x.title)}</strong><br>${esc(x.text)}${x.settings ? '<div class="actions"><a class="btn btn-sm" href="#/settings">Model settings</a></div>' : ''}<details class="raw-error"><summary>Original message</summary><code>${esc(redact(g.error))}</code></details>`); }
    if (g.status === 'done') return `<p class="odone ${phaseOf(id)}">${icon('check', 15)}<span>${esc(g.summary || 'Finished')}</span></p>`;
    if (s.over) return notice('warn', 'The build ended before this agent finished.');
    return items.length ? '' : '<p class="owait">Preparing</p>';
  }
  /** One question to the model and its answer, growing as tokens arrive. */
  callBlock(c) {
    const el = node(`<article class="step"><header><span class="step-state"></span><h3>${esc(stepTitle(c.purpose))}</h3><span class="step-meta"></span><button class="icon-btn" data-act="copy" data-call="${esc(c.id)}" aria-label="Copy this answer" title="Copy" hidden>${icon('copy', 15)}</button></header><p class="step-note" hidden></p><div class="step-body"></div></article>`);
    let sig = '', shape = '', closed = false;
    const put = (s, v) => { const e = $(s, el); if (e.innerHTML !== v) e.innerHTML = v; };
    return {
      el, call: c,
      update: () => {
        const now = `${c.status}|${c.text.length}|${c.reason}`;
        if (now === sig) return;
        sig = now;
        el.dataset.status = c.status;
        put('.step-state', { running: '<span class="dot busy"></span>', checking: '<span class="dot busy"></span>', accepted: icon('check', 15), received: icon('check', 15) }[c.status] || icon('close', 15));
        put('.step-meta', c.end ? `${{ accepted: '', rejected: 'Rejected, ', truncated: 'Cut off, ', error: 'Failed, ', stopped: 'Stopped, ', checking: 'Checking, ' }[c.status] ?? ''}${c.tokens ? `${c.tokens} tokens in ` : ''}${duration(c.seconds)}` : c.status === 'stopped' ? 'Stopped' : `Written by <span class="mono">${esc(c.model)}</span>`);
        $('[data-act="copy"]', el).hidden = !c.text;
        const bad = ['rejected', 'truncated', 'error'].includes(c.status);
        if (bad && !closed && c.end) { closed = true; el.classList.add('is-rejected'); }
        this.note(el, c, bad);
        const body = $('.step-body', el), kind = c.text ? this.shape(c) : 'none';
        if (kind !== shape) { shape = kind; body.className = `step-body ${kind}`; body.innerHTML = ''; }
        if (c.text) body.innerHTML = this.answer(c, kind);
        ($('pre', body) || body).classList.toggle('caret', c.status === 'running' && !!c.text && kind !== 'fields');
      },
    };
  }
  shape(c) {
    if (this.raw) return 'code';
    if (/^\s*(```(json)?\s*)?[{[]/.test(c.text)) { const v = parsePartial(c.text); if (v !== undefined && typeof v === 'object') return 'fields'; return 'code'; }
    return /```|^\s*(def|import|from|class|@)\b/m.test(c.text) ? 'code' : 'prose';
  }
  answer(c, kind) {
    const text = redact(c.text);
    if (kind === 'fields') return `<div class="tree">${tree(parsePartial(text))}</div>`;
    if (kind === 'prose') return `<div class="md">${markdown(text)}</div>`;
    const cut = c.status === 'running' && text.length > TAIL, shown = cut ? text.slice(-TAIL) : c.status === 'running' ? text : prettyJson(text);
    const lang = /^\s*(```(json)?\s*)?[{[]/.test(text) ? 'json' : 'python';
    return `${cut ? `<p class="hint">Showing the end of a long answer (${Math.round(text.length / 1000)}k characters so far).</p>` : ''}<pre class="code">${highlight(shown.replace(/^```\w*\n?|\n?```\s*$/g, ''), lang)}</pre>`;
  }
  note(el, c, bad) {
    const n = $('.step-note', el);
    const text = bad ? `${{ rejected: 'Not used', truncated: 'Not used', error: 'No answer' }[c.status]}: ${reason(c.reason)}.`
      : c.gap && c.end && !c.text ? 'This answer arrived before the page was opened. Its full text is in the LLM trace once the build ends.'
      : c.gap && !c.end ? (c.text ? 'The page was reloaded while this answer was being written, so a part of it is missing here. The LLM trace keeps all of it.' : 'This answer began before the page was opened. New text appears as it arrives, and the LLM trace keeps all of it.')
      : c.gap && c.text ? '' : '';
    n.hidden = !text; n.textContent = text;
  }
  /** Honest reasons for silence, based on how long the current call has been quiet. */
  waiting() {
    if (this.doc || this.isSummary()) return;
    for (const b of this.blocks.values()) {
      const c = b.call;
      if (!c || c.status !== 'running') continue;
      if (c.text && c.last) {
        const q = this.s.elapsed - c.last, n = $('.step-note', b.el);
        if (q > 20) { n.hidden = false; n.textContent = `No new text for ${clock(q)}. The model may be busy, or its connection was lost. AMSEA gives up after five silent minutes.`; b.quiet = true; }
        else if (b.quiet) { b.quiet = false; this.note(b.el, c, false); }
        continue;
      }
      if (c.gap) continue;
      const q = this.s.elapsed - c.t, body = $('.step-body', b.el);
      const text = q > 45 ? `No text for ${clock(q)}. A model on a processor without a GPU reads the whole prompt before it writes. AMSEA gives up after five silent minutes.` : q > 8 ? 'The model is loading, or still reading the prompt.' : 'Waiting for the first words';
      if (body.dataset.wait !== text) { body.dataset.wait = text; body.className = 'step-body none'; body.innerHTML = `<p class="owait">${esc(text)}</p>`; }
    }
  }
  logBlock(l) {
    if (l.tests) {
      const t = l.tests;
      return { el: node(`<div class="step-tests ${t.bad ? 'bad' : 'ok'}"><b>${esc(l.text)}</b><span>${t.secs}s</span><div class="squares" aria-hidden="true">${Array.from({ length: Math.min(t.total, 120) }, (_, i) => `<i class="${i < t.passed ? 'ok' : 'bad'}"></i>`).join('')}</div></div>`) };
    }
    return { el: node(`<p class="step-log ${l.kind}">${icon({ ok: 'check', warn: 'alert', bad: 'error' }[l.kind] || 'dot', 14)}<span>${esc(l.text)}</span></p>`) };
  }

  /* ------------------------------------------------------------ right */
  log() {
    const s = this.s, list = $('.slog ol', this.el);
    if (this.logRun !== s.timeline) { this.logRun = s.timeline; this.logAt = 0; list.replaceChildren(); }   // the stream was replayed
    for (; this.logAt < s.timeline.length; this.logAt++) {
      const e = s.timeline[this.logAt], phase = phaseOf(e.agent);
      if (list.firstElementChild?.dataset.agent === e.agent) list.firstElementChild.classList.add('same');      // name each agent once per stretch
      list.prepend(node(`<li class="ev ${phase} ${e.kind}" data-agent="${esc(e.agent)}"><time datetime="${new Date((s.created + e.t) * 1000).toISOString()}">${timeOfDay(s.created + e.t)}</time><i class="ev-dot"></i><div>${AGENT[e.agent] ? `<b>${esc(agentName(e.agent))}</b>` : ''}<span>${esc(e.text)}</span>${e.key && DOCUMENTS[e.key] ? `<button class="link" data-doc="${esc(e.key)}">Open</button>` : ''}</div></li>`));
    }
  }
  artifacts() {
    const s = this.s, keys = Object.keys(DOCUMENTS).filter(k => k !== 'codeArtifacts' && s.memory[k] != null), sig = `${keys.join()}|${s.memory.codeArtifacts}|${s.memory.docs}|${s.over}|${(this.files || []).length}`;
    if (sig === this.sig.files) return;
    this.sig.files = sig;
    const stamp = `${s.memory.codeArtifacts}|${s.memory.docs}`;
    if (s.memory.codeArtifacts != null && this.fileStamp !== stamp) { this.fileStamp = stamp; api.files(s.id).then(f => { this.files = f; this.artifacts(); }).catch(() => {}); }
    $('.side-tabs .count', this.el).textContent = keys.length + (this.files?.length || 0) || '';
    $('.sfiles', this.el).innerHTML = !keys.length && !this.files ? `<div class="empty small"><p>${s.over ? 'No documents or files were produced.' : 'Documents and files appear here as soon as an agent saves them.'}</p></div>`
      : `${keys.length ? `<h3>Documents</h3><ul>${keys.map(k => `<li><button class="art" data-doc="${k}">${icon(DOCUMENTS[k].glyph, 16)}<span>${DOCUMENTS[k].title}</span><time>${timeOfDay(s.created + s.memory[k]).replace(/:\d\d(?=\D*$)/, '')}</time></button></li>`).join('')}</ul>` : ''}
        ${this.files?.length ? `<h3>Files</h3><ul>${this.files.map(f => `<li><button class="art" data-file="${esc(f.path)}">${icon(/\.(py|html|sh|bat)$/.test(f.path) ? 'fileCode' : 'fileText', 16)}<span class="mono truncate" title="${esc(f.path)}">${esc(f.path)}</span><time>${bytes(f.bytes)}</time></button></li>`).join('')}</ul>` : ''}`;
  }
  /** A finished document or file in the centre pane, readable while other agents are still busy. */
  async showDoc() {
    const d = this.doc, s = this.s, sig = JSON.stringify(d);
    if (this.sig.out === sig) return;
    this.sig.out = sig;
    const meta = d.kind === 'doc' ? DOCUMENTS[d.key] : { title: d.path, glyph: 'file' };
    $('.ohead', this.el).innerHTML = `<span class="oglyph">${icon(meta.glyph, 17)}</span><div class="otitle"><h2 class="${d.kind === 'file' ? 'mono' : ''}">${esc(meta.title)}</h2><p>${d.kind === 'file' ? 'Generated file' : `Saved by ${esc(agentName(meta.agent))}`}</p></div>
      <div class="otools">${d.kind === 'file' ? `<button class="btn btn-sm" data-act="copy-doc">${icon('copy', 14)}Copy</button>` : ''}<button class="btn btn-sm" data-act="${s.over ? 'summary' : 'live'}">${s.over ? 'Back to summary' : 'Back to live'}</button></div>`;
    this.body.innerHTML = '<div class="skeleton" style="height:20px;width:60%"></div>';
    try {
      let out;
      if (d.kind === 'file') {
        const text = redact(await api.file(s.id, d.path)), lang = language(d.path);
        this.docText = text;
        out = lang === 'markdown' ? node(`<div class="md">${markdown(text)}</div>`) : node(`<pre class="code lined">${highlight(text, lang).split('\n').map(l => `<span>${l || ' '}</span>`).join('')}</pre>`);
      } else {
        const value = await api.runMemory(s.id, d.key).catch(async e => { if (e.status !== 404) throw e; return (await api.project(s.id))[d.key]; });
        out = meta.render({ id: s.id, data: { [d.key]: value, provenance: s.provenance }, compact: true });
      }
      if (this.sig.out === sig) this.body.replaceChildren(out);
    } catch (e) { if (this.sig.out === sig) this.body.innerHTML = notice('bad', esc(e.message)); }
  }
  summary() {
    if (this.sig.out === 'summary') return;
    this.sig.out = 'summary'; this.jump.hidden = true;
    $('.ohead', this.el).innerHTML = '';
    this.body.replaceChildren(completion(this.s));
    this.scroller.scrollTop = 0;
  }
}
