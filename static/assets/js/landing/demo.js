/**
 * Hero replay of a recorded build. Nothing here is simulated: the events, their order and timestamps, the model's
 * answers and the artifacts come from data/recorded-runs.json. Only the playback speed is ours.
 */
import { $, esc, node, reducedMotion } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { AGENT, AGENTS } from '../core/agents.js';
import { clock, day, duration, minutes } from '../core/format.js';
import { highlight } from '../core/text.js';
import { mark } from '../components/mark.js';
import { PipelineMap } from '../components/graph.js';
import { artifacts, writtenTests } from './artifacts.js';

/** Playback seconds per phase. The clock always shows the recorded time. */
const PACE = { requirements: 5, architecture: 4, planning: 4, build: 11, review: 4.5, documentation: 3.5 };
const TYPING = 1.8, OUTRO = 0.9;

export class Demo {
  constructor(host, data) {
    this.r = data.replay;
    this.run = data.runs.find(x => x.key === data.replay.key);
    const s = this.run.spans;
    this.legs = [
      [0, s.requirements.end, PACE.requirements], [s.requirements.end, s.architecture.end, PACE.architecture],
      [s.architecture.end, s.planning.end, PACE.planning], [s.planning.end, s.testing.end, PACE.build],
      [s.testing.end, s.review.end, PACE.review], [s.review.end, s.documentation.end + .01, PACE.documentation],
    ];
    this.length = TYPING + this.legs.reduce((n, l) => n + l[2], 0) + OUTRO;
    this.total = this.run.seconds;
    this.el = node(`<figure class="demo" aria-label="Replay of a recorded AMSEA build">
      <div class="demo-bar">
        <span class="demo-mark"></span>
        <b class="demo-name">New project</b>
        <span class="tag">Recorded run, ${day(this.run.created)}</span>
        <span class="demo-clock"><span class="mono" id="demo-clock">00:00</span> of ${minutes(this.total)}, sped up</span>
        <button class="icon-btn" id="demo-toggle" aria-label="Pause replay">${icon('pause', 16)}</button>
        <button class="btn btn-sm" id="demo-replay">${icon('replay', 14)}Replay</button>
      </div>
      <div class="demo-prompt"><span class="demo-you">${icon('user', 14)}</span><p><span id="demo-typed"></span></p></div>
      <div class="demo-map"></div>
      <div class="demo-panes">
        <section class="demo-pane" id="demo-a"></section>
        <section class="demo-pane" id="demo-b"></section>
        <div class="demo-final" inert>
          <img src="assets/img/runs/${this.run.key}.webp" width="1200" height="750" alt="The generated CineBook application: a dark page titled Now Showing with search, genre filters and film cards that have a Book Seats button">
          <div class="demo-done"><span class="demo-done-mark"></span><div><b>${esc(this.run.name)} is ready</b><p>${this.run.passed} of ${this.run.total} tests passed. Review score ${this.run.score} out of 100. Built in ${minutes(this.total)} on a laptop.</p></div></div>
        </div>
      </div>
      <figcaption class="sr-only">A real build of a movie ticket booking website, replayed faster than it ran. Seven agents work in order: requirements, architecture and planning, then code generation and testing side by side, then code review and documentation.</figcaption>
    </figure>`);
    this.map = new PipelineMap();
    $('.demo-map', this.el).append(this.map.el);
    host.replaceWith(this.el);
    this.el.id = 'demo';
    $('#demo-replay', this.el).addEventListener('click', () => this.restart());
    $('#demo-toggle', this.el).addEventListener('click', () => (this.t >= this.length ? this.restart() : this.setPlaying(!this.playing)));
    this.reset();
    if (reducedMotion()) { this.seek(this.length); this.setPlaying(false); return; }
    // Play only while it can be seen.
    this.visible = false;
    new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible && !this.started) { this.started = true; this.setPlaying(true); }
    }, { threshold: .15 }).observe(this.el);
  }

  reset() {
    this.t = 0; this.at = 0; this.agents = {}; this.calls = {}; this.ended = false; this.panes = {}; this.finalShown = null;
    AGENTS.forEach(a => { this.agents[a.id] = { status: 'waiting' }; });
    this.map.setRepair(false);
    this.map.update(this.agents);
    $('.demo-name', this.el).textContent = 'New project';
    this.paint();
  }
  restart() { this.reset(); this.started = true; this.visible = true; this.setPlaying(true); }
  setPlaying(on) {
    this.playing = on;
    const b = $('#demo-toggle', this.el);
    b.innerHTML = icon(on ? 'pause' : 'play', 16);
    b.setAttribute('aria-label', on ? 'Pause replay' : 'Play replay');
    if (on && !this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(n => this.frame(n)); }
  }
  frame(now) {
    this.raf = 0;
    const dt = Math.min(.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.playing) return;
    if (this.visible && !document.hidden) this.seek(this.t + dt);
    if (this.t >= this.length) { this.setPlaying(false); return; }
    this.raf = requestAnimationFrame(n => this.frame(n));
  }
  /** Playback time -> recorded time. */
  recorded(t) {
    let left = t - TYPING;
    if (left <= 0) return -1;
    for (const [a, b, secs] of this.legs) { if (left <= secs) return a + (b - a) * (left / secs); left -= secs; }
    return Infinity;
  }
  seek(t) {
    this.t = Math.min(t, this.length);
    const rt = this.recorded(this.t);
    while (this.at < this.r.events.length && this.r.events[this.at].t <= rt) this.apply(this.r.events[this.at++]);
    this.now = Math.max(0, Math.min(rt, this.total));
    this.paint();
  }
  apply(ev) {
    const a = this.agents[ev.agent];
    if (ev.type === 'agent' && a) {
      a.status = ev.status; if (ev.status === 'running') a.start = ev.t; else a.seconds = ev.seconds;
      if (ev.status === 'running') {
        for (const [from, to] of [['requirements', 'architecture'], ['architecture', 'planning'], ['planning', 'codegen'], ['planning', 'testing'], ['codegen', 'review'], ['testing', 'review'], ['review', 'documentation']]) {
          if (to === ev.agent) this.map.handOff(from, to);
        }
      }
    } else if (ev.type === 'llm_start') {
      const end = this.r.events.find(x => x.type === 'llm_end' && x.call === ev.call);
      if (a && this.calls[ev.agent]?.purpose !== ev.purpose) a.warn = '';
      this.calls[ev.agent] = { id: ev.call, purpose: ev.purpose, from: ev.t, to: end ? end.t : ev.t + 10 };
    } else if (ev.type === 'log' && ev.level === 'warn' && a) a.warn = ev.msg;
    else if (ev.type === 'memory') {
      if (ev.key === 'requirements') $('.demo-name', this.el).textContent = this.run.name;
      this.memory = ev.key;
    }
  }

  paint() {
    const typed = $('#demo-typed', this.el), p = this.run.prompt;
    const n = Math.round(p.length * Math.min(1, this.t / (TYPING * .85)));
    if (typed.textContent.length !== n) typed.textContent = p.slice(0, n);
    typed.classList.toggle('caret', n < p.length);
    const c = $('#demo-clock', this.el), text = clock(this.now || 0);
    if (c.textContent !== text) c.textContent = text;
    for (const a of Object.values(this.agents)) {
      a.time = a.status === 'running' ? clock((this.now || 0) - a.start) : a.status === 'done' ? duration(a.seconds) : '';
    }
    this.map.update(this.agents);
    const states = Object.fromEntries(Object.entries(this.agents).map(([k, v]) => [k, v.status]));
    const sig = JSON.stringify(states);
    if (sig !== this.markSig) { this.markSig = sig; $('.demo-mark', this.el).innerHTML = mark({ size: 20, states }); }
    this.paintPanes();
  }
  paintPanes() {
    const A = this.agents, running = AGENTS.filter(a => A[a.id].status === 'running').map(a => a.id);
    const over = this.t >= this.length - .05 || (this.recorded(this.t) === Infinity);
    if (over !== this.finalShown) {
      this.finalShown = over;
      const f = $('.demo-final', this.el);
      f.classList.toggle('on', over); f.inert = !over;
      if (over) $('.demo-done-mark', this.el).innerHTML = mark({ size: 34, cls: 'mark-draw' });
    }
    if (running.includes('codegen')) {
      this.stream('demo-a', 'codegen');
      if (A.testing.status === 'running' && this.memory !== 'testResults' && !['testArtifacts', 'codeArtifacts'].includes(this.memory)) this.stream('demo-b', 'testing');
      else if (this.memory === 'testArtifacts' || this.memory === 'codeArtifacts') this.set('demo-b', 'written', `${this.head('testing', 'Tests written', `${this.run.total}, waiting for the code`)}<div class="demo-art">${writtenTests(this.run)}</div>`);
      else this.artifact('demo-b', 'testing');
      return;
    }
    if (running.length) {
      this.stream('demo-a', running[0]);
      const before = { architecture: 'requirements', planning: 'architecture', review: 'testing', documentation: 'review' }[running[0]];
      if (before) this.artifact('demo-b', before);
      else this.note('demo-b', null, 'Shared memory', 'Every agent writes its result here for the next one to read. So far it holds one thing: your prompt.');
      return;
    }
    if (over) return;
    this.note('demo-a', null, 'Model output', 'The agents start as soon as the prompt is sent.');
    this.note('demo-b', null, 'Shared memory', 'Empty until the run starts.');
  }
  set(id, sig, html) {
    if (this.panes[id] === sig) return false;
    this.panes[id] = sig;
    $('#' + id, this.el).innerHTML = html;
    return true;
  }
  head(agent, title, side = '') {
    return `<header class="${agent ? AGENT[agent].phase : ''}">${agent ? icon(agent, 15) : icon('memory', 15)}<b>${esc(title)}</b><span>${esc(side)}</span></header>`;
  }
  note(id, agent, title, text) { this.set(id, `n:${title}:${text}`, `${this.head(agent, title)}<p class="demo-note">${esc(text)}</p>`); }
  artifact(id, agent) { this.set(id, `a:${agent}`, `${this.head(agent, `${AGENT[agent].name} result`)}<div class="demo-art">${artifacts[agent](this.r, true, this.run)}</div>`); }
  stream(id, agent) {
    const call = this.calls[agent];
    if (!call) { this.note(id, agent, AGENT[agent].name, agent === 'testing' ? 'Running the generated tests against the generated app.' : 'Working without the model.'); return; }
    const src = this.r.calls[call.id];
    this.set(id, `s:${call.id}`, `${this.head(agent, AGENT[agent].name, call.purpose)}<pre class="code demo-code"></pre><p class="demo-warn" hidden></p>`);
    const f = Math.max(0, Math.min(1, (this.now - call.from) / (call.to - call.from))), n = Math.floor(src.text.length * f);
    const pre = $(`#${id} pre`, this.el);
    if (pre.dataset.n !== String(n)) {
      pre.dataset.n = n;
      pre.innerHTML = highlight(src.text.slice(0, n), /^\s*[{[]/.test(src.text) ? 'json' : 'python');
      pre.classList.toggle('caret', f < 1);
      pre.scrollTop = pre.scrollHeight;
    }
    const w = $(`#${id} .demo-warn`, this.el), msg = this.agents[agent].warn;
    w.hidden = !msg;
    if (msg) w.textContent = plainWarn(msg);
  }
}
function plainWarn(m) {
  if (/skipped/.test(m)) return 'No acceptable answer after three attempts, so this optional step is skipped. The app ships without extra rules.';
  const [, n, why] = m.match(/attempt (\d+) rejected - (?:\w+: )?(.*)/) || [];
  return n ? `Attempt ${n} rejected: ${why.split(' for input')[0].slice(0, 90)}. Trying again.` : m;
}
