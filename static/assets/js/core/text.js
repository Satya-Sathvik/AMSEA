/** Turning model output and generated files into safe HTML: highlighting, Markdown, partial JSON, redaction. */
import { esc } from './dom.js';
import { words } from './format.js';

/* ---------------------------------------------------------------- secrets
   Prompts and generated files are shown verbatim, so anything shaped like a credential is masked first. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, /\bhf_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[0-9A-Za-z_-]{30,}\b/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
];
const SECRET_PAIR = /((?:api[_-]?key|secret|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?)([^\s"',;]{8,})/gi;
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/gi;
const BEARER = /(\bBearer\s+)([A-Za-z0-9._~+/-]{16,}=*)/g;
export const MASK = '••••••••';
export function redact(text) {
  let t = String(text ?? '');
  for (const re of SECRETS) t = t.replace(re, MASK);
  return t.replace(SECRET_PAIR, `$1${MASK}`).replace(URL_LOGIN, `$1${MASK}$3`).replace(BEARER, `$1${MASK}`);
}

/* ---------------------------------------------------------------- syntax highlighting */
const PY = 'def|class|return|if|elif|else|for|while|in|not|and|or|import|from|as|with|try|except|finally|raise|None|True|False|is|lambda|yield|async|await|pass|global|nonlocal|assert|del|break|continue';
const JS = 'const|let|var|function|return|if|else|for|of|in|new|try|catch|finally|throw|async|await|null|true|false|typeof|this|class|export|import|from|default';
const STR = `(f?"(?:\\\\.|[^"\\\\\\n])*"|f?'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)`;
const NUM = '\\b(\\d+(?:\\.\\d+)?)\\b';
const RULES = {
  python: [['s', '("""[\\s\\S]*?(?:"""|$)|\'\'\'[\\s\\S]*?(?:\'\'\'|$))'], ['c', '(#[^\\n]*)'], ['s', STR], ['d', '(@[\\w.]+)'], ['k', `\\b(${PY})\\b`], ['n', NUM]],
  html: [['c', '(<!--[\\s\\S]*?(?:-->|$))'], ['c', '((?:^|\\s)\\/\\/[^\\n]*)'], ['s', STR], ['t', '(<\\/?[a-zA-Z][\\w-]*|\\/?>)'], ['k', `\\b(${JS})\\b`], ['n', NUM]],
  json: [['p', '("(?:\\\\.|[^"\\\\])*"(?=\\s*:))'], ['s', '("(?:\\\\.|[^"\\\\])*"?)'], ['k', '\\b(true|false|null)\\b'], ['n', '(-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)']],
  shell: [['c', '((?:^|\\s)#[^\\n]*)'], ['s', STR], ['k', '\\b(cd|python|pip|echo|exit|if|then|fi|call)\\b']],
};
const compiled = {};
export function language(path) {
  const ext = path.split('.').pop().toLowerCase();
  return { py: 'python', html: 'html', js: 'html', css: 'html', json: 'json', md: 'markdown', sh: 'shell', bat: 'shell' }[ext] || 'text';
}
/** Highlighted HTML with the same line breaks as the source, so it can be split into lines safely. */
export function highlight(src, lang) {
  const rules = RULES[lang];
  if (!rules) return esc(src);
  const re = compiled[lang] || (compiled[lang] = new RegExp(rules.map(r => r[1]).join('|'), 'gm'));
  re.lastIndex = 0;
  let out = '', at = 0, m;
  while ((m = re.exec(src))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out += esc(src.slice(at, m.index));
    const cls = rules[m.slice(1).findIndex(g => g !== undefined)][0];
    out += m[0].split('\n').map(part => `<span class="tok-${cls}">${esc(part)}</span>`).join('\n');
    at = re.lastIndex;
  }
  return out + esc(src.slice(at));
}

/* ---------------------------------------------------------------- Markdown (the subset AMSEA generates) */
function inline(src) {
  const codes = [];
  let s = src.replace(/`([^`]+)`/g, (_, c) => `\u0001${codes.push(c) - 1}\u0001`);
  s = esc(s)
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|#|\.?\/?[\w-]+[\w./#-]*)[^\s)]*)\)/g, (m, text, url) => (/^https?:\/\//.test(url)
      ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>` : text))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])[_*]([^_*\s][^_*]*)[_*](?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return s.replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${esc(codes[i])}</code>`);
}
export function markdown(src) {
  const lines = String(src ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const fence = l.match(/^\s*```+\s*([\w+-]*)/);
    if (fence) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      const lang = { py: 'python', python: 'python', json: 'json', html: 'html', js: 'html', javascript: 'html', bash: 'shell', sh: 'shell' }[fence[1]] || 'text';
      out.push(`<pre class="code"><code>${highlight(buf.join('\n'), lang)}</code></pre>`);
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)/);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|\s*$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
      const body = rows.filter(r => !/^\|[\s:|-]+\|?\s*$/.test(r));
      const head = cells(body[0] || '');
      const hasHead = head.some(Boolean) && rows.length > body.length;
      out.push(`<div class="table-wrap"><table>${hasHead ? `<thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.slice(hasHead || !head.some(Boolean) ? 1 : 0).map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s/.test(l)) {
      const tag = /^\s*\d/.test(l) ? 'ol' : 'ul', items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s/.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''))}</li>`);
      out.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }
    if (l.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`);
      continue;
    }
    if (l.trim()) {
      const buf = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\||>|\s*```|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) buf.push(lines[i++]);
      if (!buf.length) buf.push(lines[i++]);
      out.push(`<p>${inline(buf.join(' '))}</p>`);
      continue;
    }
    i++;
  }
  return out.join('');
}

/* ---------------------------------------------------------------- partial JSON
   Answers stream in token by token. Closing whatever is still open lets the page show them as fields while they grow. */
export function parsePartial(text) {
  const src = text.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, '');
  const start = src.search(/[[{]/);
  if (start < 0) return undefined;
  const s = src.slice(start);
  const stack = [];
  let inString = false, escaped = false;
  for (const c of s) {
    if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') stack.pop();
  }
  const close = [...stack].reverse().join('');
  let t = escaped ? s.slice(0, -1) : s;
  if (inString) t += '"';
  for (const attempt of [t, t.replace(/,\s*$/, ''), t.replace(/:\s*$/, ': null'), t.replace(/,?\s*"(?:\\.|[^"\\])*"\s*:?\s*$/, ''), t.replace(/,?\s*[\w.+-]+\s*$/, ''), t.replace(/,?\s*"(?:\\.|[^"\\])*"\s*:\s*[\w.+-]*\s*$/, '')]) {
    try { return JSON.parse(attempt + close); } catch { /* try the next repair */ }
  }
  return undefined;
}

const isScalar = v => v === null || typeof v !== 'object';
/** Text with line breaks keeps them (code inside a JSON answer), and a hex colour shows its colour. */
const scalar = v => (typeof v === 'string' && v.includes('\n') ? `<pre class="code">${highlight(v, 'python')}</pre>`
  : /^#[0-9a-f]{6}$/i.test(v) ? `<i class="swatch-dot" style="background:${v}"></i><span class="mono">${v}</span>` : v === true ? 'Yes' : v === false ? 'No' : esc(v));
/** JSON as readable fields. Everything is escaped; empty values are left out. */
export function tree(value, depth = 0) {
  if (isScalar(value)) return scalar(value);
  if (Array.isArray(value)) {
    if (!value.length) return '';
    const keys = [...new Set(value.flatMap(v => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : [])))];
    // Short uniform records read better as a table than as a stack of fields.
    if (keys.length > 1 && keys.length <= 4 && value.every(v => v && typeof v === 'object' && Object.values(v).every(isScalar))) {
      return `<div class="table-wrap"><table><thead><tr>${keys.map(k => `<th>${esc(words(k))}</th>`).join('')}</tr></thead><tbody>${value.map(v => `<tr>${keys.map(k => `<td>${v[k] == null ? '' : scalar(v[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    return `<ul>${value.map(v => (isScalar(v) ? `<li>${esc(v)}</li>` : `<li class="rec">${tree(v, depth + 1)}</li>`)).join('')}</ul>`;
  }
  return `<dl>${Object.entries(value).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `<div class="kv${isScalar(v) ? '' : ' block'}"><dt>${esc(words(k))}</dt><dd>${tree(v, depth + 1)}</dd></div>`).join('')}</dl>`;
}
export function prettyJson(text) {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}
