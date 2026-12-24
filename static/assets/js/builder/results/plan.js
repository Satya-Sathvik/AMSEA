import { esc, plural } from '../../core/dom.js';
import { AGENT, agentName } from '../../core/agents.js';
import { icon } from '../../core/icons.js';
import { figures, missing, origin, page, sect } from './parts.js';

export function plan(ctx) {
  const p = ctx.data.taskList;
  if (!p) return missing('plan');
  const max = Math.max(...p.milestones.map(m => hours(m)), 1);
  return page(`
    <p class="rlead">How a human team could split the same project. AMSEA itself works agent by agent and does not tick off single tasks, so the plan shows no progress.</p>
    ${figures([[p.milestones.length, 'Milestones'], [p.task_count, 'Tasks'], [`${p.total_estimate_h} h`, 'Estimated by the model'], [`${p.requirements_traced.length} of ${p.requirements_traced.length + (p.untraced || []).length}`, 'Requirements with a task']])}
    ${sect('Milestones', `<ol class="miles">${p.milestones.map(m => `<li><header><span class="mono dim">${esc(m.id)}</span><h3>${esc(m.name)}</h3><span class="miles-bar"><i style="width:${(hours(m) / max) * 100}%"></i></span><span class="num">${hours(m)} h</span></header>
      <ul>${m.tasks.map(t => `<li><span class="mono dim">${esc(t.id)}</span><span class="miles-title">${esc(t.title)}${t.requirements.length ? ` <span class="mono dim">${t.requirements.map(esc).join(', ')}</span>` : ''}</span>
        <span class="miles-owner ${AGENT[t.owner]?.phase || ''}">${AGENT[t.owner] ? icon(t.owner, 14) : ''}${esc(agentName(t.owner))}</span><span class="miles-dep">${t.depends_on.length ? `after ${t.depends_on.map(esc).join(', ')}` : 'no dependency'}</span><span class="num">${t.estimate_h} h</span></li>`).join('')}</ul></li>`).join('')}</ol>`, { tag: origin(ctx, 'project plan') })}
    ${(p.untraced || []).length ? sect('Not covered by a task', `<p class="muted">${plural(p.untraced.length, 'requirement')} did not get a task from the model: <span class="mono">${p.untraced.map(esc).join(', ')}</span>. The template and the tests may still cover them.</p>`) : ''}`, ctx);
}
const hours = m => Math.round(m.tasks.reduce((n, t) => n + (t.estimate_h || 0), 0) * 10) / 10;
