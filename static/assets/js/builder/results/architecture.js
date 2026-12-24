import { $, $$, esc, node } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { api } from '../../core/api.js';
import { TAG, grid, list, missing, origin, page, seg, sect } from './parts.js';

export function architecture(ctx) {
  const a = ctx.data.architecture;
  if (!a) return missing('architecture');
  const el = page(`
    <p class="rlead">${esc(a.rationale || a.style)}</p>
    ${sect('System', system(a), { tag: TAG.template, note: 'What the generated project really runs on.' })}
    ${sect('Database', '<div class="er-host"></div>', { tag: TAG.template, note: `${a.database.tables.length} tables. The fields of <code>${esc(a.contract?.entity?.table || a.database.tables[2]?.name || '')}</code> come from the data model.` })}
    ${sect('Indexes', grid(['Table', 'Column', 'Reason'], (a.database.indexes || []).map(i => [`<code>${esc(i.table)}</code>`, `<code>${esc(i.column)}</code>`, esc(i.reason)])), { tag: origin(ctx, 'architecture design') })}
    ${sect('API', '<div class="api-host"></div>', { tag: TAG.template, side: ctx.data.codeArtifacts && !ctx.compact ? `<a class="btn btn-sm" href="${api.previewUrl(ctx.id)}docs" target="_blank" rel="noopener">${icon('external', 14)}Try the API</a>` : '' })}
    ${sect('Threat model', grid(['Threat', 'Suggested protection'], (a.threats || []).map(t => [`<b>${esc(t.threat)}</b>`, esc(t.mitigation)])), { tag: origin(ctx, 'architecture design'), note: 'The model’s own analysis. The controls that are built in are listed below.' })}
    ${sect('Security controls', list(a.security), { tag: TAG.template })}
    ${sect('Components as described by the model', grid(['Component', 'Technology', 'Responsibility'], (a.components || []).map(c => [`<b>${esc(c.name)}</b>`, esc(c.tech), esc(c.responsibility)])), { tag: origin(ctx, 'architecture design'), note: 'A small model may name libraries the project does not use. The System section above is the reference.' })}
    ${sect('Growing further', list(a.scalability), { tag: origin(ctx, 'architecture design') })}`, ctx);
  $('.er-host', el).append(diagram(a.database));
  explorer($('.api-host', el), a.api);
  return el;
}

const system = a => {
  const s = a.tech_stack || {}, box = (glyph, name, tech, detail) => `<div class="sys-box">${icon(glyph, 18)}<b>${name}</b><span>${esc(tech || '')}</span><small>${esc(detail)}</small></div>`;
  return `<div class="sys">${box('app', 'Web page', s.frontend, 'index.html')}<div class="sys-link"><span>JSON over HTTP</span></div>${box('codegen', 'API', s.backend, `${a.api.length} endpoints`)}<div class="sys-link"><span>SQL</span></div>${box('database', 'Database', s.database, `${a.database.tables.length} tables`)}</div>
    <p class="hint">Served by ${esc(s.server || 'uvicorn')}. Tested with ${esc(s.testing || 'pytest')}.</p>`;
};

/** Tables with their foreign keys drawn as lines. Tables that hold keys sit between the tables they point to. */
const W = 226, GAP = 74, ROW = 27, HEAD = 40, VGAP = 28;
function diagram(db) {
  const rel = db.relations || [], child = new Set(rel.map(r => r[0]));
  const parents = db.tables.filter(t => !child.has(t.name)), kids = db.tables.filter(t => child.has(t.name));
  const cols = [parents.slice(0, 1), kids, parents.slice(1)].filter(c => c.length), h = t => HEAD + t.columns.length * ROW + 8;
  const total = c => c.reduce((n, t) => n + h(t) + VGAP, -VGAP), H = Math.max(...cols.map(total)), at = {};
  cols.forEach((c, i) => { let y = (H - total(c)) / 2; c.forEach(t => { at[t.name] = { x: i * (W + GAP), y, i }; y += h(t) + VGAP; }); });
  const rowY = (t, col) => { const T = db.tables.find(x => x.name === t), i = Math.max(0, T.columns.findIndex(c => c[0] === col)); return at[t].y + HEAD + i * ROW + ROW / 2; };
  const lines = rel.map(([from, to]) => {
    const T = db.tables.find(t => t.name === from), fk = T.columns.find(c => new RegExp(`FK -> ${to}\\.`).test(c[2] || '')) || T.columns[0];
    const right = at[to].x > at[from].x, x1 = at[from].x + (right ? W : 0), x2 = at[to].x + (right ? 0 : W), y1 = rowY(from, fk[0]), y2 = rowY(to, 'id'), m = (x1 + x2) / 2, d = right ? 1 : -1;
    return `<g data-rel="${esc(from)} ${esc(to)}"><path d="M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2 - d * 6} ${y2}"/><path d="M${x1} ${y1 - 5} l${d * 9} 5 l${-d * 9} 5"/><path d="M${x2 - d * 6} ${y2 - 5} v10"/></g>`;
  }).join('');
  const width = cols.length * W + (cols.length - 1) * GAP;
  const el = node(`<div class="er" tabindex="0" role="group" aria-label="Database diagram"><div class="er-in" style="width:${width}px;height:${H}px"><svg width="${width}" height="${H}" aria-hidden="true">${lines}</svg>
    ${db.tables.map(t => `<div class="er-table" data-table="${esc(t.name)}" style="left:${at[t.name].x}px;top:${at[t.name].y}px;width:${W}px"><h3 title="${esc(t.purpose)}">${esc(t.name)}</h3><ul>${t.columns.map(([c, ty, n]) => `<li title="${esc(n || '')}">${/PK/.test(n || '') ? icon('key', 12) : /FK/.test(n || '') ? icon('link', 12) : '<i></i>'}<span>${esc(c)}</span><small>${esc(ty.toLowerCase())}</small></li>`).join('')}</ul></div>`).join('')}</div>
    <p class="sr-only">${rel.map(([x, y, k]) => `${x} to ${y}: ${k}.`).join(' ')}</p></div>`);
  $$('.er-table', el).forEach(t => {
    const lit = on => $$('g', el).forEach(g => g.classList.toggle('on', on && g.dataset.rel.split(' ').includes(t.dataset.table)));
    t.addEventListener('pointerenter', () => lit(true)); t.addEventListener('pointerleave', () => lit(false));
  });
  return el;
}

function explorer(host, all) {
  let who = 'all';
  const groups = [...new Set(all.map(e => e.path.split('/')[2]))];
  const access = [['all', 'All'], ...[...new Set(all.map(e => e.auth))].map(x => [x, x])];
  const draw = () => {
    host.innerHTML = seg('Access', access, who) + groups.map(g => {
      const rows = all.filter(e => e.path.split('/')[2] === g && (who === 'all' || e.auth === who));
      return rows.length ? `<div class="api-group"><h3 class="mono">/${esc(g)}</h3><ul>${rows.map(e => `<li><span class="method ${esc(e.method)}">${esc(e.method)}</span><code>${esc(e.path)}</code><span class="api-what">${esc(e.description)}</span><span class="api-who">${esc(e.auth)}</span></li>`).join('')}</ul></div>` : '';
    }).join('');
  };
  host.addEventListener('click', e => { const b = e.target.closest('[data-filter]'); if (b) { who = b.dataset.filter; draw(); $(`[data-filter="${CSS.escape(who)}"]`, host).focus(); } });
  draw();
}
