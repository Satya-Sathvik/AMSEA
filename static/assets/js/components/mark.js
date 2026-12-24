/**
 * The AMSEA mark: an "A" built from seven strokes, one per agent.
 * Left leg = the three setup agents, crossbar = the two parallel build agents, right leg = the two closing agents.
 * Because each stroke belongs to an agent, the same mark doubles as a compact run status.
 */
const K = 0.4, W = 5.4, TOP = 3.5;
const innerL = y => 15.45 - (y - TOP) * K;         // inner edge of the left leg at height y
const innerR = y => 16.55 + (y - TOP) * K;
const r = v => Math.round(v * 100) / 100;
const quad = (a, b, c, d) => [a, b, c, d].map(p => p.map(r).join(',')).join(' ');
const leftLeg = (y1, y2) => quad([innerL(y1) - W, y1], [innerL(y1), y1], [innerL(y2), y2], [innerL(y2) - W, y2]);
const rightLeg = (y1, y2) => quad([innerR(y1), y1], [innerR(y1) + W, y1], [innerR(y2) + W, y2], [innerR(y2), y2]);
const bar = (y1, y2, g = 1.25) => quad([innerL(y1) + g, y1], [innerR(y1) - g, y1], [innerR(y2) - g, y2], [innerL(y2) + g, y2]);

/** Drawn bottom-left, up, across, then down: the order the agents work in. */
export const STROKES = {
  requirements: leftLeg(21.1, 28.5), architecture: leftLeg(12.3, 19.7), planning: leftLeg(3.5, 10.9),
  codegen: bar(14.6, 17.8), testing: bar(19.4, 22.6),
  review: rightLeg(3.5, 15.3), documentation: rightLeg(16.7, 28.5),
};
const PHASE = { requirements: 'setup', architecture: 'setup', planning: 'setup', codegen: 'build', testing: 'build', review: 'close', documentation: 'close' };

/**
 * @param {{size?: number, states?: Object<string,string>, cls?: string, label?: string}} o
 *   states: agent id -> waiting | running | done | failed | skipped. Omit it for the plain logo.
 */
export function mark({ size = 24, states = null, cls = '', label = '' } = {}) {
  const strokes = Object.entries(STROKES).map(([id, pts], i) =>
    `<polygon class="stroke ${PHASE[id]}" style="--i:${i}"${states ? ` data-state="${states[id] || 'waiting'}"` : ''} points="${pts}"/>`).join('');
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg class="mark ${states ? 'mark-status' : ''} ${cls}" width="${size}" height="${size}" viewBox="0 0 32 32" ${a11y}>${strokes}</svg>`;
}

export const wordmark = (size = 22) => `<span class="wordmark">${mark({ size })}<span>AMSEA</span></span>`;
