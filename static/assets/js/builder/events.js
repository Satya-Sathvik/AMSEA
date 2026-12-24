/** Backend events and errors in plain language. Nothing is added here: every sentence restates a received event. */
import { AGENT, agentName } from '../core/agents.js';
import { plural } from '../core/dom.js';

const STEPS = {
  'data model': 'Designing the data model', requirements: 'Writing the requirements', 'architecture design': 'Designing the architecture',
  'project plan': 'Planning the work', 'sample data': 'Writing sample data', 'business rules code': 'Writing the validation rules',
  'repair business rules': 'Repairing the validation rules', 'test design': 'Designing extra test cases', 'code review': 'Reviewing the code', documentation: 'Writing the documentation',
};
const NOUNS = { 'architecture design': 'architecture', 'project plan': 'plan', 'business rules code': 'validation rules', 'repair business rules': 'repaired rules', 'test design': 'test cases', 'code review': 'review comments' };
export const stepTitle = p => STEPS[p] || (p ? p[0].toUpperCase() + p.slice(1) : 'Working');
export const stepNoun = p => NOUNS[p] || p;

const SECTIONS = {
  requirements: 'Requirements document saved', architecture: 'Architecture saved', taskList: 'Development plan saved', codeArtifacts: 'Application code saved',
  testArtifacts: 'Test suite saved', testResults: 'Test results saved', review: 'Review saved', docs: 'Project documents saved',
};
export const sectionText = k => SECTIONS[k] || '';

/** Why an answer was refused, without the exception names. */
export function reason(raw = '') {
  let m;
  const r = raw.replace(/^(?:\w+(?:Error|Exception)): /, '');
  if (/token limit/.test(r)) return 'the answer was too long and was cut off';
  if ((m = r.match(/function raised (\w+): (.+?) for input/))) return `the code it wrote crashed (${m[2]})`;
  if (/copied the format illustration/.test(r)) return 'it copied the example instead of writing for this project';
  if (/^HTTP (\d+)/.test(r)) return `the model server answered with an error (${r.match(/^HTTP (\d+)/)[1]})`;
  if (/ConnectError|ConnectTimeout|refused|getaddrinfo/i.test(raw)) return 'the model could not be reached';
  if (/ReadTimeout|WriteTimeout|PoolTimeout/i.test(raw)) return 'the model stopped answering';
  if (/ReadError|RemoteProtocolError|closed/i.test(raw)) return 'the connection to the model broke off';
  if (/JSONDecodeError|Expecting|Extra data/i.test(raw)) return 'the answer was not valid JSON';
  if (/^'?\w+'?$/.test(r)) return `a required part was missing (${r.replace(/'/g, '')})`;
  return r.length > 160 ? r.slice(0, 157) + '…' : r;
}

/** One log line -> {text, kind, call?} or null when another event already says it. */
export function logText(msg, level) {
  let m;
  const kind = level === 'error' ? 'bad' : level === 'warn' ? 'warn' : 'info';
  if (/^wrote '.+' to shared memory$/.test(msg)) return null;
  if (/: accepted answer from /.test(msg)) return { text: `Accepted the model’s ${stepNoun(msg.split(':')[0])}`, kind: 'ok', call: 'accepted' };
  if ((m = msg.match(/^(.+?): attempt (\d+) rejected - (.*)$/s))) return { text: `${/HTTP \d|Connect|Timeout|ReadError|RemoteProtocol/.test(m[3]) ? `No answer for the ${stepNoun(m[1])}` : `Rejected the model’s ${stepNoun(m[1])}`}, attempt ${m[2]}: ${reason(m[3])}`, kind: 'warn', call: 'rejected', why: m[3] };
  if ((m = msg.match(/^(.+?): skipped \(no acceptable/))) return { text: `Left out the optional ${stepNoun(m[1])}: no answer passed the checks`, kind: 'warn' };
  if ((m = msg.match(/^(.+?): falling back to the offline engine \((.*)\)$/s))) return { text: `Used the offline engine for the ${stepNoun(m[1])}: ${reason(m[2])}`, kind: 'warn' };
  if ((m = msg.match(/retrieved reference design for '(\w+)'/))) return { text: `Found a reference design for this kind of app (${m[1]})`, kind };
  if ((m = msg.match(/^data model: (\w+)\((.*?)\)(?: \+ (\w+))?/))) return { text: `Data model: ${m[1]} with ${plural(m[2].split(',').length, 'field')}${m[3] ? `, and a ${m[3].toLowerCase()} action` : ''}`, kind };
  if ((m = msg.match(/^authored (\d+) unit \+ (\d+) integration/))) return { text: `Wrote ${m[1]} unit and ${m[2]} integration tests`, kind };
  if ((m = msg.match(/^added (\d+) LLM-designed/))) return { text: `Added ${plural(+m[1], 'edge-case test')} designed by the model`, kind };
  if (/^waiting for Code Generation/.test(msg)) return { text: 'Tests are written. Waiting for the code', kind };
  if (/^rendering backend/.test(msg)) return { text: 'Assembling the backend and frontend from the template', kind };
  if ((m = msg.match(/^self-check passed: compiles, all (\d+)/))) return { text: `Self-check passed: the code compiles and all ${m[1]} endpoints exist`, kind: 'ok' };
  if (/^notified Testing Agent/.test(msg)) return { text: 'Handed the code to Testing', kind };
  if ((m = msg.match(/^round (\d+): running pytest/))) return { text: `Round ${m[1]}: running the tests`, kind };
  if ((m = msg.match(/^round (\d+): (\d+) passed, (\d+) failed, (\d+) errors in ([\d.]+)s/))) {
    const [, round, passed, failed, errors, secs] = m.map(Number), bad = failed + errors, total = passed + bad;
    return { text: `Round ${round}: ${passed} of ${total} tests passed`, kind: bad ? 'bad' : 'ok', tests: { round, passed, bad, total, secs } };
  }
  if ((m = msg.match(/^reported (\d+) failure/))) return { text: `Returned ${plural(+m[1], 'failure')} to Code Generation`, kind: 'warn', repair: +m[1] };
  if ((m = msg.match(/^received (\d+) failing/))) return { text: `Received ${plural(+m[1], 'failing test')} from Testing`, kind: 'warn' };
  if (/^applied the LLM's repaired/.test(msg)) return { text: 'Applied the model’s fix and asked for another test run', kind };
  if ((m = msg.match(/^removing LLM business-rules code: (.*)/))) return { text: `Removed the model’s validation rules: ${reason(m[1])}`, kind: 'warn' };
  if (/^the Testing Agent stopped before/.test(msg)) return { text: 'Testing stopped before any test ran, so the code is untested', kind: 'warn' };
  if (/^all tests green/.test(msg)) return { text: 'All tests pass. Code accepted', kind: 'ok' };
  if (/failures are outside the LLM-written code/.test(msg)) return { text: 'The failures are not in the model’s code. Passing them to Code Review', kind: 'warn' };
  if ((m = msg.match(/^(\d+) test\(s\) still failing after (\d+)/))) return { text: `${plural(+m[1], 'test')} still failing after ${plural(+m[2], 'round')}. Passing them to Code Review`, kind: 'warn' };
  if ((m = msg.match(/^static analysis of (.+?): (\d+) finding/))) return { text: `Checked ${m[1]}: ${plural(+m[2], 'finding')}`, kind };
  if (/^code approved/.test(msg)) return { text: 'Code approved', kind: 'ok' };
  if ((m = msg.match(/^sample data: (\d+) records/))) return { text: `${plural(+m[1], 'sample record')} ready`, kind };
  if ((m = msg.match(/^wrote (\S+\.\w+)$/))) return { text: `Wrote ${m[1]}`, kind, quiet: true };
  if (/^No real LLM reachable/.test(msg)) return { text: 'No model could be reached', kind: 'bad' };
  return { text: msg[0].toUpperCase() + msg.slice(1), kind };
}

/** Agent summary lines use a middle dot between facts. */
export const summary = s => String(s || '').replace(/ · /g, ', ').replace(/\bLLM\b/g, 'model').replace(/(\d+) ([\w -]+?)\(s\)/g, (_, n, w) => plural(+n, w)).replace(/FRs? untraced/, 'requirements without a task');

/** Failure -> what happened and what to do about it. `settings` offers the settings page as the next step. */
export function explain(agent, raw = '') {
  const who = agentName(agent);
  let m;
  if ((m = raw.match(/dependency '(\w+)' failed/))) return { title: `${who} did not run`, text: `It needs the result of ${agentName(m[1])}, which did not finish.` };
  const inner = (raw.match(/no valid answer from a real LLM \(([\s\S]*)\)\. Start the Colab/) || [])[1] || raw;
  if (/no LLM endpoint configured/.test(inner)) return { title: 'No model is set up', text: 'AMSEA had no model address to call. Add one in Model settings, then start again.', settings: true };
  if (/unreachable|ConnectError|ConnectTimeout/.test(inner)) return { title: 'The model could not be reached', text: 'Check that Ollama is running on this computer, or that the Colab notebook is still open and its address is current.', settings: true };
  if (/ReadTimeout|ReadError|RemoteProtocolError|closed/i.test(inner)) return { title: 'The model stopped answering', text: `The connection broke while ${who} was waiting. Colab sessions end on their own after a while. Reconnect the model, then start again.`, settings: true };
  if (/not installed|no models installed/.test(inner)) return { title: 'The chosen model is not installed', text: 'Pick a model that is installed, or set the model to automatic.', settings: true };
  if (/HTTP \d+/.test(inner)) return { title: 'The model server reported an error', text: 'Often the model needs more memory than is free. Try a smaller model.', settings: true };
  if (/token limit/.test(inner)) return { title: 'The model’s answers were cut off', text: `${who} asked more than once and every answer was too long. A larger model usually stays on topic.`, settings: true };
  if (/no valid answer/.test(raw)) return { title: 'The model’s answers did not pass the checks', text: `${who} asked more than once and rejected each answer. The last reason: ${reason(inner)}. A larger model usually does better.`, settings: true };
  return { title: `${who} ran into an error`, text: reason(raw) || 'No reason was given.' };
}
export const phaseTitle = id => ({ setup: 'Setup', build: 'Build', close: 'Close' }[AGENT[id]?.phase] || '');
