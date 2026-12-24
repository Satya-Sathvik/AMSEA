/** Model connection shared by every view. One source for the sidebar, top bar, composer and settings. */
import { api } from '../core/api.js';

export const app = { info: null, status: null, settings: null, error: '', checked: 0 };
const subs = new Set();
/** Calls `fn` now and after every change. Returns the unsubscribe function. */
export const onApp = fn => { subs.add(fn); fn(app); return () => subs.delete(fn); };
const emit = () => subs.forEach(fn => fn(app));

let pending = null;
export function refreshInfo(force = false) {
  if (pending) return pending;
  pending = api.info(force)
    .then(i => Object.assign(app, { info: i, status: i.llm_status, settings: i.settings, error: '' }))
    .catch(e => { app.error = e.message; })
    .then(() => { app.checked = Date.now(); pending = null; emit(); return app; });
  return pending;
}
export async function saveSettings(patch) {
  const r = await api.saveSettings(patch);
  Object.assign(app, { settings: r.settings, status: r.llm_status, error: '', checked: Date.now() });
  emit();
  return r;
}

/** What the current connection means for the person using it. */
export function readiness(a = app) {
  if (a.error) return { key: 'server', dot: 'bad', canStart: false, label: 'Server not answering', where: '' };
  if (!a.status) return { key: 'checking', dot: 'busy', canStart: false, label: 'Checking for a model', where: '' };
  const s = a.status;
  if (s.mode === 'off') return { key: 'offline', dot: '', canStart: true, label: 'Offline engine', where: 'AI switched off' };
  if (s.available) return { key: 'ready', dot: 'ok', canStart: true, label: s.model, where: s.where, kind: s.kind };
  if (s.mode === 'auto') return { key: 'fallback', dot: 'warn', canStart: true, label: 'Offline engine', where: 'No model connected' };
  return { key: 'none', dot: 'bad', canStart: false, label: 'No model connected', where: '' };
}
export const shortWhere = w => ({ 'Colab GPU': 'Google Colab', 'this computer': 'This computer', 'remote server': 'Remote server' }[w] || w || '');
/** "qwen2.5-coder:1.5b · this computer" as stored with a run -> its two parts. */
export function splitModel(text = '') {
  const [model, where] = text.split(' · ');
  if (/^offline/i.test(model)) return { model: 'Offline engine', where: 'No AI used' };
  if (/^no llm/i.test(model) || !model) return { model: 'No model', where: '' };
  return { model, where: shortWhere(where) };
}
