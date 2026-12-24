/** "Meet your engineering team": the pipeline as a selector, with each agent's job and a real artifact next to it. */
import { $, esc } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { AGENT, AGENTS, PHASES } from '../core/agents.js';
import { duration } from '../core/format.js';
import { PipelineRail } from '../components/graph.js';
import { artifacts } from './artifacts.js';

const ABOUT = {
  requirements: { purpose: 'Works out what you are asking for before anyone builds it.', input: 'Your idea, in plain language',
    does: ['Designs the main item, its fields and the main action', 'Writes functional and non-functional requirements', 'Records business rules, scope and assumptions'],
    output: 'A structured requirements document and a data model', place: 'First. Everything after it builds on this document.' },
  architecture: { purpose: 'Turns requirements into a design the other agents can follow.', input: 'The requirements document',
    does: ['Derives the database tables and API routes from the data model', 'Chooses which columns to index, and why', 'Lists security threats with a mitigation for each'],
    output: 'A database schema, an API contract and a threat model', place: 'Second. Coding and testing both work from its API contract.' },
  planning: { purpose: 'Breaks the design into work that can be tracked.', input: 'The requirements and the architecture',
    does: ['Groups the work into milestones', 'Estimates each task in hours', 'Links tasks to the requirements they deliver'],
    output: 'A milestone list with tasks and estimates', place: 'Third. When it finishes, coding and testing start together.' },
  codegen: { purpose: 'Assembles the running application.', input: 'The architecture’s contract, and test failures if there are any',
    does: ['Fills tested templates with the designed data model', 'Asks the model for sample data and extra validation rules', 'Checks model-written code in a sandbox before using it'],
    output: 'A FastAPI backend, a SQLite database and an HTML frontend', place: 'Fourth, alongside Testing. Failed tests come back here.' },
  testing: { purpose: 'Finds out whether the app really works.', input: 'The API contract first, then the finished code',
    does: ['Writes tests from the contract while the code is being written', 'Adds edge cases designed by the model', 'Runs everything with pytest and reports failures back'],
    output: 'A test file and a report of real results', place: 'Fifth, alongside Code Generation.' },
  review: { purpose: 'Reads the code with a critical eye.', input: 'The generated code and the test results',
    does: ['Runs static analysis for security and quality problems', 'Asks the model to review the code line by line', 'Decides the verdict from tests and analysis. The model’s comments are advisory.'],
    output: 'Findings by severity, a verdict and a score out of 100', place: 'Sixth. It waits for both build agents.' },
  documentation: { purpose: 'Explains the finished project to the next person.', input: 'Everything in shared memory',
    does: ['Writes the README, features and user guide', 'Generates the API reference from the real routes', 'Collects the requirements, test and review reports'],
    output: 'A README and seven project documents', place: 'Last. The project is ready to download when it finishes.' },
};

export function team(railHost, panel, data) {
  const run = data.runs.find(r => r.key === data.replay.key);
  const show = id => {
    rail.select(id);
    const a = AGENT[id], d = ABOUT[id], s = run.spans[id];
    panel.className = `agent-panel ${a.phase}`;
    panel.setAttribute('aria-label', a.name);
    panel.innerHTML = `<div class="ap-text">
        <header><span class="ap-icon">${icon(id, 24)}</span><div><h3>${a.name} Agent</h3><p>Agent ${a.n} of 7, ${PHASES[a.phase].title} phase</p></div></header>
        <p class="ap-purpose">${d.purpose}</p>
        <dl><div><dt>Input</dt><dd>${d.input}</dd></div>
          <div><dt>Responsibilities</dt><dd><ul>${d.does.map(x => `<li>${x}</li>`).join('')}</ul></dd></div>
          <div><dt>Output</dt><dd>${d.output}</dd></div>
          <div><dt>Position</dt><dd>${d.place}</dd></div></dl></div>
      <figure class="ap-artifact"><figcaption>Example from ${esc(run.name)}<span>${duration(s.end - s.start)} in this run</span></figcaption><div class="art">${artifacts[id](data.replay, false, run)}</div></figure>`;
  };
  const rail = new PipelineRail({ row: 66, head: 40, label: 'Agents', onSelect: show });
  rail.caption(a => a.idle);
  railHost.append(rail.el);
  // The workflow is complete in the diagram, so its connections are drawn in full.
  AGENTS.forEach(a => { rail.states[a.id] = 'done'; });
  rail.setRepair(true);
  show('requirements');
}
