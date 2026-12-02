"""Renders the generated application's single-page frontend (index.html).

Pure HTML/CSS/JS - no build step, no CDN - talking to the generated REST API.
All dynamic values are HTML-escaped before rendering (XSS-safe).
"""
from __future__ import annotations

import html
import json

TEMPLATE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__NAME__</title>
<style>
:root{--p:__PRIMARY__;--a:__ACCENT__;--bg:__BG__;--card:__CARD__;--fg:__FG__;--muted:__MUTED__;--line:__LINE__;--soft:__SOFT__}
*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}
button,input,select,textarea{font:inherit}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;padding:14px 28px;background:__HEADER_BG__;color:__HEADER_FG__;box-shadow:0 2px 12px rgba(0,0,0,.12);flex-wrap:wrap}
.logo{font-weight:800;font-size:24px;display:flex;gap:8px;align-items:center;margin-right:auto;cursor:pointer}
.logo b{color:__LOGO_ACCENT__}
.nav{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.btn{border:0;border-radius:999px;padding:9px 18px;font-weight:600;cursor:pointer;background:var(--p);color:#fff;transition:transform .1s,opacity .2s}
.btn:hover{opacity:.9}.btn:active{transform:scale(.97)}.btn:disabled{opacity:.45;cursor:not-allowed}
.btn.ghost{background:transparent;border:1.5px solid currentColor;color:inherit}
.btn.light{background:#fff;color:var(--p)}.btn.sm{padding:6px 12px;font-size:13px}.btn.danger{background:#dc2626}
.user{font-size:14px;opacity:.9}
main{max-width:1180px;margin:0 auto;padding:28px}
.hero{background:var(--soft);border-radius:18px;padding:36px 40px;margin-bottom:26px}
.hero h1{margin:0 0 8px;font-size:36px}.hero p{margin:0;color:var(--muted);font-size:17px}
.search{width:100%;padding:14px 22px;border-radius:999px;border:1.5px solid var(--line);background:var(--card);color:var(--fg);font-size:16px;outline:none}
.search:focus{border-color:var(--p)}
.chips{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 24px}
.chip{padding:8px 18px;border-radius:999px;border:1.5px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer;font-weight:600}
.chip.on{background:var(--p);border-color:var(--p);color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:22px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-3px);box-shadow:0 10px 24px rgba(0,0,0,.12)}
.banner{height:130px;display:grid;place-items:center;font-size:54px;background:__BANNER__}
.body{padding:16px 18px;display:flex;flex-direction:column;gap:6px;flex:1}
.body h3{margin:0;font-size:19px}.meta{color:var(--muted);font-size:14px}
.tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}.tag{font-size:12px;padding:3px 9px;border-radius:6px;background:var(--soft);color:var(--fg)}
.price{font-weight:800;color:var(--p);font-size:18px}
.row{display:flex;justify-content:space-between;align-items:center;margin-top:auto;padding-top:10px;gap:8px}
.empty{text-align:center;color:var(--muted);padding:50px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:12px;overflow:hidden}
th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;font-size:14px}th{background:var(--soft)}
.status{font-size:12px;font-weight:700;padding:3px 8px;border-radius:6px}.status.active{background:#dcfce7;color:#166534}.status.cancelled{background:#fee2e2;color:#991b1b}
dialog{border:0;border-radius:16px;padding:0;width:min(440px,92vw);background:var(--card);color:var(--fg);box-shadow:0 20px 60px rgba(0,0,0,.35)}
dialog::backdrop{background:rgba(0,0,0,.45)}
.dlg{padding:24px}.dlg h2{margin:0 0 14px}
.f{display:flex;flex-direction:column;gap:4px;margin-bottom:12px}.f label{font-size:13px;font-weight:600;color:var(--muted)}
.f input,.f textarea,.f select{padding:10px 12px;border-radius:10px;border:1.5px solid var(--line);background:var(--bg);color:var(--fg)}
.tabs{display:flex;gap:6px;margin-bottom:14px}.tabs button{flex:1}
.hint{font-size:12px;color:var(--muted);margin-top:8px;line-height:1.5}
#toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:12px 20px;border-radius:10px;opacity:0;transition:opacity .25s;pointer-events:none;z-index:50}
#toast.show{opacity:1}#toast.err{background:#b91c1c}
.stats{display:flex;gap:14px;margin-bottom:18px;flex-wrap:wrap}.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 20px}.stat b{display:block;font-size:24px}
@media(max-width:600px){main{padding:16px}.hero{padding:24px}.hero h1{font-size:26px}}
</style>
</head>
<body>
<header>
  <div class="logo" onclick="show('browse')"><span>__EMOJI__</span><span>__LOGO__</span></div>
  <nav class="nav" id="nav"></nav>
</header>
<main id="main"></main>

<dialog id="authDlg"><form class="dlg" method="dialog" onsubmit="return false">
  <h2 id="authTitle">Welcome</h2>
  <div class="tabs"><button type="button" class="btn sm" id="tLogin" onclick="authMode('login')">Log In</button><button type="button" class="btn sm ghost" id="tReg" onclick="authMode('register')">Sign Up</button></div>
  <div class="f" id="nameF" hidden><label>Name</label><input id="aName"></div>
  <div class="f"><label>Email</label><input id="aEmail" type="email" autocomplete="username"></div>
  <div class="f"><label>Password</label><input id="aPass" type="password" autocomplete="current-password"></div>
  <div class="row"><button type="button" class="btn ghost" onclick="authDlg.close()">Cancel</button><button class="btn" onclick="submitAuth()">Continue</button></div>
  <div class="hint">Demo user: <b>__DEMO_USER__</b> / __DEMO_UPASS__<br>Admin: <b>__DEMO_ADMIN__</b> / __DEMO_APASS__</div>
</form></dialog>

<dialog id="formDlg"><form class="dlg" method="dialog" onsubmit="return false"><h2 id="formTitle"></h2><div id="formBody"></div>
  <div class="row"><button type="button" class="btn ghost" onclick="formDlg.close()">Cancel</button><button class="btn" id="formOk">Save</button></div>
</form></dialog>
<div id="toast"></div>

<script>
const CFG = __CONFIG__;
const BASE = location.pathname.replace(/\/[^\/]*\.html$/, '').replace(/\/+$/, '');
const API = BASE + '/api';
const E = CFG.entity, T = CFG.tx;
const S = {token: localStorage.getItem(CFG.slug + '_token'), user: null, view: 'browse', q: '', cat: '', items: []};

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label = n => (E.fields.concat(T ? T.extra : []).find(f => f.name === n) || {label: n}).label;
const money = v => (v == null ? '' : '$' + Number(v).toFixed(2));
function toast(msg, err) { const t = document.getElementById('toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : ''); clearTimeout(t._h); t._h = setTimeout(() => t.className = '', 2600); }

async function api(path, opts = {}) {
  const headers = {'Content-Type': 'application/json'};
  if (S.token) headers.Authorization = 'Bearer ' + S.token;
  const res = await fetch(API + path, {...opts, headers});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(Array.isArray(d) ? d.map(x => (x.loc || []).slice(-1)[0] + ': ' + x.msg).join(', ') : (d || res.statusText));
  }
  return data;
}

function capText(n) {
  const unit = label(E.capacity).replace(/available/i, '').trim().toLowerCase();
  return esc(!unit || unit === 'stock' ? `${n} in stock` : `${n} ${unit} left`);
}
const canWrite = () => S.user && (CFG.writeRole === 'user' || S.user.is_admin);

function renderNav() {
  const n = [];
  n.push(`<button class="btn ghost sm" onclick="show('browse')">Browse</button>`);
  if (S.user && T) n.push(`<button class="btn ghost sm" onclick="show('mine')">My ${esc(T.label)}</button>`);
  if (canWrite()) n.push(`<button class="btn ghost sm" onclick="show('manage')">Manage</button>`);
  if (S.user) n.push(`<span class="user">👤 ${esc(S.user.email)}${S.user.is_admin ? ' (admin)' : ''}</span><button class="btn light sm" onclick="logout()">Logout</button>`);
  else n.push(`<button class="btn light sm" onclick="openAuth()">Sign Up / Log In</button>`);
  document.getElementById('nav').innerHTML = n.join('');
}

function show(v) { S.view = v; render(); }

async function render() {
  renderNav();
  const m = document.getElementById('main');
  try {
    if (S.view === 'mine') return renderMine(m);
    if (S.view === 'manage') return renderManage(m);
    return renderBrowse(m);
  } catch (e) { m.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function renderBrowse(m) {
  if (!document.getElementById('grid') || S.view !== m.dataset.view) {
    m.dataset.view = 'browse';
    m.innerHTML = `<section class="hero"><h1>${esc(CFG.hero)}</h1><p>${esc(CFG.tagline)}</p></section>
      <input class="search" id="q" placeholder="Search ${esc(E.label.toLowerCase())}..." value="${esc(S.q)}">
      <div class="chips" id="chips"></div><div class="grid" id="grid"></div>`;
    let tmr; document.getElementById('q').oninput = e => { clearTimeout(tmr); tmr = setTimeout(() => { S.q = e.target.value; loadGrid(); }, 200); };
    const cats = await api('/categories');
    document.getElementById('chips').innerHTML = ['', ...cats].map(c => `<button class="chip ${c === S.cat ? 'on' : ''}" data-c="${esc(c)}">${esc(c || 'All')}</button>`).join('');
    document.querySelectorAll('.chip').forEach(b => b.onclick = () => { S.cat = b.dataset.c; document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); loadGrid(); });
  }
  loadGrid();
}

async function loadGrid() {
  S.items = await api(`/${E.table}?q=${encodeURIComponent(S.q)}&category=${encodeURIComponent(S.cat)}`);
  const g = document.getElementById('grid');
  if (!S.items.length) { g.innerHTML = `<div class="empty">No ${esc(E.label.toLowerCase())} found.</div>`; return; }
  g.innerHTML = S.items.map(it => {
    const meta = E.meta.map(k => it[k] != null && it[k] !== '' ? esc(it[k]) : null).filter(Boolean).join(' • ');
    const cap = E.capacity ? it[E.capacity] : null;
    const action = T ? `<button class="btn sm" ${cap <= 0 ? 'disabled' : ''} onclick="startTx(${it.id})">${cap <= 0 ? 'Sold out' : esc(T.verb)}</button>`
      : (canWrite() ? `<button class="btn sm" onclick="editItem(${it.id})">Edit</button>` : '');
    return `<article class="card"><div class="banner">${esc(it.emoji || CFG.emoji)}</div><div class="body">
      <h3>${esc(it[E.title])}</h3>${meta ? `<div class="meta">${meta}</div>` : ''}
      <div class="tags"><span class="tag">${esc(it[E.category])}</span>${it.rating != null ? `<span class="tag">⭐ ${esc(Number(it.rating).toFixed(1))}</span>` : ''}${cap != null ? `<span class="tag">${capText(cap)}</span>` : ''}</div>
      <div class="row">${E.price ? `<span class="price">${money(it[E.price])}</span>` : '<span></span>'}${action}</div></div></article>`;
  }).join('');
}

function field(f, val) {
  const v = val ?? '';
  const type = {int: 'number', float: 'number', date: 'date'}[f.type] || 'text';
  const step = f.type === 'float' ? ' step="0.01" min="0"' : (f.type === 'int' ? ' step="1" min="0"' : '');
  const input = f.type === 'text' ? `<textarea id="fld_${f.name}" rows="3">${esc(v)}</textarea>`
    : `<input id="fld_${f.name}" type="${type}"${step} value="${esc(v)}" ${f.required ? 'required' : ''}>`;
  return `<div class="f"><label>${esc(f.label)}${f.required ? ' *' : ''}</label>${input}</div>`;
}
function collect(fields) {
  const o = {};
  for (const f of fields) {
    let v = document.getElementById('fld_' + f.name).value.trim();
    if (v === '' && !f.required) { o[f.name] = null; continue; }
    if (f.type === 'int') v = parseInt(v, 10); else if (f.type === 'float') v = parseFloat(v);
    o[f.name] = v;
  }
  return o;
}
function openForm(title, html, okText, onOk) {
  document.getElementById('formTitle').textContent = title;
  document.getElementById('formBody').innerHTML = html;
  const ok = document.getElementById('formOk'); ok.textContent = okText;
  ok.onclick = async () => { try { ok.disabled = true; await onOk(); formDlg.close(); } catch (e) { toast(e.message, true); } finally { ok.disabled = false; } };
  formDlg.showModal();
}

function startTx(id) {
  if (!S.user) { toast('Please log in first'); return openAuth(); }
  const it = S.items.find(x => x.id === id);
  const qty = {name: 'quantity', label: T.qty_label, type: 'int', required: true};
  const today = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  openForm(`${T.verb}: ${it[E.title]}`, field(qty, 1) + T.extra.map(f => field(f, f.type === 'date' ? today : '')).join('') +
    (E.price ? `<div class="hint">Unit price ${money(it[E.price])}</div>` : ''), 'Confirm', async () => {
    const body = {[T.fk]: id, ...collect([qty, ...T.extra])};
    const r = await api('/' + T.table, {method: 'POST', body: JSON.stringify(body)});
    toast(`${T.name} confirmed${E.price ? ' • total ' + money(r.total_price) : ''}`);
    loadGrid();
  });
}

async function renderMine(m) {
  m.dataset.view = 'mine';
  const all = S.user.is_admin ? '?all=true' : '';
  const rows = await api('/' + T.table + all);
  m.innerHTML = `<h1>${S.user.is_admin ? 'All' : 'My'} ${esc(T.label)}</h1>` + (rows.length ? `<table><tr><th>#</th><th>${esc(E.name)}</th><th>${esc(T.qty_label)}</th>${T.extra.map(f => `<th>${esc(f.label)}</th>`).join('')}${E.price ? '<th>Total</th>' : ''}${S.user.is_admin ? '<th>User</th>' : ''}<th>Status</th><th></th></tr>` +
    rows.map(r => `<tr><td>${r.id}</td><td>${esc(r.item_emoji || '')} ${esc(r.item_title)}</td><td>${r.quantity}</td>${T.extra.map(f => `<td>${esc(r[f.name])}</td>`).join('')}${E.price ? `<td>${money(r.total_price)}</td>` : ''}${S.user.is_admin ? `<td>${esc(r.user_email)}</td>` : ''}
      <td><span class="status ${esc(r.status)}">${esc(r.status)}</span></td><td>${r.status === 'active' ? `<button class="btn sm danger" onclick="cancelTx(${r.id})">Cancel</button>` : ''}</td></tr>`).join('') + '</table>'
    : `<div class="empty">Nothing here yet. Go browse and ${esc(T.verb.toLowerCase())}!</div>`);
}
async function cancelTx(id) {
  if (!confirm('Cancel this ' + T.name.toLowerCase() + '?')) return;
  try { await api(`/${T.table}/${id}`, {method: 'DELETE'}); toast('Cancelled'); render(); } catch (e) { toast(e.message, true); }
}

async function renderManage(m) {
  m.dataset.view = 'manage';
  const items = await api('/' + E.table);
  let stats = '';
  if (S.user.is_admin) { try { const s = await api('/stats'); stats = `<div class="stats">${Object.entries(s).map(([k, v]) => `<div class="stat"><b>${k === 'revenue' ? money(v) : esc(v)}</b>${esc(k.replace(/_/g, ' '))}</div>`).join('')}</div>`; } catch (e) {} }
  const cols = E.fields.filter(f => f.type !== 'text' && f.name !== 'emoji');
  m.innerHTML = `<div class="row" style="margin-bottom:16px"><h1 style="margin:0">Manage ${esc(E.label)}</h1><button class="btn" onclick="editItem()">+ Add ${esc(E.name)}</button></div>${stats}
    <table><tr><th>#</th>${cols.map(f => `<th>${esc(f.label)}</th>`).join('')}<th></th></tr>${items.map(it => `<tr><td>${esc(it.emoji || '')} ${it.id}</td>${cols.map(f => `<td>${esc(f.type === 'float' && f.name === E.price ? money(it[f.name]) : it[f.name])}</td>`).join('')}
    <td style="white-space:nowrap"><button class="btn sm" onclick="editItem(${it.id})">Edit</button> <button class="btn sm danger" onclick="delItem(${it.id})">Delete</button></td></tr>`).join('')}</table>`;
  S.items = items;
}
async function editItem(id) {
  const it = id ? (S.items.find(x => x.id === id) || await api(`/${E.table}/${id}`)) : {};
  openForm(id ? `Edit ${E.name}` : `New ${E.name}`, E.fields.map(f => field(f, it[f.name])).join(''), 'Save', async () => {
    const body = JSON.stringify(collect(E.fields));
    if (id) await api(`/${E.table}/${id}`, {method: 'PUT', body}); else await api('/' + E.table, {method: 'POST', body});
    toast('Saved'); render();
  });
}
async function delItem(id) {
  if (!confirm('Delete this ' + E.name.toLowerCase() + '?')) return;
  try { await api(`/${E.table}/${id}`, {method: 'DELETE'}); toast('Deleted'); render(); } catch (e) { toast(e.message, true); }
}

let mode = 'login';
function openAuth() { authMode('login'); authDlg.showModal(); }
function authMode(md) {
  mode = md; document.getElementById('nameF').hidden = md !== 'register';
  document.getElementById('authTitle').textContent = md === 'login' ? 'Welcome back' : 'Create account';
  document.getElementById('tLogin').className = 'btn sm' + (md === 'login' ? '' : ' ghost');
  document.getElementById('tReg').className = 'btn sm' + (md === 'register' ? '' : ' ghost');
}
async function submitAuth() {
  const body = {email: aEmail.value.trim(), password: aPass.value};
  if (mode === 'register') body.name = aName.value.trim() || body.email.split('@')[0];
  try {
    const r = await api('/auth/' + mode, {method: 'POST', body: JSON.stringify(body)});
    S.token = r.token; S.user = r.user; localStorage.setItem(CFG.slug + '_token', r.token);
    authDlg.close(); toast('Hi ' + r.user.name + '!'); render();
  } catch (e) { toast(e.message, true); }
}
async function logout() {
  try { await api('/auth/logout', {method: 'POST'}); } catch (e) {}
  S.token = null; S.user = null; localStorage.removeItem(CFG.slug + '_token'); show('browse');
}

(async () => {
  if (S.token) { try { S.user = await api('/auth/me'); } catch (e) { S.token = null; localStorage.removeItem(CFG.slug + '_token'); } }
  render();
})();
</script>
</body>
</html>
"""


def render_frontend(c: dict) -> str:
    th = c["theme"]
    dark = th.get("dark")
    p, a = th["primary"], th["accent"]
    pal = ({"BG": "#0f1117", "CARD": "#1b1f2a", "FG": "#f3f4f6", "MUTED": "#9ca3af",
            "LINE": "#2b3040", "SOFT": "#252a38", "HEADER_BG": "#151821", "HEADER_FG": "#fff",
            "LOGO_ACCENT": p}
           if dark else
           {"BG": "#f6f7fb", "CARD": "#ffffff", "FG": "#1f2937", "MUTED": "#6b7280",
            "LINE": "#e5e7eb", "SOFT": p + "1a", "HEADER_BG": f"linear-gradient(90deg,{p},{a})",
            "HEADER_FG": "#fff", "LOGO_ACCENT": "#fff"})
    name = c["app_name"]
    # Two-tone logo: split CamelCase name ("CineBook" -> Cine + Book)
    split = next((i for i in range(1, len(name)) if name[i].isupper()), None)
    logo = (f"<b>{html.escape(name[:split])}</b>{html.escape(name[split:])}" if dark and split
            else html.escape(name))
    cfg = {
        "slug": c["slug"], "name": name, "emoji": c["emoji"], "hero": c["hero"], "tagline": c["tagline"],
        "writeRole": c["write_role"],
        "entity": {k: c["entity"][k] for k in ("name", "table", "label", "title", "category", "price",
                                                "capacity", "meta", "fields")},
        "tx": ({k: c["transaction"][k] for k in ("name", "table", "label", "verb", "qty_label", "fk", "extra")}
               if c.get("transaction") else None),
    }
    out = TEMPLATE
    repl = {**pal, "PRIMARY": p, "ACCENT": a, "NAME": html.escape(name), "LOGO": logo,
            "EMOJI": html.escape(c["emoji"]),
            "BANNER": f"linear-gradient(135deg,{p},{a})" if dark else f"{p}22",
            "DEMO_USER": c["demo"]["user"]["email"], "DEMO_UPASS": c["demo"]["user"]["password"],
            "DEMO_ADMIN": c["demo"]["admin"]["email"], "DEMO_APASS": c["demo"]["admin"]["password"],
            # '<' becomes the JSON escape u003c (with a backslash), so LLM text can never close <script>
            "CONFIG": json.dumps(cfg, ensure_ascii=False).replace("<", chr(92) + "u003c")}
    for k, v in repl.items():
        out = out.replace(f"__{k}__", v)
    return out
