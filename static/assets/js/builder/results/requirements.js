import { esc } from '../../core/dom.js';
import { TAG, figures, grid, list, missing, origin, page, sect } from './parts.js';

const PRIORITY = { Must: 'violet', Should: 'blue' };
const TYPES = { str: 'Text', text: 'Long text', int: 'Whole number', float: 'Number', bool: 'Yes or no', date: 'Date', datetime: 'Date and time' };
const SOURCE = { llm: 'Model', 'business rule': 'Business rule', standard: 'Standard' };

export function requirements(ctx) {
  const r = ctx.data.requirements;
  if (!r) return missing('requirements');
  const e = r.spec?.entity, t = r.spec?.transaction, code = ctx.data.codeArtifacts, rule = code?.llm_code?.validator;
  const role = f => (f.name === e.title ? 'Title' : f.name === e.category ? 'Category filter' : f.name === e.price ? 'Price' : f.name === e.capacity ? 'Limits how many can be taken' : '');
  const ruleNote = !code ? '' : rule ? `The model also wrote a validation function for these rules. ${rule.rules?.length ? `It covers: ${rule.rules.map(esc).join('; ')}.` : ''}`
    : t ? 'Only the over-booking limit is enforced, by the template. No validation function from the model passed the checks in this build, so treat the other rules as a wish list.' : 'No validation function from the model passed the checks in this build, so rules beyond the required fields are not enforced.';
  return page(`
    <p class="rlead">${esc(r.summary)}</p>
    ${figures([[r.functional.length, 'Functional requirements'], [r.non_functional.length, 'Quality requirements'], [r.business_rules.length, 'Business rules'], [e?.fields.length, `Fields per ${e?.name.toLowerCase()}`]])}
    ${sect('Objectives', list(r.objectives), { tag: origin(ctx, 'requirements') })}
    ${sect('Functional requirements', grid(['ID', 'Requirement', 'Priority', 'Origin'], r.functional.map(f => [`<span class="mono dim">${esc(f.id)}</span>`, esc(f.text), `<span class="tag ${PRIORITY[f.priority] || ''}">${esc(f.priority)}</span>`, `<span class="muted">${esc(SOURCE[f.source] || 'Reference design')}</span>`]), 't-req'), { tag: origin(ctx, 'requirements') })}
    ${sect('Business rules', list(r.business_rules), { tag: origin(ctx, 'requirements'), note: ruleNote })}
    ${e ? sect(`Data model: ${e.name}`, grid(['Field', 'Type', 'Shown as', 'Used for'], e.fields.map(f => [`<code>${esc(f.name)}</code>${f.required ? '' : ' <span class="dim">optional</span>'}`, esc(TYPES[f.type] || f.type), esc(f.label), `<span class="muted">${role(f)}</span>`])), { tag: origin(ctx, 'data model'), note: t ? `Main action: <b>${esc(t.verb)}</b>, which creates a ${esc(t.name.toLowerCase())}.` : 'This app has no main action beyond adding, editing and deleting.' }) : ''}
    ${sect('Quality requirements', grid(['ID', 'Area', 'Requirement'], r.non_functional.map(n => [`<span class="mono dim">${esc(n.id)}</span>`, `<b>${esc(n.category)}</b>`, `${esc(n.text)} <span class="dim">${/LLM/.test(n.source) ? '' : '(standard)'}</span>`]), 't-req3'), { tag: origin(ctx, 'requirements') })}
    ${sect('Scope', `<div class="two"><div><h3>Included</h3>${list(r.scope?.in)}</div><div><h3>Left out</h3>${list(r.scope?.out)}</div></div>`)}
    ${sect('Who uses it', grid(['Role', 'Description'], (r.actors || []).map(a => [`<b>${esc(a.name)}</b>`, esc(a.description)])))}
    ${sect('Assumptions', list(r.assumptions), { tag: origin(ctx, 'requirements'), note: 'Gaps in the prompt that were filled in.' })}
    ${sect('Constraints', list(r.constraints), { tag: TAG.template })}`, ctx);
}
