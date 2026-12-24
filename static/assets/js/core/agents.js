/** The seven agents, in pipeline order. Ids and dependencies mirror PIPELINE in amsea/orchestrator.py. */
export const PHASES = {
  setup: { title: 'Setup', note: 'One after another' },
  build: { title: 'Build', note: 'In parallel' },
  close: { title: 'Close', note: 'One after another' },
};

export const AGENTS = [
  { id: 'requirements', n: 1, phase: 'setup', name: 'Requirement Analysis', short: 'Requirements', idle: 'Turns the idea into requirements and a data model' },
  { id: 'architecture', n: 2, phase: 'setup', name: 'Architecture', short: 'Architecture', idle: 'Designs the database, API and threat model' },
  { id: 'planning', n: 3, phase: 'setup', name: 'Planning', short: 'Planning', idle: 'Breaks the work into milestones and tasks' },
  { id: 'codegen', n: 4, phase: 'build', name: 'Code Generation', short: 'Code', idle: 'Assembles the backend and frontend' },
  { id: 'testing', n: 5, phase: 'build', name: 'Testing', short: 'Testing', idle: 'Writes tests, then runs them on the code' },
  { id: 'review', n: 6, phase: 'close', name: 'Code Review', short: 'Review', idle: 'Checks the code and scores it out of 100' },
  { id: 'documentation', n: 7, phase: 'close', name: 'Documentation', short: 'Docs', idle: 'Writes the README and project documents' },
];

export const AGENT = Object.fromEntries(AGENTS.map(a => [a.id, a]));
export const agentName = id => (AGENT[id] ? AGENT[id].name : id === 'scheduler' ? 'Scheduler' : id === 'user' ? 'You' : id);
export const phaseOf = id => (AGENT[id] ? AGENT[id].phase : 'none');
