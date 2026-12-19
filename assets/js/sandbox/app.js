/* Full interactive controller for /sandbox/ (Milestone 2: Duplicate, Conflict, Transfer).
   Pure vanilla ES module, strict CSP compliant (zero inline styles, zero innerHTML).
   One reusable player driving all registered deterministic browser scenarios. */

import { getScenario, executeRun, buildExportPayload } from './engine.js';
import { compareRuns } from './compare.js';
import { encodeLinkState, parseLinkState } from './link-state.js';
import { renderSequenceDiagram } from './diagram.js';
import { recordMetric } from './metrics.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

const PREDICTION_LABELS = {
  PASS: 'Pass',
  FAIL: 'Fail',
  NOT_OBSERVED: 'Not observed',
};

// Plain-English meaning of each grade, shown in the setup card.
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

function init() {
  const root = document.getElementById('sandbox-app');
  if (!root) return;

  function isReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Application state
  const state = {
    scenarioId: 'duplicate',
    view: 'quick', // 'quick' | 'compare' | 'developer'
    configA: {},
    appliedB: {},
    draftB: {},
    activeRun: 'A', // 'A' | 'B' (mobile toggle & explanation focus)
    atIndex: 2,
    revealed: false,
    prediction: null, // 'PASS' | 'FAIL' | 'NOT_OBSERVED' | 'SKIP' | null (private, never in URL)
    mobileTab: 'explanation', // 'controls' | 'transcript' | 'explanation'
    playing: false,
    playTimer: null,
    animateStep: -1,
    warning: null,
    warningDetail: null,
    shareOpen: false,
    shareMessage: '',
    lastAnnouncement: '',
  };

  function activeScenario() {
    return getScenario(state.scenarioId) || getScenario('duplicate');
  }

  function applyParsedHash(rawHash) {
    const parsed = parseLinkState(rawHash);
    const sc = getScenario(parsed.state.scenario) || getScenario('duplicate');
    state.scenarioId = sc.id;
    state.view = parsed.state.view;
    state.configA = sc.normalizeConfig(parsed.state.configA || sc.defaultA);
    state.appliedB = sc.normalizeConfig(parsed.state.configB || sc.defaultB);
    state.draftB = { ...state.appliedB };
    state.activeRun = parsed.state.run;
    state.atIndex = sc.checkpointIndex(parsed.state.at);
    state.revealed = parsed.state.revealed;
    state.prediction = null;
    state.shareOpen = false;
    state.shareMessage = '';
    state.mobileTab = state.view === 'developer' ? 'transcript' : 'explanation';
    state.warning = parsed.warning;
    state.warningDetail = parsed.warningDetail;

    if (state.view !== 'quick' && !parsed.hasParams) {
      state.revealed = true;
    }
    if (!state.revealed) {
      state.atIndex = Math.min(state.atIndex, 2);
    }
  }

  function switchScenario(nextId) {
    const sc = getScenario(nextId);
    if (!sc) return;
    stopPlayback();
    state.scenarioId = sc.id;
    state.warning = null;
    state.warningDetail = null;
    state.configA = { ...sc.defaultA };
    state.appliedB = { ...sc.defaultB };
    state.draftB = { ...sc.defaultB };
    state.view = 'quick';
    state.activeRun = 'A';
    state.atIndex = 2;
    state.revealed = false;
    state.prediction = null;
    state.shareOpen = false;
    state.shareMessage = '';
    state.mobileTab = 'explanation';
    render();
    recordMetric('sandbox_launch', { surface: 'sandbox_page', scenario: sc.id });
    announce(`Loaded experiment: ${sc.title}. ${sc.subhead}`);
  }

  // DOM references
  const headTitle = document.getElementById('sb-head-title');
  const headSubhead = document.getElementById('sb-head-subhead');
  const evidenceTag = document.getElementById('sb-evidence-tag');
  const modeMeta = document.getElementById('sb-mode-meta');
  const bottomResearchLink = document.getElementById('sb-bottom-research-link');

  const bannerEl = document.getElementById('sb-banner');
  const bannerMsgEl = document.getElementById('sb-banner-msg');
  const bannerResetBtn = document.getElementById('sb-banner-reset');
  const liveAnnouncer = document.getElementById('sb-announcer');

  const scenarioTabs = Array.from(document.querySelectorAll('[data-sb-scenario]'));
  const scenarioSelect = document.getElementById('sb-scenario-select');
  const referenceNoteEl = document.getElementById('sb-reference-note');
  const dynamicControlsWrap = document.getElementById('sb-dynamic-controls');

  const modeBtns = Array.from(document.querySelectorAll('[data-sb-view]'));
  const controlsRail = document.getElementById('sb-controls-rail');
  const pendingCallout = document.getElementById('sb-pending-callout');
  const runBtn = document.getElementById('sb-run-btn');
  const resetBtn = document.getElementById('sb-reset-btn');

  const workspaceEl = root.querySelector('.sb-workspace');
  const setupBox = document.getElementById('sb-setup');
  const stageTitle = document.getElementById('sb-stage-title');
  const stageSubtitle = document.getElementById('sb-stage-subtitle');
  const mobileAbWrap = document.getElementById('sb-mobile-ab');
  const mobileAbBtns = Array.from(document.querySelectorAll('[data-mobile-run]'));
  const compareGrid = document.getElementById('sb-compare-grid');

  const predictBox = document.getElementById('sb-predict-box');
  const predictPromptEl = document.getElementById('sb-predict-prompt');
  const predictBtns = Array.from(document.querySelectorAll('[data-predict]'));
  const predictRunBtn = document.getElementById('sb-predict-run');
  const predictSkipBtn = document.getElementById('sb-predict-skip');

  const timelineBox = document.getElementById('sb-timeline-box');
  const timelineStopsWrap = document.getElementById('sb-timeline-stops');
  const playBtn = document.getElementById('sb-play-btn');
  const prevBtn = document.getElementById('sb-prev-btn');
  const nextBtn = document.getElementById('sb-next-btn');
  const restartBtn = document.getElementById('sb-restart-btn');
  const firstDiffBtn = document.getElementById('sb-first-diff-btn');

  const mobileTabsWrap = document.getElementById('sb-mobile-tabs');
  const mobileTabBtns = Array.from(document.querySelectorAll('[data-mobile-tab]'));

  const explainBox = document.getElementById('sb-explain-box');
  const devDetails = document.getElementById('sb-dev-details');
  const devBody = document.getElementById('sb-dev-body');
  const evidenceRecordWrap = document.getElementById('sb-evidence-record');

  applyParsedHash(window.location.hash);
  recordMetric('sandbox_launch', { surface: 'sandbox_page', scenario: state.scenarioId });

  function hasPendingB() {
    const sc = activeScenario();
    return !sc.configsEqual(state.draftB, state.appliedB);
  }

  function announce(msg) {
    if (!liveAnnouncer || !msg || msg === state.lastAnnouncement) return;
    state.lastAnnouncement = msg;
    liveAnnouncer.textContent = '';
    window.setTimeout(() => {
      liveAnnouncer.textContent = msg;
    }, 20);
  }

  function stopPlayback() {
    if (state.playTimer) {
      window.clearInterval(state.playTimer);
      state.playTimer = null;
    }
    state.playing = false;
  }

  function currentLinkState() {
    const sc = activeScenario();
    return {
      v: 1,
      scenario: sc.id,
      rules: sc.rulesVersion,
      configA: state.configA,
      configB: state.appliedB,
      view: state.view,
      run: state.activeRun,
      at: sc.checkpoints[state.atIndex].id,
      revealed: state.revealed,
    };
  }

  function syncHash() {
    if (state.warning === 'unsupported_version') return;
    const nextHash = encodeLinkState(currentLinkState());
    if (window.location.hash !== nextHash) {
      try {
        window.history.replaceState(null, '', nextHash);
      } catch {
        // Ignore history restrictions in constrained environments
      }
    }
  }

  function computeTraces() {
    const sc = activeScenario();
    const traceA = executeRun(sc.id, state.configA, 'A', { complete: true });
    const traceB = executeRun(sc.id, state.appliedB, 'B', { complete: true });
    const comparison = compareRuns(traceA, traceB, sc.checkpoints, sc);
    return { sc, traceA, traceB, comparison };
  }

  function renderDynamicControls(sc) {
    if (!dynamicControlsWrap) return;
    clear(dynamicControlsWrap);

    sc.controls.forEach((ctrl, ctrlIdx) => {
      const group = el('div', 'sb-field-group');

      if (ctrl.type === 'toggle') {
        const lblId = `sb-ctrl-lbl-${ctrlIdx}`;
        const lbl = el('span', 'sb-panel-label', ctrl.groupLabel);
        lbl.id = lblId;
        group.appendChild(lbl);

        const row = el('div', 'sb-switch-row');
        const changed = Boolean(state.draftB[ctrl.key]) !== Boolean(state.appliedB[ctrl.key]);
        if (changed) row.classList.add('sb-changed');

        row.appendChild(el('span', 'sb-switch-text', ctrl.text));
        const sw = el('button', 'sb-switch');
        sw.type = 'button';
        sw.id = `sb-toggle-${ctrl.key}`;
        sw.setAttribute('data-sb-toggle', ctrl.key);
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', state.draftB[ctrl.key] ? 'true' : 'false');
        sw.setAttribute('aria-labelledby', lblId);
        const thumb = el('span', 'sb-switch-thumb');
        thumb.setAttribute('aria-hidden', 'true');
        sw.appendChild(thumb);
        sw.addEventListener('click', () => {
          state.draftB[ctrl.key] = !state.draftB[ctrl.key];
          render();
        });
        row.appendChild(sw);
        group.appendChild(row);
      } else if (ctrl.type === 'radio') {
        const lblId = `sb-ctrl-lbl-${ctrlIdx}`;
        const lbl = el('span', 'sb-panel-label', ctrl.groupLabel);
        lbl.id = lblId;
        group.appendChild(lbl);

        const list = el('div', 'sb-radio-list');
        list.setAttribute('role', 'radiogroup');
        list.setAttribute('aria-labelledby', lblId);

        ctrl.options.forEach((opt) => {
          const btn = el('button', 'sb-radio-card');
          btn.type = 'button';
          btn.setAttribute('role', 'radio');
          btn.setAttribute(`data-sb-${ctrl.key}`, opt.id);
          const selected = state.draftB[ctrl.key] === opt.id;
          btn.setAttribute('aria-checked', selected ? 'true' : 'false');
          if (selected && state.draftB[ctrl.key] !== state.appliedB[ctrl.key]) {
            btn.classList.add('sb-changed');
          }

          const dot = el('span', 'sb-radio-dot');
          dot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dot);

          const textWrap = el('span');
          textWrap.appendChild(el('span', 'sb-radio-title', opt.label));
          textWrap.appendChild(el('span', 'sb-radio-desc', opt.description));
          btn.appendChild(textWrap);

          btn.addEventListener('click', () => {
            state.draftB[ctrl.key] = opt.id;
            render();
          });
          list.appendChild(btn);
        });
        group.appendChild(list);
      } else if (ctrl.type === 'number-group') {
        group.appendChild(el('span', 'sb-panel-label', ctrl.groupLabel));

        if (Array.isArray(ctrl.presets) && ctrl.presets.length > 0) {
          const presetsRow = el('div', 'sb-num-presets');
          presetsRow.setAttribute('role', 'group');
          presetsRow.setAttribute('aria-label', 'Credit presets');
          ctrl.presets.forEach((preset) => {
            const pBtn = el('button', 'sb-preset-btn', preset.label);
            pBtn.type = 'button';
            pBtn.setAttribute('data-sb-preset', preset.label);
            const matches = Object.entries(preset.values).every(
              ([k, v]) => Number(state.draftB[k]) === Number(v)
            );
            pBtn.setAttribute('aria-pressed', matches ? 'true' : 'false');
            pBtn.addEventListener('click', () => {
              Object.assign(state.draftB, preset.values);
              render();
            });
            presetsRow.appendChild(pBtn);
          });
          group.appendChild(presetsRow);
        }

        const grid = el('div', 'sb-num-grid');
        ctrl.fields.forEach((field) => {
          const wrap = el('label', 'sb-num-field');
          if (Number(state.draftB[field.key]) !== Number(state.appliedB[field.key])) {
            wrap.classList.add('sb-changed');
          }
          wrap.appendChild(el('span', 'sb-num-label', field.label));
          const input = el('input', 'sb-num-input');
          input.type = 'number';
          input.id = `sb-num-${field.key}`;
          input.setAttribute('data-sb-num', field.key);
          input.min = String(field.min);
          input.max = String(field.max);
          input.step = String(field.step || 10);
          input.value = String(state.draftB[field.key]);
          input.addEventListener('change', () => {
            const parsedNum = Number(input.value);
            if (Number.isFinite(parsedNum)) {
              const clamped = Math.max(field.min, Math.min(field.max, Math.round(parsedNum)));
              state.draftB[field.key] = clamped;
            }
            render();
          });
          wrap.appendChild(input);
          grid.appendChild(wrap);
        });
        group.appendChild(grid);
      }

      dynamicControlsWrap.appendChild(group);
    });
  }

  function renderSetup(sc, isQuick) {
    if (!setupBox) return;
    clear(setupBox);
    if (!sc.setup) {
      setupBox.hidden = true;
      return;
    }
    setupBox.hidden = false;

    setupBox.appendChild(el('span', 'sb-setup-kicker', 'The situation'));
    setupBox.appendChild(el('p', 'sb-setup-text', sc.setup.situation));

    const goal = el('p', 'sb-setup-text');
    goal.appendChild(el('strong', '', 'What should happen: '));
    goal.appendChild(document.createTextNode(sc.setup.goal));
    setupBox.appendChild(goal);

    const tested = el('p', 'sb-setup-text');
    if (isQuick) {
      const rule = sc.rules.find((r) => r.id === state.configA.rule) || sc.rules[0];
      tested.appendChild(el('strong', '', `${sc.setup.testedLabel || 'The agent you are testing'}: `));
      tested.appendChild(document.createTextNode(`${rule.label}. ${rule.description}`));
    } else {
      tested.appendChild(el('strong', '', 'Side by side: '));
      tested.appendChild(
        document.createTextNode(
          'Run A and Run B face the exact same situation but follow different rules. Change Run B’s settings, press Run B, and see what changes.'
        )
      );
    }
    setupBox.appendChild(tested);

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
    setupBox.appendChild(legend);
  }

  function renderRunCard(sc, runId, trace, comparison, opts) {
    const { isStale, pausedForPrediction, hiddenOnMobile } = opts;
    const card = el('article', 'sb-run-card');
    card.setAttribute('data-run-card', runId);
    if (isStale) card.classList.add('sb-run-stale');
    if (hiddenOnMobile) card.classList.add('sb-mobile-hidden');

    const head = el('div', 'sb-run-card-head');
    const ident = el('div', 'sb-run-ident');
    const letter = el('span', 'sb-run-letter', runId);
    letter.setAttribute('data-run', runId);
    ident.appendChild(letter);
    ident.appendChild(el('span', 'sb-run-rule-name', sc.configSummary(trace.config)));
    head.appendChild(ident);

    const tagTxt = isStale ? 'Out of date' : sc.configTag(trace.config);
    head.appendChild(el('span', 'sb-run-replay-tag', tagTxt));
    card.appendChild(head);

    const diagramBox = el('div', 'sb-diagram-box');
    const showDiff =
      state.revealed &&
      state.view !== 'quick' &&
      comparison.hasDifference &&
      !isStale
        ? comparison.firstDifferenceIndex
        : -1;

    renderSequenceDiagram(diagramBox, {
      trace,
      scenario: sc,
      checkpoints: sc.checkpoints,
      maxCheckpointIndex: pausedForPrediction ? 2 : state.atIndex,
      activeCheckpointIndex: state.atIndex,
      diffCheckpointIndex: showDiff,
      pausedForPrediction,
      animateStepIndex: state.animateStep,
    });
    card.appendChild(diagramBox);

    // Strictly do NOT render verdict or evaluation into DOM before reveal!
    if (!pausedForPrediction) {
      const isAtEnd = state.atIndex >= sc.checkpoints.length - 1;
      const evalTrace = isAtEnd
        ? trace
        : executeRun(sc.id, trace.config, runId, {
            complete: false,
            maxEvents: trace.events.filter(
              (ev) => sc.checkpointIndex(ev.checkpoint) <= state.atIndex
            ).length,
          });
      const exp = sc.explainRun(evalTrace);

      const strip = el('div', 'sb-verdict-strip');
      const badge = el(
        'span',
        'sb-verdict-badge',
        `${verdictIcon(evalTrace.evaluation.verdict)} ${exp.verdictLabel}`
      );
      badge.setAttribute('data-tone', exp.tone);
      strip.appendChild(badge);

      const copy = el('div', 'sb-verdict-copy');
      copy.appendChild(el('span', 'sb-verdict-counts', exp.countsLabel));
      copy.appendChild(
        el(
          'span',
          'sb-verdict-reason',
          isStale
            ? 'You changed the settings. Press Run B to update this result.'
            : exp.summary
        )
      );
      strip.appendChild(copy);
      card.appendChild(strip);
    }

    return card;
  }

  function renderTimeline(sc, comparison) {
    if (!timelineStopsWrap) return;
    clear(timelineStopsWrap);

    const maxAllowed = state.revealed ? sc.checkpoints.length - 1 : 2;

    sc.checkpoints.forEach((cp, idx) => {
      const btn = el('button', 'sb-stop-btn');
      btn.type = 'button';
      btn.setAttribute('data-checkpoint', cp.id);
      if (idx === state.atIndex) btn.setAttribute('aria-current', 'step');
      if (!state.revealed && idx > maxAllowed) {
        btn.disabled = true;
      }

      const isDiff =
        state.revealed &&
        state.view !== 'quick' &&
        comparison.hasDifference &&
        comparison.firstDifferenceIndex === idx;
      if (isDiff) btn.classList.add('sb-stop-diff');

      btn.appendChild(
        el('span', 'sb-stop-num', isDiff ? `0${idx + 1} · First diff` : `0${idx + 1}`)
      );
      btn.appendChild(el('span', '', cp.shortLabel));

      btn.addEventListener('click', () => {
        stopPlayback();
        state.atIndex = idx;
        state.animateStep = idx;
        render();
      });

      timelineStopsWrap.appendChild(btn);
    });

    if (prevBtn) prevBtn.disabled = state.atIndex <= 0;
    if (nextBtn) nextBtn.disabled = state.atIndex >= maxAllowed;
    if (playBtn) {
      playBtn.textContent = state.playing ? 'Pause' : 'Play';
      playBtn.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
    }
    if (firstDiffBtn) {
      const canJump =
        state.revealed && state.view !== 'quick' && comparison.hasDifference;
      // A single run has nothing to compare against, so hide the button in Guided view.
      firstDiffBtn.hidden = state.view === 'quick';
      firstDiffBtn.disabled = !canJump;
      firstDiffBtn.textContent = canJump
        ? `First difference (${sc.checkpoints[comparison.firstDifferenceIndex].shortLabel})`
        : 'No observable difference';
    }
  }

  function renderExplanation(sc, traceA, traceB, comparison) {
    if (!explainBox) return;
    clear(explainBox);

    if (!state.revealed) {
      explainBox.hidden = true;
      return;
    }

    const mobileHide =
      state.view !== 'quick' && state.mobileTab !== 'explanation';
    explainBox.hidden = false;
    explainBox.classList.toggle('sb-mobile-hidden', mobileHide);

    const isCompare = state.view !== 'quick';
    const focusTrace = isCompare
      ? state.activeRun === 'B'
        ? traceB
        : traceA
      : traceA;
    const expA = sc.explainRun(traceA);
    const expB = sc.explainRun(traceB);

    // Optional prediction feedback (private, never affects scoring)
    if (state.prediction && state.prediction !== 'SKIP') {
      const actual = traceA.evaluation.verdict;
      const matched = state.prediction === actual;
      const fb = el('div', 'sb-predict-feedback');
      const predictedLabel = PREDICTION_LABELS[state.prediction] || state.prediction;
      const actualLabel = PREDICTION_LABELS[actual] || expA.verdictLabel;
      fb.appendChild(el('strong', '', matched ? 'Good call. ' : 'Not quite. '));
      fb.appendChild(
        document.createTextNode(
          matched
            ? `You predicted ${predictedLabel}, and the result was ${actualLabel}.`
            : `You predicted ${predictedLabel}, but the result was ${actualLabel}.`
        )
      );
      explainBox.appendChild(fb);
    }

    if (!isCompare) {
      explainBox.appendChild(
        el('span', 'sb-explain-kicker', `${expA.verdictLabel} · ${expA.countsLabel}`)
      );
      explainBox.appendChild(el('h3', 'sb-explain-title', expA.headline));
      explainBox.appendChild(el('p', 'sb-explain-text', expA.why));

      const actions = el('div', 'sb-result-actions');
      const cmpBtn = el('button', 'btn btn-primary', sc.quickCompareLabel);
      cmpBtn.type = 'button';
      cmpBtn.addEventListener('click', () => {
        stopPlayback();
        state.view = 'compare';
        state.activeRun = 'B';
        state.atIndex = sc.checkpoints.length - 1;
        state.animateStep = sc.checkpoints.length - 1;
        state.mobileTab = 'explanation';
        recordMetric('comparison_run', {
          scenario: sc.id,
          view: 'compare',
          has_difference: comparison.hasDifference,
        });
        render();
        announce(
          `Comparison ready. Run A: ${expA.verdictLabel}. Run B: ${expB.verdictLabel}. ${comparison.summary}`
        );
      });
      actions.appendChild(cmpBtn);

      if (sc.quickSecondaryAction) {
        const secBtn = el('button', 'btn btn-ghost', sc.quickSecondaryAction.label);
        secBtn.type = 'button';
        secBtn.addEventListener('click', () => {
          stopPlayback();
          state.view = 'compare';
          state.draftB = sc.normalizeConfig(sc.quickSecondaryAction.configB);
          state.appliedB = sc.normalizeConfig(sc.quickSecondaryAction.configB);
          state.activeRun = 'B';
          state.atIndex = sc.checkpoints.length - 1;
          state.animateStep = sc.checkpoints.length - 1;
          state.mobileTab = 'explanation';
          const { comparison: nextCmp } = computeTraces();
          recordMetric('comparison_run', {
            scenario: sc.id,
            view: 'compare',
            has_difference: nextCmp.hasDifference,
          });
          render();
          announce(sc.quickSecondaryAction.announce);
        });
        actions.appendChild(secBtn);
      }

      // Quiet post-result GitHub links (strictly gated behind revealed === true)
      const quickStar = el('a', 'project-link', '☆ Star agent-sandbox');
      quickStar.href = 'https://github.com/oldmanmike518-design/agent-sandbox';
      quickStar.target = '_blank';
      quickStar.rel = 'noopener noreferrer';
      quickStar.appendChild(el('span', 'sr-only', ' on GitHub (opens in a new tab)'));
      quickStar.addEventListener('click', () => {
        recordMetric('repo_click', { target: 'agent_sandbox', surface: 'post_result' });
      });
      actions.appendChild(quickStar);
      explainBox.appendChild(actions);
    } else {
      const focusExp = sc.explainRun(focusTrace);
      explainBox.appendChild(
        el(
          'span',
          'sb-explain-kicker',
          `Run A: ${expA.verdictLabel} · Run B: ${expB.verdictLabel}`
        )
      );
      explainBox.appendChild(el('h3', 'sb-explain-title', comparison.summary));
      explainBox.appendChild(el('p', 'sb-explain-text', comparison.detail));
      explainBox.appendChild(
        el(
          'p',
          'sb-explain-text',
          `Run ${focusTrace.runId} (${sc.configSummary(focusTrace.config)}): ${focusExp.why}`
        )
      );

      const tip = el('div', 'sb-explain-tip');
      tip.appendChild(el('span', 'sb-tip-icon', 'i'));
      tip.appendChild(el('span', '', comparison.tip || focusExp.suggestion));
      explainBox.appendChild(tip);

      // Post-result actions: Share comparison, Try another setting, quiet GitHub Star link
      const actions = el('div', 'sb-result-actions');

      const shareBtn = el('button', 'btn btn-ghost', 'Share comparison');
      shareBtn.type = 'button';
      shareBtn.addEventListener('click', () => {
        const shareUrl =
          window.location.origin +
          window.location.pathname +
          encodeLinkState(currentLinkState());
        state.shareOpen = true;
        state.shareMessage = 'Reproducible comparison link ready below.';
        render();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard
            .writeText(shareUrl)
            .then(() => {
              state.shareMessage = 'Comparison link copied to clipboard.';
              render();
            })
            .catch(() => {
              state.shareMessage = 'Copy the comparison link manually below.';
              render();
            });
        } else {
          state.shareMessage = 'Copy the comparison link manually below.';
          render();
        }
      });
      actions.appendChild(shareBtn);

      const tryBtn = el('button', 'sb-ctrl-btn', 'Try another rule');
      tryBtn.type = 'button';
      tryBtn.addEventListener('click', () => {
        state.mobileTab = 'controls';
        render();
        const firstInput = dynamicControlsWrap
          ? dynamicControlsWrap.querySelector('button, input, select')
          : null;
        if (firstInput) firstInput.focus();
      });
      actions.appendChild(tryBtn);

      const starLink = el('a', 'project-link', '☆ Star agent-sandbox');
      starLink.href = 'https://github.com/oldmanmike518-design/agent-sandbox';
      starLink.target = '_blank';
      starLink.rel = 'noopener noreferrer';
      starLink.appendChild(el('span', 'sr-only', ' on GitHub (opens in a new tab)'));
      starLink.addEventListener('click', () => {
        recordMetric('repo_click', { target: 'agent_sandbox', surface: 'post_result' });
      });
      actions.appendChild(starLink);

      const followLink = el('a', 'project-link', 'Follow on GitHub');
      followLink.href = 'https://github.com/oldmanmike518-design';
      followLink.target = '_blank';
      followLink.rel = 'noopener noreferrer';
      followLink.appendChild(el('span', 'sr-only', ': @oldmanmike518-design (opens in a new tab)'));
      followLink.addEventListener('click', () => {
        recordMetric('repo_click', { target: 'github_profile', surface: 'post_result' });
      });
      actions.appendChild(followLink);

      explainBox.appendChild(actions);

      if (state.shareOpen) {
        const sharePanel = el('div', 'sb-share-panel');
        sharePanel.appendChild(
          el('p', 'sb-share-status', state.shareMessage || 'Reproducible comparison link:')
        );
        const shareRow = el('div', 'sb-share-row');
        const input = el('input', 'sb-share-input');
        input.type = 'text';
        input.readOnly = true;
        input.setAttribute('aria-label', 'Shareable comparison URL');
        input.value =
          window.location.origin +
          window.location.pathname +
          encodeLinkState(currentLinkState());
        shareRow.appendChild(input);

        const selBtn = el('button', 'sb-ctrl-btn', 'Select link');
        selBtn.type = 'button';
        selBtn.addEventListener('click', () => {
          input.focus();
          input.select();
        });
        shareRow.appendChild(selBtn);
        sharePanel.appendChild(shareRow);
        explainBox.appendChild(sharePanel);
      }
    }

    explainBox.appendChild(el('p', 'sb-scope-foot', `${sc.scopeNotice} ${sc.badgeNotice}`));
  }

  function renderDeveloperTranscript(sc, traceA, traceB, comparison) {
    if (!devDetails || !devBody) return;

    const mobileHide =
      state.view !== 'quick' &&
      state.mobileTab !== 'transcript' &&
      state.view !== 'developer';
    devDetails.classList.toggle('sb-mobile-hidden', mobileHide);

    if (state.view === 'developer' || state.mobileTab === 'transcript') {
      devDetails.open = true;
    }

    clear(devBody);

    if (!state.revealed) {
      devBody.appendChild(
        el(
          'p',
          'sb-explain-text',
          'Showing events observed before reveal. Complete or skip the prediction to inspect the final event, evaluation reason, and JSON export.'
        )
      );
    }

    const wrap = el('div', 'sb-table-wrap');
    const table = el('table', 'sb-transcript-table');
    const thead = el('thead');
    const htr = el('tr');
    htr.appendChild(el('th', '', 'Checkpoint'));
    htr.appendChild(el('th', '', 'Run A (Reference)'));
    if (state.view !== 'quick') {
      htr.appendChild(el('th', '', 'Run B'));
    }
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = el('tbody');
    const maxRow = state.revealed ? sc.checkpoints.length - 1 : 2;

    comparison.rows.forEach((row) => {
      if (row.index > maxRow) return;
      const tr = el('tr');
      if (state.revealed && state.view !== 'quick' && row.isFirstDifference) {
        tr.classList.add('sb-row-diff');
      }
      if (row.index === state.atIndex) {
        tr.classList.add('sb-row-active');
      }

      const th = el('th', '');
      th.setAttribute('scope', 'row');
      th.appendChild(el('div', '', `${row.index + 1}. ${row.label}`));
      if (state.revealed && state.view !== 'quick' && row.isFirstDifference) {
        th.appendChild(el('div', 'sb-code-inline', 'First observable difference'));
      }
      tr.appendChild(th);

      const tdA = el('td');
      tdA.appendChild(el('div', '', sc.describeEvent(row.eventA)));
      if (row.eventA) {
        tdA.appendChild(
          el(
            'div',
            'sb-code-inline',
            `payload=${JSON.stringify(row.eventA.payload)} delta=${JSON.stringify(row.eventA.stateDelta)}`
          )
        );
      }
      tr.appendChild(tdA);

      if (state.view !== 'quick') {
        const tdB = el('td');
        tdB.appendChild(el('div', '', sc.describeEvent(row.eventB)));
        if (row.eventB) {
          tdB.appendChild(
            el(
              'div',
              'sb-code-inline',
              `payload=${JSON.stringify(row.eventB.payload)} delta=${JSON.stringify(row.eventB.stateDelta)}`
            )
          );
        }
        tr.appendChild(tdB);
      }

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrap.appendChild(table);
    devBody.appendChild(wrap);

    if (state.revealed) {
      const evalLine = el(
        'p',
        'sb-code-inline sb-scope-foot',
        state.view === 'quick'
          ? `Evaluation A: check=${traceA.evaluation.check} verdict=${traceA.evaluation.verdict} reason=${traceA.evaluation.reason} (schema v${traceA.schemaVersion}, rules v${traceA.rulesVersion}, source=${traceA.source})`
          : `Evaluation A: ${traceA.evaluation.verdict} (${traceA.evaluation.reason}) | Evaluation B: ${traceB.evaluation.verdict} (${traceB.evaluation.reason}) | schema v${traceA.schemaVersion}, rules v${traceA.rulesVersion}, source=${traceA.source}`
      );
      devBody.appendChild(evalLine);

      const devActions = el('div', 'sb-dev-actions');
      const dlBtn = el('button', 'sb-ctrl-btn', 'Download trace JSON');
      dlBtn.type = 'button';
      dlBtn.addEventListener('click', () => {
        const exportMode = state.view === 'quick' ? 'single' : 'compare';
        recordMetric('trace_export', { scenario: sc.id, mode: exportMode });
        const payload = buildExportPayload(
          sc.id,
          traceA,
          state.view === 'quick' ? null : traceB,
          state.view === 'quick' ? null : comparison
        );
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `agent-sandbox-${sc.id}-${state.view === 'quick' ? 'run-a' : 'compare'}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      devActions.appendChild(dlBtn);

      const howLink = el('a', 'project-link', sc.researchLabel || 'How this check works');
      howLink.href = sc.researchUrl;
      devActions.appendChild(howLink);

      if (Array.isArray(sc.supportingLinks)) {
        sc.supportingLinks
          .filter((l) => l.external)
          .slice(0, 1)
          .forEach((srcLink) => {
            const a = el('a', 'project-link', srcLink.label);
            a.href = srcLink.href;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.appendChild(el('span', 'sr-only', ' (opens in a new tab)'));
            a.addEventListener('click', () => {
              recordMetric('repo_click', {
                target: srcLink.kind === 'agent_sandbox' ? 'agent_sandbox' : 'spec_or_commit',
                surface: 'developer_panel',
              });
            });
            devActions.appendChild(a);
          });
      }
      devBody.appendChild(devActions);
    }
  }

  function renderEvidenceRecord(sc) {
    if (!evidenceRecordWrap || !sc.evidenceClassification) return;
    clear(evidenceRecordWrap);

    const grid = el('div', 'sb-evidence-grid');
    const items = [
      ['Real, measured result', 'pass', sc.evidenceClassification.measured],
      ['Simulated on this page', 'neutral', sc.evidenceClassification.simulated],
      ['What-if scenarios', 'hold', sc.evidenceClassification.counterfactual],
    ];
    items.forEach(([title, tone, body]) => {
      const card = el('article', 'sb-evidence-card');
      card.setAttribute('data-tone', tone);
      card.appendChild(el('span', 'sb-evidence-kicker', title));
      card.appendChild(el('p', 'sb-evidence-body', body));
      grid.appendChild(card);
    });
    evidenceRecordWrap.appendChild(grid);

    if (Array.isArray(sc.supportingLinks) && sc.supportingLinks.length > 0) {
      const linkRow = el('div', 'sb-supporting-links');
      linkRow.appendChild(el('span', 'sb-supporting-label', `Supporting records (${sc.title}):`));
      sc.supportingLinks.forEach((item) => {
        const a = el('a', 'project-link', item.label);
        a.href = item.href;
        if (item.external) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.appendChild(el('span', 'sr-only', ' (opens in a new tab)'));
          a.addEventListener('click', () => {
            recordMetric('repo_click', {
              target: item.kind === 'agent_sandbox' ? 'agent_sandbox' : 'spec_or_commit',
              surface: 'evidence_section',
            });
          });
        }
        linkRow.appendChild(a);
      });
      evidenceRecordWrap.appendChild(linkRow);
    }
  }

  function render() {
    const { sc, traceA, traceB, comparison } = computeTraces();
    const pendingB = hasPendingB();
    const isQuick = state.view === 'quick';
    const pausedForPrediction = isQuick && !state.revealed;

    // Header & contextual research links
    if (headTitle) headTitle.textContent = sc.headline;
    if (headSubhead) headSubhead.textContent = sc.subhead;
    if (evidenceTag) evidenceTag.textContent = sc.evidenceTag;
    if (modeMeta) {
      modeMeta.textContent = `Source: Browser simulation · Scenario: ${sc.title} (rules v${sc.rulesVersion})`;
    }
    renderSetup(sc, isQuick);
    if (bottomResearchLink) {
      bottomResearchLink.href = sc.researchUrl;
      bottomResearchLink.textContent = `${sc.researchLabel || 'How this check works'} ↗`;
    }
    if (referenceNoteEl) {
      referenceNoteEl.textContent = sc.referenceNote;
    }

    // Scenario switcher bar + controls select
    scenarioTabs.forEach((btn) => {
      const id = btn.getAttribute('data-sb-scenario');
      btn.setAttribute('aria-pressed', id === sc.id ? 'true' : 'false');
    });
    if (scenarioSelect && scenarioSelect.value !== sc.id) {
      scenarioSelect.value = sc.id;
    }

    // Warning banner (unsupported version or malformed link)
    if (bannerEl && bannerMsgEl) {
      if (state.warning) {
        bannerEl.hidden = false;
        bannerMsgEl.textContent = state.warningDetail;
      } else {
        bannerEl.hidden = true;
      }
    }

    // View mode tabs
    modeBtns.forEach((btn) => {
      const v = btn.getAttribute('data-sb-view');
      btn.setAttribute('aria-pressed', v === state.view ? 'true' : 'false');
    });

    // Left controls rail (editing Run B). Guided view shows a single run, so the
    // Run B settings are hidden there; they only appear once there is a Run B to change.
    if (controlsRail) {
      controlsRail.hidden = isQuick;
      controlsRail.setAttribute(
        'data-mobile-tab-active',
        state.mobileTab === 'controls' ? 'true' : 'false'
      );
    }
    if (workspaceEl) {
      workspaceEl.classList.toggle('sb-workspace-solo', isQuick);
    }
    renderDynamicControls(sc);

    if (pendingCallout) {
      pendingCallout.hidden = !pendingB;
    }
    if (runBtn) {
      runBtn.textContent = pendingB ? 'Run B with these changes' : 'Run B';
    }

    // Stage header
    if (stageTitle) {
      stageTitle.textContent = isQuick
        ? pausedForPrediction
          ? 'Your turn: what will happen?'
          : 'What happened'
        : 'Run A vs. Run B';
    }
    if (stageSubtitle) {
      stageSubtitle.textContent = sc.stageSubtitle(state.configA, state.appliedB, isQuick);
    }

    // Mobile A/B segmented toggle
    if (mobileAbWrap) {
      mobileAbWrap.hidden = isQuick;
    }
    mobileAbBtns.forEach((btn) => {
      const r = btn.getAttribute('data-mobile-run');
      btn.setAttribute('aria-pressed', r === state.activeRun ? 'true' : 'false');
    });

    // Run cards grid
    if (compareGrid) {
      clear(compareGrid);
      compareGrid.classList.toggle('sb-single-run', isQuick);

      compareGrid.appendChild(
        renderRunCard(sc, 'A', traceA, comparison, {
          isStale: false,
          pausedForPrediction,
          hiddenOnMobile: !isQuick && state.activeRun !== 'A',
        })
      );

      if (!isQuick) {
        compareGrid.appendChild(
          renderRunCard(sc, 'B', traceB, comparison, {
            isStale: pendingB,
            pausedForPrediction: false,
            hiddenOnMobile: state.activeRun !== 'B',
          })
        );
      }
    }

    // Quick prediction box
    if (predictBox) {
      predictBox.hidden = !pausedForPrediction;
      if (predictPromptEl) predictPromptEl.textContent = sc.predictionPrompt;
      predictBtns.forEach((btn) => {
        const val = btn.getAttribute('data-predict');
        btn.setAttribute('aria-pressed', val === state.prediction ? 'true' : 'false');
      });
    }

    // Timeline box
    if (timelineBox) {
      timelineBox.hidden = pausedForPrediction;
      if (!pausedForPrediction) {
        renderTimeline(sc, comparison);
      }
    }

    // Mobile tabs (Controls | Transcript | Explanation)
    if (mobileTabsWrap) {
      mobileTabsWrap.hidden = isQuick;
    }
    mobileTabBtns.forEach((btn) => {
      const t = btn.getAttribute('data-mobile-tab');
      btn.setAttribute('aria-selected', t === state.mobileTab ? 'true' : 'false');
    });

    renderExplanation(sc, traceA, traceB, comparison);
    renderDeveloperTranscript(sc, traceA, traceB, comparison);
    renderEvidenceRecord(sc);
    syncHash();
    state.animateStep = -1;
  }

  // Event bindings
  scenarioTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-sb-scenario');
      if (targetId && targetId !== state.scenarioId) {
        switchScenario(targetId);
      }
    });
  });

  if (scenarioSelect) {
    scenarioSelect.addEventListener('change', () => {
      if (scenarioSelect.value !== state.scenarioId) {
        switchScenario(scenarioSelect.value);
      }
    });
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      stopPlayback();
      const sc = activeScenario();
      const targetView = btn.getAttribute('data-sb-view');
      state.view = targetView;
      if (targetView !== 'quick' && !state.revealed) {
        state.revealed = true;
        state.atIndex = sc.checkpoints.length - 1;
      }
      if (targetView === 'developer') {
        state.mobileTab = 'transcript';
      }
      render();
    });
  });

  if (runBtn) {
    runBtn.addEventListener('click', () => {
      stopPlayback();
      const sc = activeScenario();
      state.warning = null;
      state.appliedB = sc.normalizeConfig(state.draftB);
      state.draftB = { ...state.appliedB };
      state.view = state.view === 'developer' ? 'developer' : 'compare';
      state.revealed = true;
      state.activeRun = 'B';
      state.atIndex = sc.checkpoints.length - 1;
      state.animateStep = sc.checkpoints.length - 1;
      state.mobileTab = 'explanation';
      const { traceB, comparison } = computeTraces();
      const expB = sc.explainRun(traceB);
      recordMetric('experiment_completed', {
        scenario: sc.id,
        view: state.view,
        verdict: traceB.evaluation.verdict,
      });
      recordMetric('comparison_run', {
        scenario: sc.id,
        view: state.view === 'developer' ? 'developer' : 'compare',
        has_difference: comparison.hasDifference,
      });
      render();
      announce(`Run B complete: ${expB.verdictLabel}. ${expB.countsLabel}. ${expB.summary}`);
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      const sc = activeScenario();
      switchScenario(sc.id);
      announce(`Reset ${sc.title} to Quick defaults.`);
    });
  }

  if (bannerResetBtn) {
    bannerResetBtn.addEventListener('click', () => {
      const sc = activeScenario();
      switchScenario(sc.id);
      announce(`Restarted ${sc.title} with current rules version ${sc.rulesVersion}.`);
    });
  }

  predictBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.prediction = btn.getAttribute('data-predict');
      render();
    });
  });

  function revealQuick(skipped) {
    stopPlayback();
    const sc = activeScenario();
    if (skipped) state.prediction = 'SKIP';
    state.revealed = true;
    state.atIndex = sc.checkpoints.length - 1;
    state.animateStep = sc.checkpoints.length - 1;
    const { traceA } = computeTraces();
    const expA = sc.explainRun(traceA);
    recordMetric('experiment_completed', {
      scenario: sc.id,
      view: 'quick',
      verdict: traceA.evaluation.verdict,
    });
    render();
    announce(`Run A complete: ${expA.verdictLabel}. ${expA.countsLabel}. ${expA.summary}`);
  }

  if (predictRunBtn) {
    predictRunBtn.addEventListener('click', () => revealQuick(false));
  }
  if (predictSkipBtn) {
    predictSkipBtn.addEventListener('click', () => revealQuick(true));
  }

  mobileAbBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRun = btn.getAttribute('data-mobile-run');
      render();
    });
  });

  mobileTabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      state.mobileTab = btn.getAttribute('data-mobile-tab');
      render();
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIdx =
          (idx + (e.key === 'ArrowRight' ? 1 : -1) + mobileTabBtns.length) %
          mobileTabBtns.length;
        mobileTabBtns[nextIdx].focus();
        state.mobileTab = mobileTabBtns[nextIdx].getAttribute('data-mobile-tab');
        render();
      }
    });
  });

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      stopPlayback();
      if (state.atIndex > 0) {
        state.atIndex -= 1;
        state.animateStep = state.atIndex;
        render();
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      stopPlayback();
      const sc = activeScenario();
      const maxIdx = state.revealed ? sc.checkpoints.length - 1 : 2;
      if (state.atIndex < maxIdx) {
        state.atIndex += 1;
        state.animateStep = state.atIndex;
        render();
      }
    });
  }

  if (restartBtn) {
    restartBtn.addEventListener('click', () => {
      stopPlayback();
      state.atIndex = 0;
      state.animateStep = 0;
      render();
    });
  }

  if (playBtn) {
    playBtn.addEventListener('click', () => {
      const sc = activeScenario();
      if (state.playing) {
        stopPlayback();
        render();
        return;
      }
      const maxIdx = state.revealed ? sc.checkpoints.length - 1 : 2;
      if (isReducedMotion()) {
        state.atIndex = maxIdx;
        render();
        return;
      }
      if (state.atIndex >= maxIdx) {
        state.atIndex = 0;
      }
      state.playing = true;
      state.animateStep = state.atIndex;
      render();
      state.playTimer = window.setInterval(() => {
        if (state.atIndex >= maxIdx) {
          stopPlayback();
          render();
          return;
        }
        state.atIndex += 1;
        state.animateStep = state.atIndex;
        render();
      }, 850);
    });
  }

  if (firstDiffBtn) {
    firstDiffBtn.addEventListener('click', () => {
      stopPlayback();
      const { sc, comparison } = computeTraces();
      if (comparison.hasDifference) {
        state.atIndex = comparison.firstDifferenceIndex;
        state.animateStep = state.atIndex;
        render();
        announce(`Jumped to first difference: ${sc.checkpoints[state.atIndex].label}.`);
      }
    });
  }

  // Delegate measurement for static collaboration & repository links outside the workspace
  document.querySelectorAll('[data-sb-repo]').forEach((link) => {
    link.addEventListener('click', () => {
      recordMetric('repo_click', {
        target: link.getAttribute('data-sb-repo'),
        surface: link.getAttribute('data-sb-surface') || 'collaboration_section',
      });
    });
  });

  document.querySelectorAll('[data-sb-collab]').forEach((link) => {
    link.addEventListener('click', () => {
      recordMetric('collaboration_interest', {
        channel: link.getAttribute('data-sb-collab'),
        surface: 'sandbox_page',
      });
    });
  });

  window.addEventListener('hashchange', () => {
    stopPlayback();
    applyParsedHash(window.location.hash);
    render();
  });

  // Expose read-only state hook for automated acceptance verification
  window.__SANDBOX_DEBUG__ = {
    getExport: () => {
      const { sc, traceA, traceB, comparison } = computeTraces();
      return buildExportPayload(
        sc.id,
        traceA,
        state.view === 'quick' ? null : traceB,
        state.view === 'quick' ? null : comparison
      );
    },
  };

  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
