/** "How it works": which parts of a generated app the model writes, which come from templates, and what is really executed. */
import { $, $$, esc, node } from '../core/dom.js';
import { icon } from '../core/icons.js';

const ORIGINS = {
  model: ['Written by the model', 'The decisions: what the app is about, its fields, sample data, plan, extra test inputs and most of the prose.', 'quote'],
  template: ['From tested templates', 'The machinery: login, database access, forms, booking transactions and page layout. The same in every app.', 'fileCode'],
  executed: ['Measured by running it', 'Test results come from running pytest on the generated app. The review verdict rests on those results and static analysis.', 'testing'],
};

export function how(origins, table, run) {
  const edge = run.tests.filter(t => t.kind === 'llm-edge').length, contract = run.total - edge;
  const parts = [
    ['backend/app.py', [['Tables, fields and indexes', 'model'], ['Sample records', 'model'], ['Login, search, booking and admin routes', 'template'],
      ['Extra business-rule checks', 'model', run.skipped_steps.includes('business rules code') ? 'Skipped in this run: no answer passed the checker' : '']]],
    ['index.html', [['Name, tagline and wording', 'model'], ['Page layout and behaviour', 'template']]],
    ['tests/test_app.py', [[`${contract} tests of the API contract`, 'template'], [`${edge} edge-case tests with unusual inputs`, 'model']]],
    ['docs and README', [['Overview, features and user guide', 'model'], ['API reference and reports', 'template', 'Filled in from the real code and results']]],
    ['Results', [[`${run.passed} of ${run.total} tests passed`, 'executed'], [`Review score ${run.score} out of 100`, 'executed']]],
  ];
  origins.innerHTML = Object.entries(ORIGINS).map(([k, [t, d, i]]) =>
    `<button data-origin="${k}" aria-pressed="false"><span class="swatch ${k}">${icon(i, 15)}</span><span><b>${t}</b><span>${d}</span></span></button>`).join('');
  table.append(node(`<figure><figcaption>What went into <b>${esc(run.name)}</b>, one of the recorded runs</figcaption>
    <ul class="parts">${parts.map(([file, rows]) => `<li><span class="mono part-file">${esc(file)}</span><ul>${rows.map(([t, o, note]) =>
      `<li data-origin="${o}"><span class="bar ${o}"></span><span>${esc(t)}${note ? `<i>${esc(note)}</i>` : ''}</span><em>${{ model: 'Model', template: 'Template', executed: 'Measured' }[o]}</em></li>`).join('')}</ul></li>`).join('')}</ul></figure>`));
  const show = o => {
    $$('button', origins).forEach(b => b.setAttribute('aria-pressed', b.dataset.origin === o));
    table.dataset.only = o || '';
    $$('li[data-origin]', table).forEach(r => r.classList.toggle('off', !!o && r.dataset.origin !== o));
  };
  let pinned = '';
  origins.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { pinned = pinned === b.dataset.origin ? '' : b.dataset.origin; show(pinned); } });
  origins.addEventListener('pointerover', e => { const b = e.target.closest('button'); if (b && e.pointerType === 'mouse') show(b.dataset.origin); });
  origins.addEventListener('pointerleave', () => show(pinned));
}
