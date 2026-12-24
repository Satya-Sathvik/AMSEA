/** Local setup steps, supported models and the team list. */
import { $, $$, esc } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { copyFrom } from '../components/ui.js';
import { MODELS } from '../data/examples.js';
import { SITE } from '../site-config.js';

const block = cmd => `<div class="cmd"><pre class="code">${esc(cmd)}</pre><button class="icon-btn" data-cmd="${esc(cmd)}" aria-label="Copy command">${icon('copy', 15)}</button></div>`;

export function install(steps, models, people) {
  const mac = /Mac|Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  steps.innerHTML = `
    <li><h3>Get the project</h3>${SITE.repoUrl ? block(`git clone ${SITE.repoUrl}`) : '<p>Copy the AMSEA folder to your computer. You need Python 3.10 or newer.</p>'}</li>
    <li><h3>Start it</h3>
      <div class="seg" role="group" aria-label="Operating system"><button data-os="win" aria-pressed="${!mac}">Windows</button><button data-os="unix" aria-pressed="${mac}">macOS and Linux</button></div>
      <div data-for="win" ${mac ? 'hidden' : ''}><p>Double-click <span class="mono">run.bat</span>, or run it from a terminal. The first start installs four Python packages, then your browser opens.</p>${block('run.bat')}</div>
      <div data-for="unix" ${mac ? '' : 'hidden'}><p>Run these in the project folder, then open <span class="mono">localhost:8000</span>.</p>${block('python3 -m venv .venv\nsource .venv/bin/activate\npip install -r requirements.txt\npython server.py')}</div></li>
    <li><h3>Connect a free model</h3><p>Pick one. You can switch at any time in Model settings.</p>
      <div class="choices">
        <div><h4>${icon('laptop', 16)}On this computer</h4><p>Install <a class="link" href="https://ollama.com" target="_blank" rel="noopener noreferrer">Ollama</a>, then download a model. The 1.5B model suits a laptop without a GPU. The recorded runs above took 8 to 10 minutes with it.</p>${block('ollama pull qwen2.5-coder:1.5b')}</div>
        <div><h4>${icon('cloud', 16)}On Google Colab</h4><p>Upload <span class="mono">${esc(SITE.notebook)}</span> to Colab, choose a T4 GPU and run every cell. Paste the address it prints into Model settings. The address changes with each session.</p></div>
      </div></li>`;
  steps.addEventListener('click', e => {
    const os = e.target.closest('[data-os]'), cmd = e.target.closest('[data-cmd]');
    if (cmd) copyFrom(cmd, cmd.dataset.cmd);
    if (os) {
      $$('[data-os]', steps).forEach(b => b.setAttribute('aria-pressed', b === os));
      $$('[data-for]', steps).forEach(d => { d.hidden = d.dataset.for !== os.dataset.os; });
    }
  });
  models.innerHTML = MODELS.map(([m, note]) => `<li><code>${esc(m)}</code>${note ? `<span>${esc(note)}</span>` : ''}</li>`).join('');
  people.innerHTML = SITE.team.map(n => `<li>${esc(n)}</li>`).join('');
}
