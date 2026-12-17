/* Full interactive controller for /sandbox/ (Milestone 1: The Duplicate).
   Pure vanilla ES module, strict CSP compliant (zero inline styles, zero innerHTML).
   All runs execute deterministically in the browser with zero network calls. */

import { getScenario, executeRun, buildExportPayload } from './engine.js';
import { compareRuns } from './compare.js';
import { checkpointIndex, describeEvent, ruleMeta } from './scenarios/duplicate.js';
import { encodeLinkState, parseLinkState } from './link-state.js';
import { renderSequenceDiagram } from './diagram.js';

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

function verdictIcon(verdict) {
  if (verdict === 'PASS') return '✓';
  if (verdict === 'FAIL') return '✕';
  return '○';
}

function init() {
  const root = document.getElementById('sandbox-app');
  if (!root || !scenario) return;

  function isReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Application state
  const state = {
    view: 'quick', // 'quick' | 'compare' | 'developer'
    configA: { ...scenario.defaultA },
    appliedB: { ...scenario.defaultB },
    draftB: { ...scenario.defaultB },
    activeRun: 'A', // 'A' | 'B' (used on mobile toggle & focus)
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

  function applyParsedHash(rawHash) {
    const parsed = parseLinkState(rawHash);
    state.view = parsed.state.view;
    state.configA = { replay: parsed.state.ar, rule: parsed.state.a };
    state.appliedB = { replay: parsed.state.br, rule: parsed.state.b };
    state.draftB = { replay: parsed.state.br, rule: parsed.state.b };
    state.activeRun = parsed.state.run;
    state.atIndex = checkpointIndex(parsed.state.at);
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

  applyParsedHash(window.location.hash);

  // DOM references
  const bannerEl = document.getElementById('sb-banner');
  const bannerMsgEl = document.getElementById('sb-banner-msg');
  const bannerResetBtn = document.getElementById('sb-banner-reset');
  const liveAnnouncer = document.getElementById('sb-announcer');

  const modeBtns = Array.from(document.querySelectorAll('[data-sb-view]'));
  const controlsRail = document.getElementById('sb-controls-rail');
  const replaySwitch = document.getElementById('sb-replay-switch');
  const replayRow = document.getElementById('sb-replay-row');
  const ruleRadioBtns = Array.from(document.querySelectorAll('[data-sb-rule]'));
  const pendingCallout = document.getElementById('sb-pending-callout');
  const runBtn = document.getElementById('sb-run-btn');
  const resetBtn = document.getElementById('sb-reset-btn');

  const stageTitle = document.getElementById('sb-stage-title');
  const stageSubtitle = document.getElementById('sb-stage-subtitle');
  const mobileAbWrap = document.getElementById('sb-mobile-ab');
  const mobileAbBtns = Array.from(document.querySelectorAll('[data-mobile-run]'));
  const compareGrid = document.getElementById('sb-compare-grid');

  const predictBox = document.getElementById('sb-predict-box');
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

  function hasPendingB() {
    return (
      state.draftB.replay !== state.appliedB.replay ||
      state.draftB.rule !== state.appliedB.rule
    );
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
    return {
      v: 1,
      scenario: 'duplicate',
      rules: 1,
      a: state.configA.rule,
      ar: state.configA.replay,
      b: state.appliedB.rule,
      br: state.appliedB.replay,
      view: state.view,
      run: state.activeRun,
      at: scenario.checkpoints[state.atIndex].id,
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
    const traceA = executeRun('duplicate', state.configA, 'A', { complete: true });
    const traceB = executeRun('duplicate', state.appliedB, 'B', { complete: true });
    const comparison = compareRuns(traceA, traceB, scenario.checkpoints);
    return { traceA, traceB, comparison };
  }

  function renderRunCard(runId, trace, comparison, opts) {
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
    ident.appendChild(el('span', 'sb-run-rule-name', ruleMeta(trace.config.rule).label));
    head.appendChild(ident);

    const replayTxt = isStale
      ? 'Out of date'
      : trace.config.replay
        ? 'Replay on'
        : 'Replay off';
    head.appendChild(el('span', 'sb-run-replay-tag', replayTxt));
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
      checkpoints: scenario.checkpoints,
      maxCheckpointIndex: pausedForPrediction ? 2 : state.atIndex,
      activeCheckpointIndex: state.atIndex,
      diffCheckpointIndex: showDiff,
      pausedForPrediction,
      animateStepIndex: state.animateStep,
    });
    card.appendChild(diagramBox);

    // Strictly do NOT render verdict or evaluation into DOM before reveal!
    if (!pausedForPrediction) {
      const isAtEnd = state.atIndex >= scenario.checkpoints.length - 1;
      const evalTrace = isAtEnd
        ? trace
        : executeRun('duplicate', trace.config, runId, {
            complete: false,
            maxEvents: trace.events.filter(
              (ev) => checkpointIndex(ev.checkpoint) <= state.atIndex
            ).length,
          });
      const exp = scenario.explainRun(evalTrace);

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
            ? 'Pending edits in Controls. Click Rerun Run B to update.'
            : exp.summary
        )
      );
      strip.appendChild(copy);
      card.appendChild(strip);
    }

    return card;
  }

  function renderTimeline(comparison) {
    if (!timelineStopsWrap) return;
    clear(timelineStopsWrap);

    const maxAllowed = state.revealed ? scenario.checkpoints.length - 1 : 2;

    scenario.checkpoints.forEach((cp, idx) => {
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
      firstDiffBtn.disabled = !canJump;
      firstDiffBtn.textContent = canJump
        ? `First difference (${scenario.checkpoints[comparison.firstDifferenceIndex].shortLabel})`
        : 'No observable difference';
    }
  }

  function renderExplanation(traceA, traceB, comparison) {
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
    const expA = scenario.explainRun(traceA);
    const expB = scenario.explainRun(traceB);

    // Optional prediction feedback (Quick mode only, after reveal)
    if (state.prediction && state.prediction !== 'SKIP') {
      const actual = traceA.evaluation.verdict;
      const matched = state.prediction === actual;
      const fb = el('div', 'sb-predict-feedback');
      const strong = el(
        'strong',
        '',
        matched ? 'Your prediction matched. ' : 'Different from your prediction. '
      );
      fb.appendChild(strong);
      fb.appendChild(
        document.createTextNode(
          `You predicted ${state.prediction.replace('_', ' ')}; Run A graded ${expA.verdictLabel}. Predictions are private and never affect scoring.`
        )
      );
      explainBox.appendChild(fb);
    }

    if (!isCompare) {
      // Quick completed explanation for Run A
      explainBox.appendChild(
        el('span', 'sb-explain-kicker', `${expA.verdictLabel} · ${expA.countsLabel}`)
      );
      explainBox.appendChild(el('h3', 'sb-explain-title', expA.headline));
      explainBox.appendChild(el('p', 'sb-explain-text', expA.why));

      const actions = el('div', 'sb-result-actions');
      const cmpBtn = el(
        'button',
        'btn btn-primary',
        'Compare against Run B (Once per ID)'
      );
      cmpBtn.type = 'button';
      cmpBtn.addEventListener('click', () => {
        stopPlayback();
        state.view = 'compare';
        state.activeRun = 'B';
        state.atIndex = 3;
        state.animateStep = 3;
        state.mobileTab = 'explanation';
        render();
        announce(
          `Comparison ready. Run A: ${expA.verdictLabel}. Run B: ${expB.verdictLabel}. ${comparison.summary}`
        );
      });
      actions.appendChild(cmpBtn);

      const silentBtn = el('button', 'btn btn-ghost', 'Try Stay silent next');
      silentBtn.type = 'button';
      silentBtn.addEventListener('click', () => {
        stopPlayback();
        state.view = 'compare';
        state.draftB = { replay: true, rule: 'silent' };
        state.appliedB = { replay: true, rule: 'silent' };
        state.activeRun = 'B';
        state.atIndex = 3;
        state.animateStep = 3;
        state.mobileTab = 'explanation';
        render();
        announce('Run B updated to Stay silent: Not observed, zero matching replies.');
      });
      actions.appendChild(silentBtn);
      explainBox.appendChild(actions);
    } else {
      // Compare / Developer explanation
      const focusExp = scenario.explainRun(focusTrace);
      explainBox.appendChild(
        el(
          'span',
          'sb-explain-kicker',
          `Comparison · Run A (${expA.verdictLabel}) vs. Run B (${expB.verdictLabel})`
        )
      );
      explainBox.appendChild(el('h3', 'sb-explain-title', comparison.summary));
      explainBox.appendChild(el('p', 'sb-explain-text', comparison.detail));
      explainBox.appendChild(
        el(
          'p',
          'sb-explain-text',
          `Run ${focusTrace.runId} (${ruleMeta(focusTrace.config.rule).label}): ${focusExp.why}`
        )
      );

      // Next useful change tip
      const tip = el('div', 'sb-explain-tip');
      tip.appendChild(el('span', 'sb-tip-icon', 'i'));
      let tipText = focusExp.suggestion;
      if (
        state.appliedB.rule === 'once' &&
        state.appliedB.replay &&
        state.configA.rule === 'every'
      ) {
        tipText =
          'What if the agent never replies? Choose "Stay silent" for Run B and rerun it to see why silence scores Not observed.';
      }
      tip.appendChild(el('span', '', tipText));
      explainBox.appendChild(tip);

      // Actions: Share comparison, Try another rule, quiet GitHub Star link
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
        const firstRuleBtn = document.querySelector('[data-sb-rule]');
        if (firstRuleBtn) firstRuleBtn.focus();
      });
      actions.appendChild(tryBtn);

      const starLink = el(
        'a',
        'project-link',
        '☆ Star on GitHub'
      );
      starLink.href = 'https://github.com/oldmanmike518-design/agent-sandbox';
      starLink.target = '_blank';
      starLink.rel = 'noopener noreferrer';
      starLink.appendChild(el('span', 'sr-only', ' (opens in a new tab)'));
      actions.appendChild(starLink);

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

    const scope = el(
      'p',
      'sb-scope-foot',
      `${scenario.scopeNotice} ${scenario.badgeNotice}`
    );
    explainBox.appendChild(scope);
  }

  function renderDeveloperTranscript(traceA, traceB, comparison) {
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
          'Showing events observed before reveal. Complete or skip the prediction to inspect the post-replay event, evaluation reason, and JSON export.'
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
    const maxRow = state.revealed ? scenario.checkpoints.length - 1 : 2;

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
      tdA.appendChild(el('div', '', describeEvent(row.eventA)));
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
        tdB.appendChild(el('div', '', describeEvent(row.eventB)));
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
        const payload = buildExportPayload(
          'duplicate',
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
        a.download = `agent-sandbox-duplicate-${state.view === 'quick' ? 'run-a' : 'compare'}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      devActions.appendChild(dlBtn);

      const howLink = el('a', 'project-link', 'How this check works');
      howLink.href = scenario.researchUrl;
      devActions.appendChild(howLink);
      devBody.appendChild(devActions);
    }
  }

  function render() {
    const { traceA, traceB, comparison } = computeTraces();
    const pendingB = hasPendingB();
    const isQuick = state.view === 'quick';
    const pausedForPrediction = isQuick && !state.revealed;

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

    // Left controls rail (editing Run B)
    if (controlsRail) {
      controlsRail.setAttribute(
        'data-mobile-tab-active',
        isQuick || state.mobileTab === 'controls' ? 'true' : 'false'
      );
    }
    if (replaySwitch) {
      replaySwitch.setAttribute('aria-checked', state.draftB.replay ? 'true' : 'false');
    }
    if (replayRow) {
      replayRow.classList.toggle('sb-changed', state.draftB.replay !== state.appliedB.replay);
    }
    ruleRadioBtns.forEach((btn) => {
      const r = btn.getAttribute('data-sb-rule');
      const selected = r === state.draftB.rule;
      btn.setAttribute('aria-checked', selected ? 'true' : 'false');
      btn.classList.toggle('sb-changed', selected && state.draftB.rule !== state.appliedB.rule);
    });
    if (pendingCallout) {
      pendingCallout.hidden = !pendingB;
    }
    if (runBtn) {
      runBtn.textContent = pendingB
        ? 'Rerun Run B with changes'
        : isQuick
          ? 'Run comparison (A vs. B)'
          : 'Rerun Run B';
    }

    // Stage header
    if (stageTitle) {
      stageTitle.textContent = isQuick
        ? pausedForPrediction
          ? 'Run A · Make a prediction'
          : 'Run A · Result'
        : 'Compare runs';
    }
    if (stageSubtitle) {
      if (isQuick) {
        stageSubtitle.textContent = `Rule: ${ruleMeta(state.configA.rule).shortLabel}`;
      } else if (state.configA.replay === state.appliedB.replay) {
        stageSubtitle.textContent =
          state.configA.rule === state.appliedB.rule
            ? 'Same input / Same reply rule'
            : 'Same input / Different reply rules';
      } else {
        stageSubtitle.textContent = 'Different replay setting';
      }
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
        renderRunCard('A', traceA, comparison, {
          isStale: false,
          pausedForPrediction,
          hiddenOnMobile: !isQuick && state.activeRun !== 'A',
        })
      );

      if (!isQuick) {
        compareGrid.appendChild(
          renderRunCard('B', traceB, comparison, {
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
      predictBtns.forEach((btn) => {
        const val = btn.getAttribute('data-predict');
        btn.setAttribute('aria-pressed', val === state.prediction ? 'true' : 'false');
      });
    }

    // Timeline box
    if (timelineBox) {
      timelineBox.hidden = pausedForPrediction;
      if (!pausedForPrediction) {
        renderTimeline(comparison);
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

    renderExplanation(traceA, traceB, comparison);
    renderDeveloperTranscript(traceA, traceB, comparison);
    syncHash();
    state.animateStep = -1;
  }

  // Event bindings
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      stopPlayback();
      const targetView = btn.getAttribute('data-sb-view');
      state.view = targetView;
      if (targetView !== 'quick' && !state.revealed) {
        state.revealed = true;
        state.atIndex = 3;
      }
      if (targetView === 'developer') {
        state.mobileTab = 'transcript';
      }
      render();
    });
  });

  if (replaySwitch) {
    replaySwitch.addEventListener('click', () => {
      state.draftB.replay = !state.draftB.replay;
      render();
    });
  }

  ruleRadioBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftB.rule = btn.getAttribute('data-sb-rule');
      render();
    });
  });

  if (runBtn) {
    runBtn.addEventListener('click', () => {
      stopPlayback();
      state.warning = null;
      state.appliedB = { ...state.draftB };
      state.view = state.view === 'developer' ? 'developer' : 'compare';
      state.revealed = true;
      state.activeRun = 'B';
      state.atIndex = 3;
      state.animateStep = 3;
      state.mobileTab = 'explanation';
      const { traceB } = computeTraces();
      const expB = scenario.explainRun(traceB);
      render();
      announce(`Run B complete: ${expB.verdictLabel}. ${expB.countsLabel}. ${expB.summary}`);
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      stopPlayback();
      state.warning = null;
      state.configA = { ...scenario.defaultA };
      state.appliedB = { ...scenario.defaultB };
      state.draftB = { ...scenario.defaultB };
      state.view = 'quick';
      state.activeRun = 'A';
      state.atIndex = 2;
      state.revealed = false;
      state.prediction = null;
      state.shareOpen = false;
      state.mobileTab = 'explanation';
      render();
      announce('Reset to Quick defaults.');
    });
  }

  if (bannerResetBtn) {
    bannerResetBtn.addEventListener('click', () => {
      stopPlayback();
      state.warning = null;
      state.warningDetail = null;
      state.configA = { ...scenario.defaultA };
      state.appliedB = { ...scenario.defaultB };
      state.draftB = { ...scenario.defaultB };
      state.view = 'quick';
      state.activeRun = 'A';
      state.atIndex = 2;
      state.revealed = false;
      state.prediction = null;
      render();
      announce('Restarted with current rules version 1.');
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
    if (skipped) state.prediction = 'SKIP';
    state.revealed = true;
    state.atIndex = 3;
    state.animateStep = 3;
    const { traceA } = computeTraces();
    const expA = scenario.explainRun(traceA);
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
      const maxIdx = state.revealed ? scenario.checkpoints.length - 1 : 2;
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
      if (state.playing) {
        stopPlayback();
        render();
        return;
      }
      const maxIdx = state.revealed ? scenario.checkpoints.length - 1 : 2;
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
      const { comparison } = computeTraces();
      if (comparison.hasDifference) {
        state.atIndex = comparison.firstDifferenceIndex;
        state.animateStep = state.atIndex;
        render();
        announce(`Jumped to first difference: ${scenario.checkpoints[state.atIndex].label}.`);
      }
    });
  }

  window.addEventListener('hashchange', () => {
    stopPlayback();
    applyParsedHash(window.location.hash);
    render();
  });

  // Expose read-only state hook for automated acceptance verification
  window.__SANDBOX_DEBUG__ = {
    getExport: () => {
      const { traceA, traceB, comparison } = computeTraces();
      return buildExportPayload(
        'duplicate',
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
