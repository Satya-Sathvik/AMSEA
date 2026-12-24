/** Example artifacts, drawn from the recorded CineBook run. Used by the hero replay and the agents section. */
import { esc } from '../core/dom.js';
import { highlight, markdown } from '../core/text.js';

const methodTag = m => `<span class="method ${esc(m)}">${esc(m)}</span>`;

export const artifacts = {
  requirements: (r, short) => `
    <div class="art-title"><b>Requirements document</b><span>${r.requirements.total} requirements</span></div>
    <ol class="art-reqs">${r.requirements.functional.slice(0, short ? 4 : 5).map(f => `<li><span class="mono">${esc(f.id)}</span>${esc(f.text.replace('The system shall enforce: ', ''))}</li>`).join('')}</ol>
    <div class="art-title"><b>Data model</b><span>Show</span></div>
    <p class="art-fields">${r.requirements.fields.filter(f => f.name !== 'emoji').map(f => `<span><b>${esc(f.name)}</b> ${esc(f.type)}</span>`).join('')}</p>`,

  architecture: (r, short) => `
    <div class="art-title"><b>Database schema</b><span>${r.architecture.tables.length} tables</span></div>
    <div class="art-tables">${r.architecture.tables.map(t => `<div><b>${esc(t.name)}</b>${t.columns.slice(0, short ? 4 : 6).map(([c, ty, note]) => `<span>${esc(c)}<i>${/PK/.test(note || '') ? 'key' : /FK/.test(note || '') ? 'link' : esc(ty.toLowerCase())}</i></span>`).join('')}${t.columns.length > (short ? 4 : 6) ? `<span class="more">${t.columns.length - (short ? 4 : 6)} more</span>` : ''}</div>`).join('')}</div>
    <div class="art-title"><b>API routes</b><span>${r.architecture.api.length} endpoints</span></div>
    <ul class="art-routes">${r.architecture.api.filter(e => /shows|bookings/.test(e.path)).slice(0, short ? 3 : 6).map(e => `<li>${methodTag(e.method)}<code>${esc(e.path)}</code><span>${esc(e.auth)}</span></li>`).join('')}</ul>`,

  planning: r => `
    <div class="art-title"><b>Development plan</b><span>${r.plan.hours} hours estimated</span></div>
    <ol class="art-plan">${r.plan.milestones.map(m => `<li><b>${esc(m.name)}</b>${m.tasks.map(t => `<span>${esc(t.title)}<i>${t.h}h</i></span>`).join('')}</li>`).join('')}</ol>`,

  codegen: r => `
    <div class="art-title"><b class="mono">${esc(r.code.path)}</b><span>From the tested template</span></div>
    <pre class="code art-code" tabindex="0" aria-label="Code excerpt">${highlight(r.code.text, 'python').split('\n').map((l, i) => `<span class="ln"><i>${r.code.line + i}</i>${l || ' '}</span>`).join('')}</pre>`,

  testing: (r, short, run) => `
    <div class="art-title"><b>Test report</b><span>${run.passed} of ${run.total} passed</span></div>
    ${squares(run.tests)}
    <ul class="art-tests">${pickTests(run.tests, short ? 5 : 8).map(t => `<li><span class="tick"></span><code>${esc(testTitle(t.name))}</code><span>${t.kind === 'llm-edge' ? 'model’s edge case' : esc(t.kind)}</span></li>`).join('')}</ul>`,

  review: (r, short, run) => `
    <div class="art-score"><b>${run.score}</b><span>out of 100<br>${esc(run.verdict.replace('_', ' '))}</span></div>
    <ul class="art-findings">${run.findings.slice().sort((a, b) => rank(a) - rank(b)).slice(0, short ? 3 : 6).map(f => `<li><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span><span>${esc(f.message.replace(/`/g, '').replace(/\. .*/, '.'))}<i>${f.source === 'llm' ? 'Comment by the model' : 'Static analysis'}${f.line ? `, <span class="mono">${esc(f.file)}:${f.line}</span>` : ''}</i></span></li>`).join('')}</ul>`,

  documentation: r => `
    <div class="art-title"><b class="mono">README.md</b><span>${r.docs.length} documents</span></div>
    <div class="art-readme"><div class="md">${markdown(opening(plain(r.readme)))}</div></div>`,
};

const ORDER = ['high', 'medium', 'low', 'info'];
const rank = f => ORDER.indexOf(f.severity);
const plain = md => md.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\uFE0F? ?/gu, '').replace(/\n?…$/, '');
/** The README down to its feature list, without the note about how it was generated. */
const opening = md => md.split(/\n## /).slice(0, 2).join('\n## ').replace(/^>.*\n?/gm, '');
function pickTests(tests, n) {
  const edge = tests.filter(t => t.kind === 'llm-edge').slice(0, 2), rest = tests.filter(t => /book|search|capacity|login|over/.test(t.name) && t.kind !== 'llm-edge');
  return [...rest.slice(0, n - edge.length), ...edge];
}
/** test_llm_past_date -> past date */
export const testTitle = name => name.replace(/^test_(llm_)?/, '').replace(/_/g, ' ');
/** The tests as written, before any of them has run. */
export const writtenTests = run => `<div class="squares" aria-hidden="true">${run.tests.map(() => '<i class="wait"></i>').join('')}</div>
  <ul class="art-tests">${pickTests(run.tests, 5).map(t => `<li><span class="tick wait"></span><code>${esc(testTitle(t.name))}</code><span>${t.kind === 'llm-edge' ? 'model’s edge case' : esc(t.kind)}</span></li>`).join('')}</ul>`;
/** One square per real test case. */
export const squares = tests => `<div class="squares" role="img" aria-label="${tests.filter(t => t.ok).length} of ${tests.length} tests passed">${tests.map(t => `<i class="${t.ok ? 'ok' : 'bad'}" title="${esc(t.name)}: ${t.ok ? 'passed' : 'failed'}"></i>`).join('')}</div>`;
