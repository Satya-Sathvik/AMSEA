/** Landing page. Works as a static site; when the local AMSEA server answers, its links lead into the builder. */
import { $, $$, node } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { wordmark } from '../components/mark.js';
import { SITE } from '../site-config.js';
import { Demo } from './demo.js';
import { story } from './story.js';
import { how } from './how.js';
import { team } from './team.js';
import { enableLocal, gallery } from './gallery.js';
import { linkRuns, results } from './results.js';
import { install } from './install.js';

$$('[data-wordmark]').forEach(el => { el.innerHTML = wordmark(22); });
$('#nav-toggle').innerHTML = icon('menu', 20);
if (SITE.repoUrl) $$('[data-repo]').forEach(a => { a.href = SITE.repoUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.hidden = false; });

/* ---------------------------------------------------------------- navigation */
const nav = $('#nav'), links = $$('#nav-links a'), toggle = $('#nav-toggle');
const onScroll = () => nav.classList.toggle('scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();
const setMenu = open => {
  nav.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', open);
  toggle.innerHTML = icon(open ? 'close' : 'menu', 20);
};
toggle.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
$('#nav-links').addEventListener('click', () => setMenu(false));
addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); toggle.focus(); } });
const spy = new IntersectionObserver(entries => entries.forEach(e => {
  const link = links.find(a => a.hash === `#${e.target.id}`);
  if (link) { if (e.isIntersecting) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); }
}), { rootMargin: '-45% 0px -54%' });
links.forEach(a => { const s = $(a.hash); if (s) spy.observe(s); });

/* ---------------------------------------------------------------- sections */
story($('#overview'), $('#story-figure'));
gallery($('#gallery'));
install($('#steps'), $('#model-list'), $('#people'));

const watch = $('#watch-demo');
watch.innerHTML = `${icon('play', 15)}Watch Demo`;
fetch('assets/data/recorded-runs.json').then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then(data => {
  const demo = new Demo($('#demo'), data);
  watch.addEventListener('click', () => { demo.el.scrollIntoView({ block: 'center' }); demo.restart(); });
  how($('#origins'), $('#anatomy'), data.runs.find(r => r.key === data.replay.key));
  team($('#agent-rail'), $('#agent-panel'), data);
  results($('#results-list'), data.runs);
  connect();
}).catch(() => {
  watch.hidden = true;
  $('#demo').append(node('<p class="notice">The recorded demo could not be loaded. Reload the page to try again.</p>'));
});

/* ---------------------------------------------------------------- local server
   On a public host there is no backend, and the call simply fails. Nothing else depends on it. */
async function connect() {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;
  try {
    const res = await fetch('/api/projects');
    if (!res.ok || !/json/.test(res.headers.get('content-type') || '')) return;
    linkRuns($('#results-list'), new Set((await res.json()).map(p => p.id)));
  } catch { return; }
  $$('[data-start]').forEach(a => { a.href = 'app.html'; });
  enableLocal($('#gallery'));
  const ready = $('#local-ready');
  ready.innerHTML = `${icon('check', 16)}<span>AMSEA is running on this computer. <a class="link" href="app.html">Open the builder</a></span>`;
  ready.hidden = false;
}
