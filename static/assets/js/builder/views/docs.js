/** Built-in guide. Static text, so it opens even when the server or the model is down. */
import { $, $$, esc, node } from '../../core/dom.js';
import { markdown } from '../../core/text.js';
import { AGENTS } from '../../core/agents.js';
import { MODELS } from '../../data/examples.js';
import { SITE } from '../../site-config.js';

const SECTIONS = [
  ['start', 'Your first build', `
1. Connect a model in Model settings. One on this computer is enough.
2. Open New project and describe the application in a sentence or two. Name the thing it manages and what people do with it, for example books that members borrow.
3. Press Start Building and follow the agents in Live build. You can leave the page or reload it. The build runs in the AMSEA server, not in the browser.
4. When it is done, open the application, read the test results and download the project as a ZIP file.

A build with the 1.5B model on a laptop without a GPU took 8 to 10 minutes in the recorded runs. Keep the window that runs \`server.py\` open the whole time.`],
  ['agents', 'The seven agents', `
| Agent | Phase | What it does |
|---|---|---|
${AGENTS.map(a => `| ${a.name} | ${{ setup: 'Setup', build: 'Build', close: 'Close' }[a.phase]} | ${a.idle} |`).join('\n')}

Each agent waits for the results it needs. Code Generation and Testing both start as soon as the plan exists. If tests fail, Testing sends the failures back to Code Generation, which repairs its code. This happens for at most three rounds. What still fails is passed on to Code Review.`],
  ['origin', 'What the model writes', `
AMSEA does not let a small model write a whole application. The results are marked so you can tell the parts apart.

- **Written by the model:** requirements, data model, database indexes, plan, sample data, extra test inputs, review comments and most of the documentation. It also tries to write one validation function, which is left out if it does not pass the checks.
- **From the template:** login, database access, forms, pages, the main action and the standard tests.
- **Measured:** test results and static analysis of the generated code.

A small model can still write something wrong or off topic in the documents. Read them as a draft.`],
  ['apps', 'What a generated app contains', `
Every app is a FastAPI backend with a SQLite database and one HTML page with CSS and JavaScript. It has accounts with a customer and an admin role, one main kind of item, search and a category filter.

If the idea calls for it, there is one main action with a limited quantity, such as booking seats or borrowing copies. An app with several kinds of items or several workflows is beyond what AMSEA builds today. Payments, email and file uploads are not included.

The ZIP file runs without AMSEA. Unpack it and start \`run.bat\` on Windows or \`run.sh\` on macOS and Linux. Change the demo passwords before anyone else uses the app.`],
  ['local', 'Run the model on this computer', `
1. Install [Ollama](https://ollama.com/download) and start it.
2. Download a model in a terminal: \`ollama pull qwen2.5-coder:1.5b\`
3. Open Model settings and press Test Connection under This computer.`],
  ['colab', 'Run the model on Google Colab', `
1. Upload \`${SITE.notebook}\` to Google Colab.
2. Choose a T4 GPU as the runtime type and run all cells. The first run downloads the model and takes a few minutes.
3. Copy the address that ends in \`trycloudflare.com\` into Model settings, test it and save.

A free session ends after a while without activity, and Colab does not always have a GPU available. Every session has a new address. Anyone who has the address can use the model while the session runs.`],
  ['models', 'Supported models', `
AMSEA works with any chat model that Ollama can run. On Automatic it takes the first model from this list that is installed.

| Model | Note |
|---|---|
${MODELS.map(([m, n]) => `| \`${m}\` | ${n} |`).join('\n')}

To use another one, download it with \`ollama pull\` and choose it in Model settings.`],
  ['trouble', 'When something goes wrong', `
**No model is connected.** Open Model settings. The state under each option says what is missing.

**The build stopped early.** Open it in Live build. The failed agent explains the reason, and the original message is underneath. Documents finished before the stop can still be read.

**The answers are rejected again and again.** Small models often lose track of a task. A larger model helps most.

**The page says it is reconnecting.** The browser lost the AMSEA server. If the server window is still open, the page catches up by itself. If the server was closed, the unfinished build cannot be continued, and you need to start it again.

**The application shows an error now and then.** Reload it. If that keeps happening, run the downloaded project on its own and look at its terminal.`],
  ['files', 'Where your projects are', `
Every build is a folder in \`workspace\`, named after its date and time. It holds the generated project in \`app\`, all documents and results in \`memory.json\`, and the recorded events in \`run.json\`. Nothing is uploaded, except the prompts sent to your own Colab session if you use one.`],
];

export function mount(host, route, { setTop }) {
  setTop([['Documentation']]);
  const el = node(`<div class="guide"><nav class="guide-nav" aria-label="Documentation"><ul>${SECTIONS.map(([id, t]) => `<li><a href="#/docs/${id}">${esc(t)}</a></li>`).join('')}</ul></nav>
    <article class="guide-body"><h1>Documentation</h1>${SECTIONS.map(([id, t, md]) => `<section id="doc-${id}"><h2 tabindex="-1">${esc(t)}</h2><div class="md">${markdown(md)}</div></section>`).join('')}</article></div>`);
  host.append(el);
  const show = id => { const s = id && $(`#doc-${CSS.escape(id)}`, el); if (s) { s.scrollIntoView({ block: 'start' }); $('h2', s).focus({ preventScroll: true }); } };
  const mark = id => $$('.guide-nav a', el).forEach(a => (a.hash === `#/docs/${id}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  const seen = new IntersectionObserver(es => { const e = es.filter(x => x.isIntersecting)[0]; if (e) mark(e.target.id.slice(4)); }, { root: host, rootMargin: '-10% 0px -70% 0px' });
  $$('section', el).forEach(s => seen.observe(s));
  mark(route.id || SECTIONS[0][0]);
  requestAnimationFrame(() => show(route.id));
  return { update(r) { show(r.id); return true; }, destroy() { seen.disconnect(); } };
}
