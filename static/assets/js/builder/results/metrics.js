import { esc, plural } from '../../core/dom.js';
import { AGENTS, agentName } from '../../core/agents.js';
import { icon } from '../../core/icons.js';
import { duration } from '../../core/format.js';
import { STATUS_TEXT } from '../../components/graph.js';
import { explain, sectionText, summary } from '../events.js';
import { shortWhere } from '../state.js';
import { TAG, figures, grid, missing, page, sect } from './parts.js';

export function metrics(ctx) {
  const m = ctx.data.metrics;
  if (!m) return missing('figures');
  const t = ctx.data.testResults, v = ctx.data.review, st = m.llm_stats || {}, wall = m.wall_seconds || 1;
  const spans = {};
  for (const e of ctx.events.filter(x => x.type === 'agent')) { const s = spans[e.agent] ||= {}; if (e.status === 'running') s.from = e.t; else Object.assign(s, { to: e.t, status: e.status, summary: e.summary, error: e.error }); }
  const both = spans.codegen?.to && spans.testing?.to ? Math.min(spans.codegen.to, spans.testing.to) - Math.max(spans.codegen.from, spans.testing.from) : 0;
  const start = spans.requirements?.from || 0, pct = x => `${Math.max(0, Math.min(100, (x / wall) * 100))}%`;
  const steps = 4, ticks = Array.from({ length: steps + 1 }, (_, i) => `<span style="left:${(i / steps) * 100}%">${i ? duration(Math.round((wall / steps) * i)) : '0s'}</span>`).join('');
  return page(`
    ${figures([[duration(m.wall_seconds), 'From prompt to finish'], [t ? `${t.passed} of ${t.total}` : '', 'Tests passed', t && t.passed === t.total ? 'good' : 'bad'], [v ? `${v.score} of 100` : '', 'Review score'], [ctx.files?.length || '', 'Files'], [ctx.data.codeArtifacts?.loc, 'Lines of code']])}
    ${sect('When each agent worked', `<div class="tl"><div class="tl-axis" aria-hidden="true">${ticks}</div>${AGENTS.map(a => { const s = spans[a.id] || {}; return `<div class="tl-row ${a.phase}"><span class="tl-name">${icon(a.id, 15)}${a.name}</span><div class="tl-track">${s.from != null && s.to != null ? `<i class="${s.status}" style="left:${pct(s.from - start)};width:max(3px, ${pct(s.to - s.from)})"></i>` : ''}</div><span class="num mono">${s.from != null && s.to != null ? duration(s.to - s.from) : '–'}</span></div>`; }).join('')}</div>`,
      { tag: TAG.measured, note: both > 1 ? `Code Generation and Testing were both active for ${duration(both)}. Part of that is Testing waiting for the finished code.` : '' })}
    ${sect('Agents', grid(['Agent', 'Status', 'Time', 'Result'], AGENTS.map(a => { const s = spans[a.id] || {}, st2 = s.status || 'waiting'; return [`<b>${a.name}</b>`, `<span class="tag ${{ done: 'green', failed: 'red', skipped: '' }[st2] ?? ''}">${STATUS_TEXT[st2]}</span>`, `<span class="num">${s.from != null && s.to != null ? duration(s.to - s.from) : '–'}</span>`, `<span class="muted">${esc(st2 === 'done' ? summary(s.summary) : s.error ? explain(a.id, s.error).text : '')}</span>`]; })))}
    ${st.calls ? sect('Model', `${figures([[st.model, 'Model'], [shortWhere(st.where), 'Ran on'], [`${st.accepted} of ${st.calls}`, 'Answers used'], [st.output_tokens?.toLocaleString(), 'Tokens written'], [st.prompt_tokens?.toLocaleString(), 'Tokens read'], [st.tokens_per_s ? `${st.tokens_per_s} per second` : '', 'Writing speed'], [duration(st.llm_seconds), 'Time in the model, all calls added up']])}`, { tag: TAG.measured, note: 'Counted by Ollama while the build ran.' })
      : sect('Model', `<p class="muted">${esc(m.llm === 'No LLM reachable' ? 'No model could be reached, so none was used.' : 'This build used the offline engine. No model was called.')}</p>`)}
    ${sect('What each step used', grid(['Agent', 'Step', 'Result from'], (ctx.data.provenance || []).map(p => [esc(agentName(p.agent)), esc(p.step), { llm: `<span class="tag violet">Model</span> <span class="mono dim">${esc(p.model)}</span>`, offline: '<span class="tag">Offline engine</span>', skipped: '<span class="tag orange">Left out</span>', removed: '<span class="tag orange">Removed after testing</span>' }[p.source] || esc(p.source)])))}
    ${sect('Handovers', grid(['After', 'Saved', 'By'], ctx.events.filter(e => e.type === 'memory' && sectionText(e.key)).map(e => [`<span class="num mono">${duration(e.t)}</span>`, esc(sectionText(e.key).replace(' saved', '')), esc(agentName(e.author))])), { tag: TAG.measured, note: `Agents pass work on through a shared memory. ${plural(ctx.events.filter(e => e.type === 'memory' && sectionText(e.key)).length, 'document')} in this build.` })}`, ctx);
}
