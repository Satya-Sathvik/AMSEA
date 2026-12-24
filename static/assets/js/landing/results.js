/** Recorded runs. All figures come from data/recorded-runs.json, exported from the saved runs. */
import { $$, esc } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { AGENTS } from '../core/agents.js';
import { day, duration, minutes } from '../core/format.js';
import { squares } from './artifacts.js';

const RANK = ['high', 'medium', 'low', 'info'];

export function results(host, runs) {
  const longest = Math.max(...runs.map(r => r.seconds));
  host.innerHTML = runs.map(r => {
    const width = (r.seconds / longest) * 100;
    const llm = r.findings.filter(f => f.source === 'llm').length;
    return `<article class="run">
      <div class="run-main">
        <div class="run-title"><h3>${esc(r.name)}</h3><p>“${esc(r.prompt)}”</p></div>
        <div class="run-tests"><p><b class="num">${r.passed}/${r.total}</b> tests passed</p>${squares(r.tests)}</div>
        <div class="run-score"><p><b class="num">${r.score}/100</b> review score</p><div class="meter" role="img" aria-label="Review score ${r.score} out of 100"><i style="width:${r.score}%"></i></div></div>
      </div>
      <div class="run-time"><p><b class="num">${minutes(r.seconds)}</b> from prompt to documentation</p>
        <div class="gantt" style="width:${width}%" role="img" aria-label="${AGENTS.map(a => `${a.name} ${duration(r.spans[a.id].end - r.spans[a.id].start)}`).join(', ')}">
          ${AGENTS.map(a => { const s = r.spans[a.id]; return `<i class="${a.phase} ${a.id}" style="left:${(s.start / r.seconds) * 100}%;width:${((s.end - s.start) / r.seconds) * 100}%" title="${a.name}: ${duration(s.end - s.start)}"><span>${a.short}</span></i>`; }).join('')}
        </div></div>
      <details><summary>${icon('chevron', 16)}Project details</summary>
        <div class="run-more">
          <a class="shot" data-run="${esc(r.id)}"><img src="assets/img/runs/${r.key}.webp" width="1200" height="750" loading="lazy" alt="Screenshot of the generated ${esc(r.name)} application"></a>
          <div>
            <dl class="facts">
              <div><dt>Recorded</dt><dd>${day(r.created)}</dd></div>
              <div><dt>Model</dt><dd class="mono">${esc(r.model)}</dd></div>
              <div><dt>Ran on</dt><dd>${r.where === 'this computer' ? 'A laptop, no GPU' : esc(r.where)}</dd></div>
              <div><dt>Model calls</dt><dd>${r.calls.calls}, of which ${r.calls.accepted} were accepted</dd></div>
              <div><dt>Code</dt><dd>${r.loc} lines</dd></div>
            </dl>
            ${r.skipped_steps.length ? `<p class="fine">Not everything worked: the model couldn’t write acceptable ${esc(r.skipped_steps.join(', '))}, so AMSEA left that step out.</p>` : ''}
            <h4>Review findings</h4>
            <ul class="art-findings">${r.findings.slice().sort((a, b) => RANK.indexOf(a.severity) - RANK.indexOf(b.severity)).map(f => `<li><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span><span>${esc(f.message.replace(/`/g, ''))}<i>${f.source === 'llm' ? 'Comment by the model' : 'Static analysis'}</i></span></li>`).join('')}</ul>
            ${llm ? '<p class="fine">Comments by the model can be wrong. They never change the verdict.</p>' : ''}
          </div>
        </div>
      </details>
    </article>`;
  }).join('');
}
/** With the local server running, saved runs that still exist can be opened. */
export function linkRuns(host, ids) {
  for (const a of $$('.shot', host)) {
    if (!ids.has(a.dataset.run)) continue;
    a.href = `app.html#/project/${encodeURIComponent(a.dataset.run)}`;
    a.classList.add('live');
    a.insertAdjacentHTML('beforeend', `<span class="btn btn-sm">Open in the workspace</span>`);
  }
}
