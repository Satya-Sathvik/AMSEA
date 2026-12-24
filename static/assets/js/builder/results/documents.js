/** The documents agents leave in shared memory, and how each one is shown. Used by the live build and the results. */
import { requirements } from './requirements.js';
import { architecture } from './architecture.js';
import { plan } from './plan.js';
import { tests } from './tests.js';
import { review } from './review.js';

export const DOCUMENTS = {
  requirements: { title: 'Requirements', glyph: 'requirements', agent: 'requirements', render: requirements },
  architecture: { title: 'Architecture', glyph: 'architecture', agent: 'architecture', render: architecture },
  taskList: { title: 'Development plan', glyph: 'planning', agent: 'planning', render: plan },
  testArtifacts: { title: 'Test suite', glyph: 'testing', agent: 'testing', render: tests },
  testResults: { title: 'Test results', glyph: 'gauge', agent: 'testing', render: tests },
  review: { title: 'Code review', glyph: 'review', agent: 'review', render: review },
};
