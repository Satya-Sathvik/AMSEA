/** How a build ends: everything finished, something usable, or nothing usable. */
import { $, esc, node, plural } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { AGENTS, agentName } from '../../core/agents.js';
import { api } from '../../core/api.js';
import { duration } from '../../core/format.js';
import { redact } from '../../core/text.js';
import { mark } from '../../components/mark.js';
import { explain } from '../events.js';
import { figures } from '../results/parts.js';

const again = prompt => `#/new?prompt=${encodeURIComponent(prompt || '')}`;
const actions = id => `<a class="btn btn-primary btn-lg" href="${api.previewUrl(id)}" target="_blank" rel="noopener">${icon('external', 16)}Open Application</a><a class="btn btn-lg" href="${api.downloadUrl(id)}" download>${icon('download', 16)}Download ZIP</a><a class="btn btn-lg" href="#/project/${id}">Explore Results</a>`;
const problems = errors => Object.entries(errors || {}).map(([a, raw]) => ({ a, raw, ...explain(a, raw) }));
const why = p => `<li><h3>${esc(p.title)}</h3><p>${esc(p.text)}</p><details class="raw-error"><summary>Original message</summary><code>${esc(redact(p.raw))}</code></details></li>`;

/** @param s RunSession that is over */
export function completion(s) {
  const el = node(`<div class="fin ${s.status}"></div>`), m = s.metrics, errs = problems(m?.errors), first = errs.filter(e => !/^dependency/.test(e.raw)), skipped = errs.length - first.length;
  const name = s.name ? esc(s.name) : 'The application';
  if (s.status === 'interrupted') {
    el.innerHTML = `${mark({ size: 72, states: s.states })}<h2>The build was interrupted</h2><p class="fin-lead">${plural(s.finished, 'agent')} had finished. Choose one on the left to read what it did.</p>`;
    return el;
  }
  if (s.status === 'done') {
    el.innerHTML = `<div class="fin-mark">${mark({ size: 84, cls: 'mark-draw' })}</div><h2>Your application is ready.</h2>
      <p class="fin-lead">${name} went from your description to a tested app with documentation.</p><div class="fin-figs"></div><div class="fin-actions">${actions(s.id)}</div>
      <a class="fin-shot" href="#/project/${s.id}" aria-label="Open the results of ${name}"><iframe src="${api.previewUrl(s.id)}" title="" tabindex="-1" inert loading="lazy"></iframe></a>`;
  } else if (s.status === 'partial') {
    el.innerHTML = `${mark({ size: 72, states: s.states })}<h2>${name} was built, but not everything finished.</h2>
      <p class="fin-lead">The code exists and you can open it. ${first.map(e => esc(agentName(e.a))).join(' and ')} did not finish${skipped ? `, so ${plural(skipped, 'later agent')} did not run` : ''}. Check the results before you rely on this app.</p>
      <div class="fin-figs"></div><div class="fin-actions">${actions(s.id)}</div><ul class="fin-why">${first.map(why).join('')}</ul>
      <p class="fin-again"><a class="btn" href="${again(s.prompt)}">Use this prompt again</a></p>`;
  } else {
    const got = Object.keys(s.memory).filter(k => ['requirements', 'architecture', 'taskList', 'testArtifacts'].includes(k)).length;
    el.innerHTML = `${mark({ size: 72, states: s.states })}<h2>The build stopped early.</h2>
      <p class="fin-lead">No application was created. ${got ? `${plural(got, 'document')} written before the stop ${got === 1 ? 'is' : 'are'} listed under Artifacts.` : 'Nothing was written before the stop.'} Your description is safe.</p>
      <ul class="fin-why">${first.map(why).join('')}</ul>
      <div class="fin-actions">${first.some(e => e.settings) ? '<a class="btn btn-primary btn-lg" href="#/settings">Model settings</a>' : ''}<a class="btn btn-lg ${first.some(e => e.settings) ? '' : 'btn-primary'}" href="${again(s.prompt)}">Use this prompt again</a></div>`;
    return el;
  }
  // The figures come from the saved results, not from the event stream.
  Promise.all([api.project(s.id), api.files(s.id)]).then(([d, files]) => {
    const t = d.testResults, v = d.review;
    $('.fin-figs', el).innerHTML = figures([[duration(m.wall_seconds), 'Build time'], [t ? `${t.passed} of ${t.total}` : '', 'Tests passed', t && t.passed === t.total ? 'good' : 'bad'], [v ? `${v.score} of 100` : '', 'Review score'], [files.length, 'Files'], [`${AGENTS.filter(a => m.status[a.id] === 'done').length} of 7`, 'Agents finished']]);
  }).catch(() => {});
  return el;
}

/** Same explanation for a saved project without an application. */
export function unfinished(data, events, id) {
  const errs = problems(data.metrics?.errors).filter(e => !/^dependency/.test(e.raw)), states = Object.fromEntries(events.filter(e => e.type === 'agent').map(e => [e.agent, e.status]));
  const el = node(`<div class="fin failed">${mark({ size: 72, states })}<h2>This build stopped early.</h2><p class="fin-lead">No application was created, so there is nothing to open or download.</p>
    <ul class="fin-why">${errs.map(why).join('')}</ul><div class="fin-actions"><a class="btn btn-primary btn-lg" href="${again(data.prompt)}">Use this prompt again</a>${errs.some(e => e.settings) ? '<a class="btn btn-lg" href="#/settings">Model settings</a>' : ''}<a class="btn btn-lg" href="#/build/${esc(id)}">See the build log</a></div></div>`);
  return el;
}
