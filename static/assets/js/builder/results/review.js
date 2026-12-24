import { $, $$, esc, plural } from '../../core/dom.js';
import { TAG, codeLink, figures, list, missing, page, seg, sect } from './parts.js';

const ORDER = ['high', 'medium', 'low', 'info'], NAMES = { high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };
const SOURCE = { llm: 'Comment by the model', static: 'Static analysis', tests: 'Failed test' };

export function review(ctx) {
  const v = ctx.data.review;
  if (!v) return missing('code review');
  const m = v.metrics || {}, all = [...(v.findings || [])].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  const ok = v.verdict === 'approved', n = s => all.filter(f => f.severity === s).length;
  const el = page(`
    <div class="score"><b>${v.score}</b><div><h2 class="${ok ? 'good' : 'warn'}">${ok ? 'Approved' : 'Changes requested'}</h2><p class="muted">Score out of 100. Points come off for each finding and for each requirement no test touches. Only failed tests or static analysis can block approval. Comments by the model are advice.</p></div></div>
    <div class="sevbar" role="img" aria-label="${ORDER.map(s => `${n(s)} ${s}`).join(', ')}">${ORDER.map(s => (n(s) ? `<i class="${s}" style="flex:${n(s)}"></i>` : '')).join('')}</div>
    ${figures([[m.requirements_total != null ? `${m.requirements_verified} of ${m.requirements_total}` : '', 'Requirements touched by a passing test'], [m.docstring_coverage != null ? `${m.docstring_coverage}%` : '', 'Functions with a description'], [m.functions, 'Functions in the backend']])}
    ${v.llm ? sect('The model’s opinion', `<p>${esc(v.llm.summary)}</p>${v.llm.strengths?.length ? `<h3>Strengths it named</h3>${list(v.llm.strengths)}` : ''}`, { tag: TAG.model }) : ''}
    ${sect('Findings', all.length ? `${seg('Severity', [['all', `All ${all.length}`], ...ORDER.filter(n).map(s => [s, `${NAMES[s]} ${n(s)}`])], 'all')}
      <ul class="finds">${all.map(f => `<li data-sev="${esc(f.severity)}"><span class="sev ${esc(f.severity)}">${NAMES[f.severity] || esc(f.severity)}</span><div><p class="find-what">${esc(f.message)}</p>${f.suggestion ? `<p class="find-fix"><b>Suggestion:</b> ${esc(f.suggestion)}</p>` : ''}
        <p class="find-meta">${esc(SOURCE[f.source] || f.source)}, ${esc(f.category)}${f.file ? `, ${ctx.compact || !f.file.includes('.') ? `<span class="mono">${esc(f.file)}${f.line ? `:${f.line}` : ''}</span>` : codeLink(f.file, f.line)}` : ''}</p></div></li>`).join('')}</ul>` : '<p class="muted">Nothing was found.</p>')}
    ${m.untested_requirements?.length ? sect('Requirements without a passing test', `<p class="muted">${plural(m.untested_requirements.length, 'requirement')}: <span class="mono">${m.untested_requirements.map(esc).join(', ')}</span></p>`, { tag: TAG.measured }) : ''}
    ${sect('What was checked', list(v.checks), { tag: TAG.measured })}`, ctx);
  $('.seg', el)?.addEventListener('click', e => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    $$('.finds > li', el).forEach(li => { li.hidden = b.dataset.filter !== 'all' && li.dataset.sev !== b.dataset.filter; });
    $$('[data-filter]', el).forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  return el;
}
