/** Every question the agents put to the model, and every answer. */
import { $, $$, esc, node, plural } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { agentName, phaseOf } from '../../core/agents.js';
import { duration, timeOfDay } from '../../core/format.js';
import { highlight, prettyJson, redact } from '../../core/text.js';
import { copyFrom } from '../../components/ui.js';
import { reason, stepTitle } from '../events.js';
import { shortWhere } from '../state.js';

const STATE = { accepted: ['Used', 'green'], rejected: ['Rejected', 'orange'], truncated: ['Cut off', 'orange'], error: ['No answer', 'red'], received: ['Received', ''] };

export function trace(ctx) {
  const calls = (ctx.data.llmTrace || []).map(c => ({ ...c, system: redact(c.system), user: redact(c.user), response: redact(c.response) }));
  if (!calls.length) {
    return node(`<div class="empty">${icon('trace', 26)}<h2>No model calls in this build</h2><p>${ctx.data.metrics?.llm === 'No LLM reachable' ? 'No model could be reached.' : 'It was made with the offline engine, which does not use a model.'}</p><div class="actions"><a class="btn" href="#/settings">Model settings</a></div></div>`);
  }
  const agents = [...new Set(calls.map(c => c.agent))], memo = ctx.memo.trace ||= { agent: 'all', term: '', sel: 0 };
  const el = node(`<div class="tx"><aside class="tx-side"><div class="tx-tools"><div class="search">${icon('search', 15)}<input class="input" type="search" placeholder="Search prompts and answers" aria-label="Search prompts and answers"></div>
      <select class="select" aria-label="Agent"><option value="all">All agents</option>${agents.map(a => `<option value="${esc(a)}">${esc(agentName(a))}</option>`).join('')}</select></div><ol class="tx-list"></ol></aside>
    <section class="tx-main" tabindex="0" aria-live="polite"></section></div>`);
  const input = $('input', el), select = $('select', el), out = $('.tx-main', el);
  input.value = memo.term; select.value = memo.agent;
  const matches = () => calls.map((c, i) => [c, i]).filter(([c]) => (memo.agent === 'all' || c.agent === memo.agent) && (!memo.term || `${c.purpose} ${c.system} ${c.user} ${c.response}`.toLowerCase().includes(memo.term.toLowerCase())));
  const state = c => STATE[c.status] || [c.status, ''];
  function drawList() {
    const m = matches();
    if (m.length && !m.some(([, i]) => i === memo.sel)) memo.sel = m[0][1];
    $('.tx-list', el).innerHTML = m.length ? m.map(([c, i]) => `<li><button class="${phaseOf(c.agent)}" data-i="${i}" ${i === memo.sel ? 'aria-current="true"' : ''}><span class="tx-top"><b>${esc(stepTitle(c.purpose))}</b><span class="tag ${state(c)[1]}">${esc(state(c)[0])}</span></span><small><span class="tx-agent">${esc(agentName(c.agent))}</span><span class="num">${c.started ? timeOfDay(c.started) : ''}, ${duration(c.seconds)}</span></small></button></li>`).join('') : '<li class="hint tx-none">No call matches.</li>';
    if (m.length) drawCall(); else out.innerHTML = '';
  }
  const hit = html => (memo.term.length > 1 ? html.replace(/(^|>)([^<]+)/g, (_, a, t) => a + t.replace(new RegExp(esc(memo.term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), x => `<mark>${x}</mark>`)) : html);
  function part(kind, title, note, text, lang, open = true) {
    return `<details class="tx-part ${kind}" ${open ? 'open' : ''}><summary>${icon('chevron', 14)}<b>${title}</b><span>${note}</span><button class="icon-btn" data-copy="${kind}" aria-label="Copy: ${title}" title="Copy">${icon('copy', 14)}</button></summary><pre class="code">${hit(lang ? highlight(text, lang) : esc(text)) || '<span class="dim">Empty</span>'}</pre></details>`;
  }
  function drawCall() {
    const c = calls[memo.sel], isJson = /^\s*(```(json)?\s*)?[{[]/.test(c.response), answer = isJson ? prettyJson(c.response) : c.response;
    out.innerHTML = `<header class="tx-head"><h2>${esc(stepTitle(c.purpose))}</h2><p>${esc(agentName(c.agent))} asked <span class="mono">${esc(c.model)}</span> on ${esc(shortWhere(c.where).toLowerCase().replace('google colab', 'Google Colab'))}${c.started ? ` at ${timeOfDay(c.started)}` : ''}.</p>
        <dl class="figs small">${[[duration(c.seconds), 'Time'], [c.prompt_tokens || '', 'Tokens read'], [c.output_tokens || '', 'Tokens written'], [c.tokens_per_s ? `${c.tokens_per_s} per s` : '', 'Speed']].filter(x => x[0]).map(([v, l]) => `<div><dt>${l}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></header>
      ${c.error ? `<p class="tx-why">${icon('alert', 15)}Not used: ${esc(reason(redact(c.error)))}.</p>` : ''}
      ${part('ask', 'Role', 'What the agent is told about itself', c.system, '', false)}
      ${part('ask', 'Prompt', 'The task and what earlier agents wrote', c.user, '', false)}
      ${part('say', 'Answer', 'Written by the model', answer, isJson ? 'json' : 'python')}`;
    out.dataset.i = memo.sel;
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-i]:is(button)'), copy = e.target.closest('[data-copy]');
    if (copy) { e.preventDefault(); copyFrom(copy, () => $('pre', copy.closest('details')).textContent); }
    else if (b) { memo.sel = +b.dataset.i; $$('.tx-list [aria-current]', el).forEach(x => x.removeAttribute('aria-current')); b.setAttribute('aria-current', 'true'); drawCall(); out.scrollTop = 0; if (innerWidth < 900) out.scrollIntoView({ block: 'start' }); }
  });
  input.addEventListener('input', () => { memo.term = input.value.trim(); drawList(); });
  select.addEventListener('change', () => { memo.agent = select.value; drawList(); });
  drawList();
  el.prepend(node(`<p class="tx-note">${plural(calls.length, 'call')} to the model. Anything that looks like a key, token or password in a web address is masked.</p>`));
  return el;
}
