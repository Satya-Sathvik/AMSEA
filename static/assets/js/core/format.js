/** Human-readable numbers, times and dates. */
export function duration(seconds) {
  if (seconds == null || !isFinite(seconds)) return '';
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
  return s === 60 ? `${m + 1}m 0s` : `${m}m ${s}s`;
}
export const minutes = seconds => `${(seconds / 60).toFixed(1)} min`;
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds)), pad = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
export const timeOfDay = epoch => new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const dateTime = epoch => new Date(epoch * 1000).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const day = epoch => new Date(epoch * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
export const bytes = n => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
export const words = s => String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());
