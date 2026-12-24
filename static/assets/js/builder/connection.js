/** Turns an endpoint check into one of seven states with a next step. The backend reports the technical reason. */
const TROUBLE = {
  local: 'Ollama is not running on this computer. Start the Ollama app, or run “ollama serve” in a terminal.',
  remote: 'Nothing answers at this address. Check that the notebook is still running, and paste the address it printed last. It changes with every session.',
};

/** Checked before anything is sent: the server only understands http and https addresses. */
export function validUrl(text) {
  const t = text.trim();
  if (!t) return { empty: true };
  if (/\s/.test(t)) return { error: 'An address has no spaces.' };
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `${/trycloudflare\.com/.test(t) ? 'https' : 'http'}://${t}`;
  try {
    const u = new URL(full);
    if (!/^https?:$/.test(u.protocol)) return { error: 'The address must start with http:// or https://.' };
    if (!u.hostname || (!/[.:]/.test(u.hostname) && u.hostname !== 'localhost')) return { error: 'This does not look like a complete address.' };
    return { url: full.replace(/\/+$/, '') };
  } catch { return { error: 'This is not a valid address.' }; }
}

/**
 * @param {object} r     endpoint or test result: {model, models, error, latency_ms, version, gpu_percent, warmup_seconds}
 * @param {'local'|'remote'} side
 * @returns {{key: string, tone: string, title: string, text: string}}
 */
export function describe(r, side) {
  const e = r.error || '';
  if (/^unreachable/.test(e)) {
    if (/Timeout/.test(e)) return { key: 'timeout', tone: 'bad', title: 'Connection timed out', text: side === 'local' ? 'The address exists but did not answer in time. Restart Ollama and test again.' : 'The address did not answer in time. The notebook may still be starting, or its session has ended.' };
    if (/ConnectError/.test(e)) return { key: 'failed', tone: 'bad', title: 'Connection failed', text: TROUBLE[side] };
    return { key: 'failed', tone: 'bad', title: 'Connection failed', text: `Something answers at this address, but it is not Ollama. ${side === 'remote' ? 'A stopped Colab session does this too: run the notebook again and paste its new address.' : 'Check the address and the port. Ollama normally uses port 11434.'}` };
  }
  if (/no models installed/.test(e)) return { key: 'model', tone: 'warn', title: 'Model unavailable', text: `Ollama is running but has no model yet. ${side === 'local' ? 'Download one with “ollama pull qwen2.5-coder:1.5b”.' : 'Run the notebook’s download step again.'}` };
  if (/is not installed there/.test(e)) return { key: 'model', tone: 'warn', title: 'Model unavailable', text: `${(e.match(/'(.+?)'/) || [])[1] || 'The chosen model'} is not installed there. Choose another one or use Automatic.` };
  if (/failed to load/.test(e)) return { key: 'model', tone: 'warn', title: 'Model unavailable', text: 'The model is installed but could not be loaded. It may need more memory than is free. Try a smaller one.' };
  if (e) return { key: 'failed', tone: 'bad', title: 'Connection failed', text: e };
  const extra = [r.version && `Ollama ${r.version}`, r.latency_ms != null && `answers in ${r.latency_ms} ms`, r.gpu_percent != null && (r.gpu_percent ? `${r.gpu_percent}% on the GPU` : 'runs on the processor, without a GPU'), r.warmup_seconds != null && `loaded in ${r.warmup_seconds}s`].filter(Boolean);
  return { key: 'connected', tone: 'ok', title: 'Connected', text: `${r.model}${extra.length ? `. ${extra.join(', ')}.` : ''}` };
}
