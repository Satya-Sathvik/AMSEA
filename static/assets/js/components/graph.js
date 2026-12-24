/**
 * The agent pipeline as a connected graph. Two layouts of the same thing:
 *   PipelineRail - vertical, drawn like a commit graph: Code Generation and Testing fork off Planning and merge at Review.
 *   PipelineMap  - horizontal, for wide spaces.
 * Both draw what they are told. They never advance on their own.
 */
import { $, $$, esc, node, reducedMotion, rove } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { AGENTS, AGENT, PHASES } from '../core/agents.js';

export const EDGES = [
  ['requirements', 'architecture'], ['architecture', 'planning'], ['planning', 'codegen'], ['planning', 'testing'],
  ['codegen', 'review'], ['testing', 'review'], ['review', 'documentation'],
];
const key = (a, b) => `${a}-${b}`;
const STATUS_ICON = { done: 'check', failed: 'close', skipped: 'skip' };
export const STATUS_TEXT = { waiting: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', skipped: 'Skipped' };

/** A short bright segment travels along an edge: one agent has just handed work to another. */
function travel(svg, d, color, ms = 900) {
  if (!d || reducedMotion()) return;
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d); p.setAttribute('class', 'edge-pulse'); p.style.stroke = color;
  svg.append(p);
  const len = p.getTotalLength(), dash = Math.min(26, len / 2);
  p.style.strokeDasharray = `${dash} ${len + dash}`;
  p.animate([{ strokeDashoffset: dash }, { strokeDashoffset: -len }], { duration: ms, easing: 'cubic-bezier(.45,0,.25,1)' }).finished.then(() => p.remove(), () => p.remove());
}
const phaseColor = id => `var(--${AGENT[id].phase})`;

class Graph {
  static count = 0;
  constructor() { this.head = `loop-head-${++Graph.count}`; this.paths = {}; this.states = {}; this.repair = false; }
  edgeMarkup() {
    return EDGES.map(([a, b]) => `<path class="edge" data-edge="${key(a, b)}" d="${this.paths[key(a, b)]}"/>`).join('')
      + `<path class="edge loop" data-edge="loop" d="${this.paths.loop}" marker-end="url(#${this.head})"/>`;
  }
  get defs() { return `<defs><marker id="${this.head}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1 6.5 4 1 7" fill="none" stroke="var(--orange)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`; }
  paintEdges() {
    for (const [a, b] of EDGES) {
      const el = $(`[data-edge="${key(a, b)}"]`, this.svg), from = this.states[a], to = this.states[b];
      if (!el) continue;
      el.dataset.state = from === 'done' && to && to !== 'waiting' && to !== 'skipped' ? 'on' : to === 'skipped' ? 'cut' : 'off';
      el.style.stroke = el.dataset.state === 'on' ? phaseColor(b) : '';
    }
    $('[data-edge="loop"]', this.svg)?.classList.toggle('on', this.repair);
  }
  handOff(from, to) { travel(this.svg, this.paths[key(from, to)], phaseColor(to)); }
  /** Failed tests go back to Code Generation. */
  setRepair(on) {
    if (on && !this.repair) travel(this.svg, this.paths.loop, 'var(--orange)', 1100);
    this.repair = on;
    this.paintEdges();
  }
}

/* ---------------------------------------------------------------- vertical */
const X = [18, 50];
export class PipelineRail extends Graph {
  /** @param {{row?: number, head?: number, label?: string, onSelect?: (id: string) => void}} o */
  constructor({ row = 72, head = 34, label = 'Agent pipeline', onSelect = null } = {}) {
    super();
    const y = {};
    let at = 0, rows = '', last = '';
    for (const a of AGENTS) {
      if (a.phase !== last) {
        const p = PHASES[a.phase], n = Object.keys(PHASES).indexOf(a.phase) + 1;
        rows += `<div class="rail-phase ${a.phase}" style="height:${head}px" role="presentation"><span class="mono">0${n}</span> ${p.title}<span class="note">${p.note}</span></div>`;
        at += head; last = a.phase;
      }
      y[a.id] = at + row / 2;
      const lane = a.id === 'testing' ? 1 : 0;
      rows += `<button class="rail-row ${a.phase}" role="tab" data-agent="${a.id}" data-state="waiting" aria-selected="false" tabindex="-1" style="height:${row}px">
        <span class="node" style="left:${X[lane] - 14}px">${icon(a.id, 15)}</span>
        <span class="body"><span class="top"><b>${a.name}</b><span class="state"></span></span><span class="act">${esc(a.idle)}</span></span></button>`;
      at += row;
    }
    const [m, t] = X, R = 14;
    const line = (a, b) => `M${m} ${y[a] + R} V${y[b] - R}`;
    this.paths = {
      'requirements-architecture': line('requirements', 'architecture'), 'architecture-planning': line('architecture', 'planning'),
      'planning-codegen': line('planning', 'codegen'),
      'planning-testing': `M${m} ${y.planning + R} C${m} ${y.planning + R + 30} ${t} ${y.codegen - 44} ${t} ${y.codegen - 8} V${y.testing - R}`,
      'codegen-review': line('codegen', 'review'),
      'testing-review': `M${t} ${y.testing + R} C${t} ${y.testing + R + 34} ${m} ${y.review - R - 38} ${m} ${y.review - R}`,
      'review-documentation': line('review', 'documentation'),
      loop: `M${t - 11} ${y.testing - 10} C${t - 22} ${y.testing - 26} ${t - 22} ${y.codegen + 34} ${m + 13} ${y.codegen + 10}`,
    };
    this.el = node(`<div class="rail" role="tablist" aria-label="${esc(label)}" aria-orientation="vertical"><svg class="rail-svg" width="68" height="${at}" viewBox="0 0 68 ${at}" aria-hidden="true">${this.defs}${this.edgeMarkup()}</svg>${rows}</div>`);
    this.svg = $('.rail-svg', this.el);
    this.selected = null;
    rove(this.el, '.rail-row', { vertical: true });
    this.el.addEventListener('click', e => { const r = e.target.closest('.rail-row'); if (r && onSelect) onSelect(r.dataset.agent); });
    this.select('requirements');
  }
  row(id) { return $(`[data-agent="${id}"]`, this.el); }
  /** @param {Object<string,{status:string,time?:string,activity?:string}>} agents */
  update(agents) {
    for (const a of AGENTS) {
      const s = agents[a.id] || { status: 'waiting' }, r = this.row(a.id);
      this.states[a.id] = s.status;
      if (r.dataset.state !== s.status) {
        r.dataset.state = s.status;
        $('.node', r).innerHTML = icon(STATUS_ICON[s.status] || a.id, 15);
      }
      const state = s.time || STATUS_TEXT[s.status], act = s.activity || a.idle;
      const se = $('.state', r), ae = $('.act', r);
      if (se.textContent !== state) se.textContent = state;
      if (ae.textContent !== act) { ae.textContent = act; ae.title = act; }
      r.setAttribute('aria-label', `${a.name}, ${STATUS_TEXT[s.status]}. ${act}`);
    }
    this.paintEdges();
  }
  /** Landing page: plain rows with a caption instead of a run status. */
  caption(text) { for (const a of AGENTS) { $('.state', this.row(a.id)).textContent = ''; $('.act', this.row(a.id)).textContent = text(a); } }
  select(id) {
    this.selected = id;
    for (const r of $$('.rail-row', this.el)) {
      const on = r.dataset.agent === id;
      r.setAttribute('aria-selected', on); r.tabIndex = on ? 0 : -1;
    }
  }
}

/* ---------------------------------------------------------------- horizontal */
const COLS = { requirements: [0, 0], architecture: [1, 0], planning: [2, 0], codegen: [3, -1], testing: [3, 1], review: [4, 0], documentation: [5, 0] };
export class PipelineMap extends Graph {
  constructor() {
    super();
    this.el = node(`<div class="map"><svg class="map-svg" aria-hidden="true"></svg>${AGENTS.map(a =>
      `<div class="map-node ${a.phase}" data-agent="${a.id}" data-state="waiting"><span class="node">${icon(a.id, 17)}</span><span class="map-name">${a.short}</span><span class="map-time"></span></div>`).join('')}</div>`);
    this.svg = $('.map-svg', this.el);
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.el);
  }
  layout() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || (w === this.w && h === this.h)) return;
    this.w = w; this.h = h;
    const small = w < 620, R = small ? 16 : 20, padX = small ? 26 : 62, step = (w - padX * 2) / 5;
    const midY = h / 2, spread = small ? 32 : 44;
    const pos = {};
    for (const [id, [c, r]] of Object.entries(COLS)) {
      pos[id] = [padX + c * step, midY + r * spread];
      const el = $(`[data-agent="${id}"]`, this.el);
      el.style.transform = `translate(${pos[id][0]}px, ${pos[id][1]}px)`;
    }
    const curve = (a, b) => {
      const [x1, y1] = pos[a], [x2, y2] = pos[b], s = x1 + R, e = x2 - R, mid = (s + e) / 2;
      return y1 === y2 ? `M${s} ${y1} H${e}` : `M${s} ${y1} C${mid} ${y1} ${mid} ${y2} ${e} ${y2}`;
    };
    this.paths = Object.fromEntries(EDGES.map(([a, b]) => [key(a, b), curve(a, b)]));
    const [cx, cy] = pos.codegen, ty = pos.testing[1];
    this.paths.loop = `M${cx} ${ty - R - 3} V${cy + R + 6}`;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`); this.svg.setAttribute('width', w); this.svg.setAttribute('height', h);
    this.svg.innerHTML = this.defs + this.edgeMarkup();
    this.paintEdges();
  }
  update(agents) {
    for (const a of AGENTS) {
      const s = agents[a.id] || { status: 'waiting' }, el = $(`[data-agent="${a.id}"]`, this.el);
      this.states[a.id] = s.status;
      if (el.dataset.state !== s.status) { el.dataset.state = s.status; $('.node', el).innerHTML = icon(STATUS_ICON[s.status] || a.id, 17); }
      const t = $('.map-time', el), text = s.time || '';
      if (t.textContent !== text) t.textContent = text;
    }
    this.paintEdges();
  }
  destroy() { this.observer.disconnect(); }
}
