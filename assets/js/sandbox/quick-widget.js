/* On-demand Quick simulation widget for the Homepage Agent Sandbox feature.
   Uses the exact same deterministic rules, evaluator, diagram, and URL state
   encoder as /sandbox/, keeping comparison & export tools deferred. */

import { getScenario, executeRun } from './engine.js';
import { renderSequenceDiagram } from './diagram.js';
import { buildSandboxHref } from './link-state.js';
import { recordMetric } from './metrics.js';

const scenario = getScenario('duplicate');

// Same wording as the full sandbox (/sandbox/), so the two never disagree.
const PREDICTION_CHOICES = [
  ['PASS', 'Pass', 'Handles it correctly'],
  ['FAIL', 'Fail', 'Gets it wrong'],
  ['NOT_OBSERVED', 'Not observed', 'The test can’t tell'],
];
const PREDICTION_LABELS = { PASS: 'Pass', FAIL: 'Fail', NOT_OBSERVED: 'Not observed' };
const GRADE_LEGEND = [
  ['pass', 'Pass', 'it handled the situation correctly.'],
  ['fail', 'Fail', 'it got it wrong.'],
  ['hold', 'Not observed', 'the test never got to see the behavior it checks for, so it cannot grade it either way.'],
];

function verdictIcon(verdict) {
  if (verdict === 'PASS') return '✓';
  if (verdict === 'FAIL') return '✕';
  return '○';
}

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
      view: 'quick',
      run: state.selectedRun,
      at: state.at,
      revealed: state.revealed,
    });
  }

  function renderSetup() {
    const box = el('div', 'sb-setup');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'The situation');
    box.appendChild(el('span', 'sb-setup-kicker', 'The situation'));
    box.appendChild(el('p', 'sb-setup-text', scenario.setup.situation));

    const goal = el('p', 'sb-setup-text');
    goal.appendChild(el('strong', '', 'What should happen: '));
    goal.appendChild(document.createTextNode(scenario.setup.goal));
    box.appendChild(goal);

    const rule = scenario.rules.find((r) => r.id === state.configA.rule) || scenario.rules[0];
    const tested = el('p', 'sb-setup-text');
    tested.appendChild(el('strong', '', `${scenario.setup.testedLabel}: `));
    tested.appendChild(document.createTextNode(`${rule.label}. ${rule.description}`));
    box.appendChild(tested);

    const legend = el('ul', 'sb-grade-legend');
    legend.setAttribute('aria-label', 'What the grades mean');
    GRADE_LEGEND.forEach(([tone, label, meaning]) => {
      const item = el('li', 'sb-grade-item');
      const tag = el('span', 'sb-grade-tag', label);
      tag.setAttribute('data-tone', tone);
      item.appendChild(tag);
      item.appendChild(el('span', 'sb-grade-meaning', meaning));
      legend.appendChild(item);
    });
    box.appendChild(legend);
    return box;
  }

  function render() {
    clear(mount);
    mount.appendChild(announcer);
    mount.appendChild(renderSetup());

    const traceA = executeRun('duplicate', state.configA, 'A', { complete: true });
    const expA = scenario.explainRun(traceA);
    const ruleA = scenario.rules.find((r) => r.id === state.configA.rule) || scenario.rules[0];
    const resultAnnouncement = `Result: ${expA.verdictLabel}. ${expA.countsLabel}. ${expA.summary}`;

    const grid = el('div', 'sb-home-quick-grid');

    // Left: Diagram card (zero spoiler before reveal!)
    const leftCol = el('div', 'sb-run-card');
    const head = el('div', 'sb-run-card-head');
    const ident = el('div', 'sb-run-ident');
    const badgeA = el('span', 'sb-run-letter', 'A');
    badgeA.setAttribute('data-run', 'A');
    ident.appendChild(badgeA);
    ident.appendChild(el('span', 'sb-run-rule-name', ruleA.label));
    head.appendChild(ident);
    head.appendChild(el('span', 'sb-run-replay-tag', scenario.configTag(state.configA)));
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
      const vBadge = el(
        'span',
        'sb-verdict-badge',
        `${verdictIcon(traceA.evaluation.verdict)} ${expA.verdictLabel}`
      );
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
      box.appendChild(el('p', 'sb-predict-prompt', scenario.predictionPrompt));
      box.appendChild(
        el(
          'p',
          'sb-predict-help',
          'The diagram stops just before the important moment. Pick what you think happens next, then press Run experiment.'
        )
      );

      const choices = el('div', 'sb-predict-choices');
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', 'Predict the result');
      PREDICTION_CHOICES.forEach(([val, lbl, hint]) => {
        const b = el('button', 'sb-predict-btn');
        b.appendChild(el('span', 'sb-predict-name', lbl));
        b.appendChild(el('span', 'sb-predict-hint', hint));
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
      const runBtn = el('button', 'btn btn-primary', 'Run experiment');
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
        announcer.textContent = resultAnnouncement;
      });
      acts.appendChild(runBtn);

      const skipBtn = el('button', 'sb-ctrl-btn', 'Skip and show me');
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
        announcer.textContent = resultAnnouncement;
      });
      acts.appendChild(skipBtn);

      box.appendChild(acts);
      rightCol.appendChild(box);
    } else {
      const box = el('div', 'sb-explain-box');

      if (state.prediction && state.prediction !== 'SKIP') {
        const actual = traceA.evaluation.verdict;
        const matched = state.prediction === actual;
        const predictedLabel = PREDICTION_LABELS[state.prediction] || state.prediction;
        const actualLabel = PREDICTION_LABELS[actual] || expA.verdictLabel;
        const fb = el('div', 'sb-predict-feedback');
        fb.appendChild(el('strong', '', matched ? 'Good call. ' : 'Not quite. '));
        fb.appendChild(
          document.createTextNode(
            matched
              ? `You predicted ${predictedLabel}, and the result was ${actualLabel}.`
              : `You predicted ${predictedLabel}, but the result was ${actualLabel}.`
          )
        );
        box.appendChild(fb);
      }

      box.appendChild(el('span', 'sb-explain-kicker', `${expA.verdictLabel} · ${expA.countsLabel}`));
      box.appendChild(el('h4', 'sb-explain-title', expA.headline));
      box.appendChild(el('p', 'sb-explain-text', expA.why));

      const acts = el('div', 'sb-result-actions');
      const cmpLink = el('a', 'btn btn-primary', scenario.quickCompareLabel);
      cmpLink.id = 'home-quick-compare';
      cmpLink.href = handoffHref({ view: 'compare', run: 'B', at: 'after-replay', revealed: true });
      acts.appendChild(cmpLink);

      const replayBtn = el('button', 'sb-ctrl-btn', 'Start over');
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
