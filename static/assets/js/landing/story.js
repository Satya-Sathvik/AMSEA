/**
 * Scroll story: seven loose jobs move into place and become the AMSEA mark.
 * The strokes and their final positions are the logo's own geometry (components/mark.js).
 */
import { $, $$, node, reducedMotion } from '../core/dom.js';
import { AGENTS } from '../core/agents.js';
import { STROKES } from '../components/mark.js';

const JOBS = {
  requirements: ['Understanding requirements', 'Requirement Analysis Agent'], architecture: ['Designing the architecture', 'Architecture Agent'],
  planning: ['Planning the work', 'Planning Agent'], codegen: ['Writing code', 'Code Generation Agent'], testing: ['Testing', 'Testing Agent'],
  review: ['Reviewing', 'Code Review Agent'], documentation: ['Writing documentation', 'Documentation Agent'],
};
/* Loose start: offset from the final place (in logo units) and rotation. */
const LOOSE = {
  requirements: [-17, -15, 58], architecture: [16, -9.5, -38], planning: [-22, 9, 96], codegen: [12, 9.5, -24],
  testing: [-13, 1.5, 31], review: [15, 7, 64], documentation: [6, -21.5, -72],
};
const ease = t => 1 - (1 - t) ** 3;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

export function story(section, host) {
  const centre = pts => { const p = pts.split(' ').map(q => q.split(',').map(Number)); return [0, 1].map(i => p.reduce((n, q) => n + q[i], 0) / p.length); };
  host.append(node(`<div class="story-inner">
    <svg class="mark story-mark" viewBox="-20 -3 72 38" aria-hidden="true">${AGENTS.map(a => `<g data-job="${a.id}"><polygon class="stroke ${a.phase}" points="${STROKES[a.id]}"/></g>`).join('')}</svg>
    <ol class="story-jobs">${AGENTS.map(a => `<li class="${a.phase}" data-job="${a.id}"><b>${JOBS[a.id][0]}</b><span>${JOBS[a.id][1]}</span></li>`).join('')}</ol></div>`));
  const groups = $$('g[data-job]', host), labels = $$('li[data-job]', host);
  const centres = Object.fromEntries(AGENTS.map(a => [a.id, centre(STROKES[a.id])]));
  const draw = p => {
    AGENTS.forEach((a, i) => {
      const t = ease(clamp((p - i * .055) / .58)), [dx, dy, rot] = LOOSE[a.id], k = 1 - t, [cx, cy] = centres[a.id];
      groups[i].setAttribute('transform', `translate(${dx * k} ${dy * k}) rotate(${rot * k} ${cx} ${cy})`);
      groups[i].style.opacity = .38 + .62 * t;
      labels[i].classList.toggle('in', t > .93);
    });
    section.style.setProperty('--p', p);
  };
  if (reducedMotion()) { section.classList.add('still'); draw(1); return; }
  let queued = false;
  const update = () => {
    queued = false;
    const r = section.getBoundingClientRect(), track = r.height - innerHeight;
    // On short tracks (small screens) the figure assembles as it crosses the viewport instead.
    const p = track > 200 ? clamp((-r.top + innerHeight * .12) / (track * .86)) : clamp((innerHeight * .82 - host.getBoundingClientRect().top) / (innerHeight * .55));
    draw(p);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { addEventListener('scroll', queue, { passive: true }); addEventListener('resize', queue); queue(); }
    else { removeEventListener('scroll', queue); removeEventListener('resize', queue); }
  }, { rootMargin: '10%' }).observe(section);
  draw(0);
}
