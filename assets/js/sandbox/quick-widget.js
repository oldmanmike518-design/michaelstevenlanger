/* On-demand Quick simulation widget for the Homepage Agent Sandbox feature.
   Uses the exact same deterministic rules, evaluator, diagram, and URL state
   encoder as /sandbox/, keeping comparison & export tools deferred. */

import { getScenario, executeRun } from './engine.js';
import { renderSequenceDiagram } from './diagram.js';
import { buildSandboxHref } from './link-state.js';
import { recordMetric } from './metrics.js';

const scenario = getScenario('duplicate');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function mountQuickPreview(mount, options = {}) {
  const fullLink = options.fullLink || null;
  recordMetric('sandbox_launch', { surface: 'home_preview', scenario: 'duplicate' });

  const state = {
    configA: { ...scenario.defaultA },
    configB: { ...scenario.defaultB },
    revealed: false,
    prediction: null,
    selectedRun: 'A',
    at: 'replay',
  };

  const announcer = el('p', 'sr-only', '');
  announcer.setAttribute('role', 'status');
  announcer.setAttribute('aria-live', 'polite');

  function handoffHref(override = {}) {
    const view = override.view || (state.revealed ? 'compare' : 'quick');
    const run = override.run || (state.revealed && view === 'compare' ? 'B' : state.selectedRun);
    const at = override.at || (state.revealed ? 'after-replay' : 'replay');
    const revealed = override.revealed !== undefined ? override.revealed : state.revealed;
    return buildSandboxHref({
      v: 1,
      scenario: 'duplicate',
      rules: 1,
      a: state.configA.rule,
      ar: state.configA.replay,
      b: state.configB.rule,
      br: state.configB.replay,
      view,
      run,
      at,
      revealed,
    });
  }

  function updateFullLink() {
    if (!fullLink) return;
    fullLink.href = handoffHref({
      view: state.revealed ? 'quick' : 'quick',
      run: state.selectedRun,
      at: state.at,
      revealed: state.revealed,
    });
  }

  function render() {
    clear(mount);
    mount.appendChild(announcer);

    const traceA = executeRun('duplicate', state.configA, 'A', { complete: true });
    const expA = scenario.explainRun(traceA);

    const grid = el('div', 'sb-home-quick-grid');

    // Left: Diagram card (zero spoiler before reveal!)
    const leftCol = el('div', 'sb-run-card');
    const head = el('div', 'sb-run-card-head');
    const ident = el('div', 'sb-run-ident');
    const badgeA = el('span', 'sb-run-letter', 'A');
    badgeA.setAttribute('data-run', 'A');
    ident.appendChild(badgeA);
    ident.appendChild(el('span', 'sb-run-rule-name', 'Reply every time'));
    head.appendChild(ident);
    head.appendChild(el('span', 'sb-run-replay-tag', 'Replay on'));
    leftCol.appendChild(head);

    const diagBox = el('div', 'sb-diagram-box');
    renderSequenceDiagram(diagBox, {
      trace: traceA,
      checkpoints: scenario.checkpoints,
      maxCheckpointIndex: state.revealed ? 3 : 2,
      activeCheckpointIndex: state.revealed ? 3 : 2,
      diffCheckpointIndex: -1,
      pausedForPrediction: !state.revealed,
      animateStepIndex: state.revealed ? 3 : 2,
    });
    leftCol.appendChild(diagBox);

    if (state.revealed) {
      const strip = el('div', 'sb-verdict-strip');
      const vBadge = el('span', 'sb-verdict-badge', `✕ ${expA.verdictLabel}`);
      vBadge.setAttribute('data-tone', expA.tone);
      strip.appendChild(vBadge);
      const vCopy = el('div', 'sb-verdict-copy');
      vCopy.appendChild(el('span', 'sb-verdict-counts', expA.countsLabel));
      vCopy.appendChild(el('span', 'sb-verdict-reason', expA.summary));
      strip.appendChild(vCopy);
      leftCol.appendChild(strip);
    }

    grid.appendChild(leftCol);

    // Right: Prediction gate (pre-reveal) OR Result + Compare CTA (post-reveal)
    const rightCol = el('div', '');

    if (!state.revealed) {
      const box = el('div', 'sb-predict-box');
      box.appendChild(el('p', 'sb-predict-prompt', 'Will this agent pass the check?'));

      const choices = el('div', 'sb-predict-choices');
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', 'Predict the verdict');
      [
        ['PASS', 'Pass'],
        ['FAIL', 'Fail'],
        ['NOT_OBSERVED', 'Not observed'],
      ].forEach(([val, lbl]) => {
        const b = el('button', 'sb-predict-btn', lbl);
        b.type = 'button';
        b.setAttribute('data-home-predict', val);
        b.setAttribute('aria-pressed', state.prediction === val ? 'true' : 'false');
        b.addEventListener('click', () => {
          state.prediction = val;
          render();
        });
        choices.appendChild(b);
      });
      box.appendChild(choices);

      const acts = el('div', 'sb-predict-actions');
      const runBtn = el('button', 'btn btn-primary', 'Reveal response');
      runBtn.type = 'button';
      runBtn.id = 'home-quick-reveal';
      runBtn.addEventListener('click', () => {
        state.revealed = true;
        state.at = 'after-replay';
        recordMetric('experiment_completed', {
          scenario: 'duplicate',
          view: 'quick',
          verdict: traceA.evaluation.verdict,
        });
        render();
        announcer.textContent = `Run A complete: ${expA.verdictLabel}. ${expA.countsLabel}. ${expA.summary}`;
      });
      acts.appendChild(runBtn);

      const skipBtn = el('button', 'sb-ctrl-btn', 'Skip prediction');
      skipBtn.type = 'button';
      skipBtn.id = 'home-quick-skip';
      skipBtn.addEventListener('click', () => {
        state.prediction = 'SKIP';
        state.revealed = true;
        state.at = 'after-replay';
        recordMetric('experiment_completed', {
          scenario: 'duplicate',
          view: 'quick',
          verdict: traceA.evaluation.verdict,
        });
        render();
        announcer.textContent = `Run A complete: ${expA.verdictLabel}. ${expA.countsLabel}. ${expA.summary}`;
      });
      acts.appendChild(skipBtn);

      box.appendChild(acts);
      rightCol.appendChild(box);
    } else {
      const box = el('div', 'sb-explain-box');

      if (state.prediction && state.prediction !== 'SKIP') {
        const matched = state.prediction === traceA.evaluation.verdict;
        const fb = el('div', 'sb-predict-feedback');
        fb.appendChild(el('strong', '', matched ? 'Prediction matched. ' : 'Different from your prediction. '));
        fb.appendChild(
          document.createTextNode(
            `You picked ${state.prediction.replace('_', ' ')}; Run A graded ${expA.verdictLabel}.`
          )
        );
        box.appendChild(fb);
      }

      box.appendChild(el('span', 'sb-explain-kicker', `${expA.verdictLabel} · ${expA.countsLabel}`));
      box.appendChild(el('h4', 'sb-explain-title', expA.headline));
      box.appendChild(el('p', 'sb-explain-text', expA.why));

      const acts = el('div', 'sb-result-actions');
      const cmpLink = el('a', 'btn btn-primary', 'Compare against Run B');
      cmpLink.id = 'home-quick-compare';
      cmpLink.href = handoffHref({ view: 'compare', run: 'B', at: 'after-replay', revealed: true });
      acts.appendChild(cmpLink);

      const replayBtn = el('button', 'sb-ctrl-btn', 'Reset preview');
      replayBtn.type = 'button';
      replayBtn.addEventListener('click', () => {
        state.revealed = false;
        state.prediction = null;
        state.at = 'replay';
        render();
      });
      acts.appendChild(replayBtn);

      box.appendChild(acts);
      box.appendChild(el('p', 'sb-scope-foot', `${scenario.scopeNotice} ${scenario.badgeNotice}`));
      rightCol.appendChild(box);
    }

    grid.appendChild(rightCol);
    mount.appendChild(grid);
    updateFullLink();
  }

  render();
}
