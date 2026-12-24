/** Every call to the local backend. Errors carry a sentence that can be shown to a beginner. */
export class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

async function request(path, { method = 'GET', body, timeout = 20000, as = 'json' } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(path, {
      method, signal: ctl.signal,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (res.ok) return as === 'text' ? await res.text() : await res.json();
  } catch (e) {
    throw new ApiError(e.name === 'AbortError'
      ? 'The AMSEA server took too long to answer. Try again in a moment.'
      : 'The AMSEA server is not answering. Check that the window running server.py is still open.');
  } finally {
    clearTimeout(timer);
  }
  let detail = '';
  try { const j = await res.json(); detail = Array.isArray(j.detail) ? j.detail[0]?.msg : j.detail; } catch { /* no JSON body */ }
  throw new ApiError(detail || `The server answered with an error (${res.status}).`, res.status);
}

const id = encodeURIComponent;
export const api = {
  info: (refresh = false) => request(`/api/info${refresh ? '?refresh=true' : ''}`, { timeout: 40000 }),
  saveSettings: body => request('/api/settings', { method: 'POST', body, timeout: 40000 }),
  testModel: (url, model, warm) => request('/api/llm/test', { method: 'POST', body: { url, model, warm }, timeout: warm ? 320000 : 30000 }),
  startRun: prompt => request('/api/runs', { method: 'POST', body: { prompt } }),
  sessionRuns: () => request('/api/runs'),
  runMemory: (run, key) => request(`/api/runs/${id(run)}/memory/${id(key)}`),
  eventsUrl: run => `/api/runs/${id(run)}/events`,
  eventsText: run => request(`/api/runs/${id(run)}/events`, { as: 'text' }),
  projects: () => request('/api/projects'),
  project: pid => request(`/api/projects/${id(pid)}`),
  files: pid => request(`/api/projects/${id(pid)}/files`),
  file: (pid, path) => request(`/api/projects/${id(pid)}/file?path=${id(path)}`, { as: 'text' }),
  downloadUrl: pid => `/api/projects/${id(pid)}/download`,
  previewUrl: pid => `/preview/${id(pid)}/`,
};
