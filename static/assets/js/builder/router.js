/** Hash routes: #/new, #/build/<id>, #/projects, #/project/<id>/<tab>, #/settings, #/docs/<section>. */
let onChange = () => {};
export const setNavigator = fn => { onChange = fn; };

export function go(hash, replace = false) {
  if (replace) { history.replaceState(null, '', hash); onChange(); } else if (location.hash === hash) onChange(); else location.hash = hash;
}
/* Addresses from the previous dashboard keep working: #<run id>/<tab> and #settings */
const OLD_TABS = { app: 'app', code: 'code', srs: 'requirements', arch: 'architecture', plan: 'plan', tests: 'tests', review: 'review', docs: 'docs', llm: 'trace', metrics: 'metrics' };

export function parse(hash) {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const q = Object.fromEntries(new URLSearchParams(query));
  if (!path || path === '/') return { redirect: '#/new' };
  if (!path.startsWith('/')) {
    const [id, tab] = path.split('/');
    if (id === 'settings') return { redirect: '#/settings' };
    return /^\d{8}-\d{6}-/.test(id) ? { redirect: `#/project/${id}${OLD_TABS[tab] ? `/${OLD_TABS[tab]}` : ''}` } : { redirect: '#/new' };
  }
  const [view, id = '', tab = ''] = path.slice(1).split('/').map(decodeURIComponent);
  return { view, id, tab, q };
}
