/**
 * The build being watched. It lives outside the views, so changing pages never drops the event stream.
 * State is only ever derived from events the backend sent. After a reload the backend replays every event except the
 * model's token stream, so the text already received is kept in this tab's session storage.
 */
import { api } from '../core/api.js';
import { AGENTS } from '../core/agents.js';
import { store } from '../core/dom.js';
import { explain, logText, sectionText, stepTitle, summary } from './events.js';

const ACTIVE = 'amsea.run', TEXT = id => `amsea.text.${id}`;
const now = () => Date.now() / 1000;
/** Run ids start with the local date and time: 20261202-135345-2d7f8f */
export function idTime(id) {
  const m = id.match(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000 : now();
}

export class RunSession {
  constructor(id, { prompt = '', created = 0 } = {}) {
    this.id = id; this.prompt = prompt; this.created = created || idTime(id);
    this.subs = new Set(); this.texts = {}; this.link = 'connecting'; this.halt = ''; this.name = '';
    try { this.texts = JSON.parse(sessionStorage.getItem(TEXT(id))) || {}; } catch { /* nothing cached */ }
    this.reset();
    this.connect();
  }
  on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  /** Several events often arrive together; views redraw once per frame. */
  changed() {
    if (this.queued) return;
    this.queued = true;
    const run = () => { this.queued = false; this.subs.forEach(fn => fn(this)); };
    if (document.hidden) setTimeout(run, 250); else requestAnimationFrame(run);
  }

  reset() {
    this.agents = Object.fromEntries(AGENTS.map(a => [a.id, { status: 'waiting', activity: '' }]));
    this.calls = {}; this.items = Object.fromEntries(AGENTS.map(a => [a.id, []]));
    this.timeline = []; this.memory = {}; this.model = null; this.repair = false; this.rounds = []; this.provenance = []; this.started = false; this.metrics = null; this.lastT = 0;
  }
  /** running | done | partial (an app exists, but not everything finished) | failed | interrupted | missing */
  get status() {
    if (this.halt) return this.halt;
    if (!this.metrics) return 'running';
    return this.metrics.success ? 'done' : this.memory.codeArtifacts ? 'partial' : 'failed';
  }
  get over() { return this.status !== 'running'; }
  get elapsed() { return this.metrics ? this.metrics.wall_seconds : this.halt ? this.lastT : Math.max(0, now() - this.created); }
  get active() { return AGENTS.filter(a => this.agents[a.id].status === 'running').map(a => a.id); }
  get finished() { return AGENTS.filter(a => this.agents[a.id].status === 'done').length; }
  get states() { return Object.fromEntries(AGENTS.map(a => [a.id, this.agents[a.id].status])); }

  /* ------------------------------------------------------------ stream */
  connect() {
    this.es?.close();
    const es = this.es = new EventSource(api.eventsUrl(this.id));
    let got = 0;
    es.onopen = () => { got = 0; this.reset(); this.link = 'open'; this.openT = now() - this.created; this.changed(); };
    es.onmessage = m => { got++; this.apply(JSON.parse(m.data)); this.changed(); };
    es.onerror = () => {
      if (this.over) { es.close(); return; }
      this.link = 'retrying';
      this.changed();
      this.verify(got);
    };
  }
  /** The stream ended without a "complete" event: is the server away, was it restarted, or is this a finished run? */
  async verify() {
    if (this.verifying) return;
    this.verifying = true;
    try {
      const mine = (await api.sessionRuns()).find(r => r.id === this.id);
      if (mine && !mine.done) { if (this.es.readyState === 2) setTimeout(() => this.connect(), 1500); return; }
      try { const p = await api.project(this.id); this.es.close(); this.finish(p.metrics); }
      catch (e) { if (e.status === 409 || e.status === 404) { this.es.close(); this.halt = e.status === 409 ? 'interrupted' : 'missing'; this.stopRunning(); this.changed(); } }
    } catch { if (this.es.readyState === 2) setTimeout(() => this.connect(), 3000); /* server away: keep trying */ }
    finally { this.verifying = false; }
  }
  close() { this.es?.close(); clearTimeout(this.saveTimer); this.subs.clear(); }

  /* ------------------------------------------------------------ reducer */
  note(t, agent, text, kind = 'info', extra = {}) { this.timeline.push({ t, agent, text, kind, ...extra }); }
  apply(ev) {
    this.lastT = Math.max(this.lastT, ev.t);
    const a = this.agents[ev.agent], items = this.items[ev.agent];
    switch (ev.type) {
      case 'start':
        this.started = true; this.prompt = ev.prompt; this.model = ev.llm_status || null;
        this.note(ev.t, 'user', 'Build started');
        break;
      case 'agent': {
        if (!a) break;
        a.status = ev.status;
        if (ev.status === 'running') { a.start = ev.t; a.activity = 'Starting'; this.note(ev.t, ev.agent, 'Started', 'start'); }
        else {
          a.end = ev.t; a.seconds = ev.seconds ?? (a.start != null ? ev.t - a.start : null); a.error = ev.error || '';
          a.activity = ev.status === 'done' ? summary(ev.summary) : a.activity;
          a.summary = summary(ev.summary);
          if (ev.status === 'done') this.note(ev.t, ev.agent, a.summary || 'Finished', 'done');
          else this.note(ev.t, ev.agent, ev.status === 'skipped' ? 'Skipped' : `Failed: ${explain(ev.agent, ev.error).title}`, ev.status === 'skipped' ? 'skip' : 'bad');
          if (['codegen', 'testing'].includes(ev.agent)) this.repair = false;
        }
        break;
      }
      case 'llm_start': {
        const seen = ev.t < this.openT;       // happened before this page connected: its tokens are not replayed
        const c = this.calls[ev.call] = { type: 'call', id: ev.call, agent: ev.agent, purpose: ev.purpose, model: ev.model, where: ev.where, t: ev.t, status: 'running', text: this.texts[ev.call] || '', gap: seen, reason: '' };
        items?.push(c);
        if (a) a.activity = stepTitle(ev.purpose);
        break;
      }
      case 'llm_delta': {
        const c = this.calls[ev.call];
        if (!c) break;
        c.text += ev.text; c.last = ev.t;
        this.texts[ev.call] = c.text;
        this.saveTexts();
        break;
      }
      case 'llm_end': {
        const c = this.calls[ev.call];
        if (!c) break;
        Object.assign(c, { status: ev.status === 'received' ? 'checking' : ev.status, end: ev.t, seconds: ev.seconds, tokens: ev.output_tokens, tps: ev.tps, reason: ev.error || '' });
        break;
      }
      case 'log': {
        const l = logText(ev.msg, ev.level);
        if (!l) break;
        if (l.call) {                        // verdict on the answer that has just come in
          const c = [...(items || [])].reverse().find(i => i.type === 'call' && !i.verdict);
          if (c) { c.verdict = l.call; c.status = l.call; if (l.why) c.reason = l.why; }
        } else if (items) items.push({ type: 'log', t: ev.t, ...l });
        if (l.tests) { this.rounds.push(l.tests); this.repair = false; }
        if (l.repair) this.repair = true;
        if (a && !l.call && a.status === 'running') a.activity = l.text;
        if (!l.quiet) this.note(ev.t, ev.agent, l.text, l.kind);
        break;
      }
      case 'provenance': this.provenance.push(ev); break;
      case 'memory': {
        this.memory[ev.key] = ev.t;
        const text = sectionText(ev.key);
        if (text) this.note(ev.t, ev.author, text, 'file', { key: ev.key });
        if (ev.key === 'requirements') this.loadName();
        break;
      }
      case 'complete': this.es?.close(); this.finish(ev.metrics); break;
      default:
    }
  }
  finish(metrics) {
    this.metrics = metrics || { success: false, wall_seconds: this.lastT, errors: {}, status: {} };
    this.link = 'closed'; this.repair = false;
    this.stopRunning();
    this.changed();
  }
  /** Nothing keeps spinning once the run is over. */
  stopRunning() { for (const c of Object.values(this.calls)) if (['running', 'checking'].includes(c.status)) c.status = 'stopped'; }
  async loadName() {
    if (this.name) return;
    try { this.name = (await api.runMemory(this.id, 'requirements')).project_name || ''; }
    catch { try { this.name = (await api.project(this.id)).requirements?.project_name || ''; } catch { return; } }
    this.changed();
  }
  saveTexts() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = 0;
      try { sessionStorage.setItem(TEXT(this.id), JSON.stringify(this.texts)); } catch { /* full: only affects a reload */ }
    }, 1000);
  }
}

/* ---------------------------------------------------------------- the one watched build */
export const live = { session: null };
const watchers = new Set();
export const onLive = fn => { watchers.add(fn); fn(live.session); return () => watchers.delete(fn); };
function attach(session) {
  live.session?.close();
  live.session = session;
  if (session) session.on(() => watchers.forEach(fn => fn(session)));
  watchers.forEach(fn => fn(session));
  return session;
}
/** Watch a run: a new one, one already going, or a finished one whose events are replayed. */
export function watchRun(id, meta = {}, remember = true) {
  if (live.session?.id === id && live.session.status !== 'missing') return live.session;
  if (remember) {
    const old = store.get(ACTIVE);
    if (old && old.id !== id) { try { sessionStorage.removeItem(TEXT(old.id)); } catch { /* unavailable */ } }
    store.set(ACTIVE, { id, prompt: meta.prompt || '' });
  }
  return attach(new RunSession(id, meta));
}
export function forgetRun() { store.del(ACTIVE); attach(null); }
/** On page load: go back to the build that is still going, or that ended while the page was closed. */
export async function restoreRun() {
  const saved = store.get(ACTIVE);
  let runs = [];
  try { runs = await api.sessionRuns(); } catch { return saved ? watchRun(saved.id, saved) : null; }
  const pick = runs.find(r => r.id === saved?.id) || runs.find(r => !r.done);
  if (pick) return watchRun(pick.id, { prompt: pick.prompt, created: pick.created });
  return saved ? watchRun(saved.id, saved) : null;
}
/** The build that would compete for the model if another one were started. */
export async function runningBuild() {
  if (live.session && live.session.status === 'running') return live.session;
  try { return (await api.sessionRuns()).find(r => !r.done) || null; } catch { return null; }
}
