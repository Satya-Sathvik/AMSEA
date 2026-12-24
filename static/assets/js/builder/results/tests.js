import { $, $$, esc, plural } from '../../core/dom.js';
import { duration } from '../../core/format.js';
import { icon } from '../../core/icons.js';
import { notice } from '../../components/ui.js';
import { redact } from '../../core/text.js';
import { TAG, figures, grid, missing, origin, page, seg, sect } from './parts.js';

const KIND = { unit: 'Unit', integration: 'Integration', 'llm-edge': 'Edge case by the model' };
const title = n => { const t = n.replace(/^test_(llm_)?/, '').replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };

export function tests(ctx) {
  const r = ctx.data.testResults, art = ctx.data.testArtifacts;
  if (!r && !art) return missing('tests');
  const planned = art?.plan || [], cases = r?.cases || [], bad = cases.filter(c => c.outcome !== 'passed');
  const planBlock = sect('Test ideas from the model', grid(['Requirement', 'Kind', 'Scenario'], planned.map(p => [`<span class="mono dim">${esc(p.requirement)}</span>`, esc(p.type), esc(p.scenario)])), { tag: origin(ctx, 'test design'), note: 'The model’s suggestions. Not every idea became a test: the tests that ran are listed under Test cases.' });
  if (!r) return page(`<p class="rlead">${plural((art.tests || []).length, 'test')} written, not run yet.</p>${sect('Test cases', `<ul class="tcases">${(art.tests || []).map(t => `<li><div class="tcase"><span class="tick wait"></span><span>${esc(title(t.name))}</span><span class="dim">${KIND[t.kind] || esc(t.kind)}</span></div></li>`).join('')}</ul>`)}${planBlock}`, ctx);
  const count = k => cases.filter(c => c.kind === k).length;
  const options = [['all', `All ${cases.length}`], ...(bad.length ? [['bad', `Failed ${bad.length}`]] : []), ...Object.keys(KIND).filter(count).map(k => [k, `${{ unit: 'Unit', integration: 'Integration', 'llm-edge': 'Edge cases' }[k]} ${count(k)}`])];
  const el = page(`
    ${figures([[`${r.passed} of ${r.total}`, 'Tests passed', r.passed === r.total && r.total ? 'good' : 'bad'], [r.failed + r.errors, 'Failed'], [r.round, r.round === 1 ? 'Test round' : 'Test rounds'], [duration(r.seconds), 'Last round took']])}
    <div class="squares big" aria-hidden="true">${cases.map(c => `<i class="${c.outcome === 'passed' ? 'ok' : 'bad'}" title="${esc(title(c.name))}"></i>`).join('')}</div>
    <p class="rs-note">Real pytest results. They show that the tested behaviour works, not that every requirement is met.</p>
    ${r.error ? notice('bad', `<strong>The tests could not run.</strong> ${esc(redact(r.error))}`) : ''}
    ${sect('Test cases', `${seg('Show', options, bad.length ? 'bad' : 'all')}<ul class="tcases">${cases.map(c => `<li data-kind="${esc(c.kind)}" data-ok="${c.outcome === 'passed'}"><details ${c.outcome !== 'passed' ? 'open' : ''}><summary class="tcase">${c.outcome === 'passed' ? `<span class="t-ok">${icon('check', 15)}</span>` : `<span class="t-bad">${icon('close', 15)}</span>`}<span>${esc(title(c.name))}</span><span class="dim">${KIND[c.kind] || esc(c.kind)}</span><span class="mono dim num">${duration(c.time)}</span>${icon('chevron', 14, 'tcase-more')}</summary>
      <div class="tcase-body">${c.description ? `<p>${esc(c.description)}</p>` : ''}<p class="dim"><span class="mono">${esc(c.name)}</span>${c.covers?.length ? `, checks ${c.covers.map(esc).join(', ')}` : ''}. ${c.outcome === 'passed' ? 'Passed.' : `Result: ${esc(c.outcome)}.`}</p>${c.message ? `<pre class="code">${esc(redact(c.message))}</pre>` : ''}</div></details></li>`).join('')}</ul>`, { tag: TAG.measured })}
    ${planBlock}
    ${r.output ? sect('Output of pytest', `<details class="fold"><summary>${icon('chevron', 14)}Show the raw output</summary><pre class="code">${esc(redact(r.output))}</pre></details>`, { tag: TAG.measured }) : ''}`, ctx);
  const apply = k => {
    $$('.tcases > li', el).forEach(li => { li.hidden = !(k === 'all' || (k === 'bad' ? li.dataset.ok === 'false' : li.dataset.kind === k)); });
    $$('[data-filter]', el).forEach(b => b.setAttribute('aria-pressed', b.dataset.filter === k));
  };
  $('.seg', el)?.addEventListener('click', e => { const b = e.target.closest('[data-filter]'); if (b) apply(b.dataset.filter); });
  apply(bad.length ? 'bad' : 'all');
  return el;
}
