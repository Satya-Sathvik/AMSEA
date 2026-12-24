/** Generated project documents, rendered. */
import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { markdown, redact } from '../../core/text.js';
import { copyFrom, notice } from '../../components/ui.js';
import { missing, origin } from './parts.js';

const NAMES = { 'README.md': 'Read me', 'docs/API.md': 'API', 'docs/DEPLOYMENT.md': 'Deployment', 'docs/SRS.md': 'Requirements', 'docs/ARCHITECTURE.md': 'Architecture', 'docs/TEST_REPORT.md': 'Test report', 'docs/REVIEW.md': 'Code review', 'docs/PROJECT_REPORT.md': 'Project report' };

export function docs(ctx) {
  const files = ctx.data.docs?.files || [];
  if (!files.length) return missing('documents');
  const el = node(`<div class="dx"><nav class="dx-nav" aria-label="Documents">${files.map(f => `<button data-doc="${esc(f)}">${esc(NAMES[f] || f)}<small class="mono">${esc(f)}</small></button>`).join('')}</nav>
    <section class="dx-main"><div class="dx-bar"><span class="mono truncate"></span>${ctx.data.docs.llm_sections ? origin(ctx, 'documentation').replace('Written by the model', 'Partly written by the model') : ''}<button class="btn btn-sm btn-ghost" data-copy>${icon('copy', 14)}Copy</button><button class="btn btn-sm btn-ghost" data-save>${icon('download', 14)}Download</button></div><article class="md dx-page"></article></section></div>`);
  const art = $('.dx-page', el);
  let text = '', path = '';
  async function open(f) {
    path = ctx.memo.doc = f; text = '';
    $$('.dx-nav button', el).forEach(b => (b.dataset.doc === f ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
    $('.dx-bar .mono', el).textContent = f;
    art.innerHTML = '<div class="skeleton" style="height:26px;width:40%"></div><div class="skeleton" style="height:14px;width:90%"></div><div class="skeleton" style="height:14px;width:75%"></div>';
    try { const t = redact(await api.file(ctx.id, f)); if (path === f) { text = t; art.innerHTML = markdown(t); $('.dx-main', el).scrollTop = 0; } } catch (e) { if (path === f) art.innerHTML = notice('bad', esc(e.message)); }
  }
  el.addEventListener('click', e => {
    const d = e.target.closest('[data-doc]');
    if (d) open(d.dataset.doc);
    else if (e.target.closest('[data-copy]')) copyFrom(e.target.closest('[data-copy]'), () => text);
    else if (e.target.closest('[data-save]') && text) {
      const a = node('<a></a>'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); a.download = path.split('/').pop(); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });
  open(files.includes(ctx.memo.doc) ? ctx.memo.doc : files[0]);
  return el;
}
