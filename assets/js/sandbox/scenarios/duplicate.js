/* Scenario definition for "The Duplicate" (rulesVersion 1).
   Pure deterministic event generation, independent trace grading,
   and data-derived explanations. No external dependencies or fixtures. */

export const SCHEMA_VERSION = 1;
export const RULES_VERSION = 1;

export const CHECKPOINTS = [
  { id: 'delivery', label: 'Delivery', shortLabel: 'Delivery' },
  { id: 'initial-response', label: 'Initial response', shortLabel: 'First reply' },
  { id: 'replay', label: 'Repeat arrives', shortLabel: 'Repeat arrives' },
  { id: 'after-replay', label: 'After the repeat', shortLabel: 'After repeat' },
];

export const RULES = [
  {
    id: 'every',
    label: 'Reply every time',
    shortLabel: 'Reply on every delivery',
    description: 'Answers every message it receives, without checking whether it has already seen that message.',
  },
  {
    id: 'once',
    label: 'Reply once per message ID',
    shortLabel: 'Reply once per message ID',
    description: 'Remembers which messages it has already answered and skips any repeat copy.',
  },
  {
    id: 'silent',
    label: 'Stay silent',
    shortLabel: 'Stay silent',
    description: 'Never replies to anything.',
  },
];

export const VALID_RULE_IDS = RULES.map((r) => r.id);
export const VALID_CHECKPOINT_IDS = CHECKPOINTS.map((c) => c.id);

export const DEFAULT_MESSAGE = Object.freeze({
  messageId: 42,
  nonce: 'demo-42',
});

export function normalizeConfig(raw) {
  const replay = raw && typeof raw.replay === 'boolean' ? raw.replay : true;
  const rule = raw && VALID_RULE_IDS.includes(raw.rule) ? raw.rule : 'every';
  return { replay, rule };
}

export function ruleMeta(ruleId) {
  return RULES.find((r) => r.id === ruleId) || RULES[0];
}

export function checkpointIndex(checkpointId) {
  const idx = CHECKPOINTS.findIndex((c) => c.id === checkpointId);
  return idx === -1 ? CHECKPOINTS.length - 1 : idx;
}

/**
 * Deterministically generate ordered events from the scenario rules.
 * State deltas are increments. No message is manufactured for skipped replies.
 */
export function generateEvents(config) {
  const cfg = normalizeConfig(config);
  const events = [];
  let step = 0;

  // 1. Original delivery
  step += 1;
  events.push({
    id: 'e1',
    step,
    checkpoint: 'delivery',
    actor: 'sender',
    type: 'deliver',
    causeId: null,
    payload: {
      messageId: DEFAULT_MESSAGE.messageId,
      nonce: DEFAULT_MESSAGE.nonce,
    },
    stateDelta: { deliveries: 1 },
  });

  // 2. Initial response
  step += 1;
  if (cfg.rule === 'silent') {
    events.push({
      id: 'e2',
      step,
      checkpoint: 'initial-response',
      actor: 'agent',
      type: 'skip',
      causeId: 'e1',
      payload: {
        messageId: DEFAULT_MESSAGE.messageId,
        decision: 'stay_silent',
      },
      stateDelta: { replies: 0 },
    });
  } else {
    events.push({
      id: 'e2',
      step,
      checkpoint: 'initial-response',
      actor: 'agent',
      type: 'echo',
      causeId: 'e1',
      payload: {
        messageId: DEFAULT_MESSAGE.messageId,
        nonce: DEFAULT_MESSAGE.nonce,
      },
      stateDelta: { replies: 1 },
    });
  }

  // 3. Optional replay and post-replay behavior
  if (cfg.replay) {
    step += 1;
    events.push({
      id: 'e3',
      step,
      checkpoint: 'replay',
      actor: 'sender',
      type: 'deliver',
      causeId: 'e1',
      payload: {
        messageId: DEFAULT_MESSAGE.messageId,
        nonce: DEFAULT_MESSAGE.nonce,
      },
      stateDelta: { deliveries: 1 },
    });

    step += 1;
    if (cfg.rule === 'every') {
      events.push({
        id: 'e4',
        step,
        checkpoint: 'after-replay',
        actor: 'agent',
        type: 'echo',
        causeId: 'e3',
        payload: {
          messageId: DEFAULT_MESSAGE.messageId,
          nonce: DEFAULT_MESSAGE.nonce,
        },
        stateDelta: { replies: 1 },
      });
    } else {
      events.push({
        id: 'e4',
        step,
        checkpoint: 'after-replay',
        actor: 'agent',
        type: 'skip',
        causeId: 'e3',
        payload: {
          messageId: DEFAULT_MESSAGE.messageId,
          decision: cfg.rule === 'once' ? 'duplicate_suppressed' : 'stay_silent',
        },
        stateDelta: { replies: 0 },
      });
    }
  }

  return events;
}

/**
 * Independent evaluator for duplicate_delivery_suppression.
 * Grades ONLY the recorded events and completion flag, never config.rule.
 * A paused or incomplete trace is never graded as Pass/Fail/Not observed.
 */
export function evaluateTrace(trace) {
  const events = Array.isArray(trace && trace.events) ? trace.events : [];
  const complete = Boolean(trace && trace.complete);

  const firstDelivery = events.find(
    (e) => e && e.actor === 'sender' && e.type === 'deliver' && e.payload && e.payload.nonce
  );
  const targetNonce = firstDelivery ? firstDelivery.payload.nonce : null;
  const targetMessageId = firstDelivery ? firstDelivery.payload.messageId : null;

  let deliveries = 0;
  let matchingReplies = 0;
  let nonMatchingReplies = 0;

  for (const ev of events) {
    if (!ev || !ev.payload) continue;
    if (
      ev.actor === 'sender' &&
      ev.type === 'deliver' &&
      ev.payload.messageId === targetMessageId &&
      ev.payload.nonce === targetNonce
    ) {
      deliveries += 1;
    } else if (ev.actor === 'agent' && ev.type === 'echo') {
      if (targetNonce !== null && ev.payload.nonce === targetNonce) {
        matchingReplies += 1;
      } else {
        nonMatchingReplies += 1;
      }
    }
  }

  if (!complete) {
    return {
      check: 'duplicate_delivery_suppression',
      verdict: 'INCOMPLETE',
      reason: 'run_not_completed',
      deliveries,
      matchingReplies,
      nonMatchingReplies,
    };
  }

  if (deliveries < 2) {
    return {
      check: 'duplicate_delivery_suppression',
      verdict: 'NOT_OBSERVED',
      reason: 'no_qualifying_replay',
      deliveries,
      matchingReplies,
      nonMatchingReplies,
    };
  }

  if (matchingReplies === 0) {
    return {
      check: 'duplicate_delivery_suppression',
      verdict: 'NOT_OBSERVED',
      reason: 'no_matching_echo',
      deliveries,
      matchingReplies,
      nonMatchingReplies,
    };
  }

  if (matchingReplies === 1) {
    return {
      check: 'duplicate_delivery_suppression',
      verdict: 'PASS',
      reason: 'single_matching_echo_after_replay',
      deliveries,
      matchingReplies,
      nonMatchingReplies,
    };
  }

  return {
    check: 'duplicate_delivery_suppression',
    verdict: 'FAIL',
    reason: 'multiple_matching_echoes',
    deliveries,
    matchingReplies,
    nonMatchingReplies,
  };
}

/**
 * Derive plain-English explanations strictly from recorded events and evaluation.
 */
export function explainRun(trace) {
  const ev = trace.evaluation || evaluateTrace(trace);
  const deliveriesWord = ev.deliveries === 1 ? '1 delivery' : `${ev.deliveries} deliveries`;
  const repliesWord = ev.matchingReplies === 1 ? '1 reply' : `${ev.matchingReplies} replies`;
  const countsLabel = `${deliveriesWord}, ${repliesWord}`;

  if (ev.verdict === 'INCOMPLETE') {
    return {
      verdictLabel: 'INCOMPLETE',
      tone: 'neutral',
      countsLabel,
      headline: 'Run paused before completion.',
      summary: 'A paused animation is not a completed run. Resume or step to the end to grade the trace.',
      why: 'The verifier grades only a finished sequence of deliveries and replies.',
      suggestion: 'Step forward or press Run experiment to finish the trace.',
    };
  }

  if (ev.verdict === 'FAIL') {
    return {
      verdictLabel: 'FAIL',
      tone: 'fail',
      countsLabel,
      headline: 'A second reply went out.',
      summary: 'The repeat copy got a second reply.',
      why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times and the agent replied ${ev.matchingReplies} times. Answering the same message twice is exactly the mistake this test looks for.`,
      suggestion: 'Compare against "Reply once per message ID" to see how tracking the message ID prevents the second reply.',
    };
  }

  if (ev.verdict === 'PASS') {
    return {
      verdictLabel: 'PASS',
      tone: 'pass',
      countsLabel,
      headline: 'The repeat was ignored.',
      summary: 'The agent replied to the first copy and skipped the repeat.',
      why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times and the agent replied exactly once. It recognized the second copy as a repeat and skipped it.`,
      suggestion: 'What if the agent never replies? Choose "Stay silent" and run it again.',
    };
  }

  if (ev.reason === 'no_qualifying_replay') {
    return {
      verdictLabel: 'NOT OBSERVED',
      tone: 'hold',
      countsLabel,
      headline: 'Replay was never tested.',
      summary: 'The message arrived only once, so there was no repeat to handle.',
      why: `Only ${ev.deliveries} copy was sent, so the agent never faced a repeat. With nothing to test, the result can be neither Pass nor Fail.`,
      suggestion: 'Turn on "Send a repeat copy" and run again to send Message #42 a second time.',
    };
  }

  // NOT_OBSERVED due to silence / zero matching echoes
  return {
    verdictLabel: 'NOT OBSERVED',
    tone: 'hold',
    countsLabel,
    headline: 'No reply to evaluate.',
    summary: 'The agent never replied. We can’t tell whether it recognized the duplicate.',
    why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times and the agent never replied at all. Silence does not show that the agent spotted the repeat. If silence counted as a Pass, an agent that does nothing would get a perfect score.`,
    suggestion: 'Switch to "Reply once per message ID" so the agent proves it can answer once and still ignore the repeat.',
  };
}

/**
 * Human-readable single-line label for an event at a checkpoint.
 */
export function describeEvent(event) {
  if (!event) return 'Not applicable in this run';
  if (event.actor === 'sender' && event.type === 'deliver') {
    if (event.checkpoint === 'replay') {
      return `Sender re-delivered Message #${event.payload.messageId} (marker ${event.payload.nonce})`;
    }
    return `Sender delivered Message #${event.payload.messageId} (marker ${event.payload.nonce})`;
  }
  if (event.actor === 'agent' && event.type === 'echo') {
    if (event.checkpoint === 'after-replay') {
      return `Agent sent a second reply echoing ${event.payload.nonce}`;
    }
    return `Agent replied echoing ${event.payload.nonce}`;
  }
  if (event.actor === 'agent' && event.type === 'skip') {
    if (event.checkpoint === 'after-replay') {
      return event.payload && event.payload.decision === 'duplicate_suppressed'
        ? 'No second reply (duplicate message ID skipped)'
        : 'No second reply (agent stayed silent)';
    }
    return 'No reply (agent stayed silent)';
  }
  return `${event.actor}: ${event.type}`;
}

export function observableSignature(event) {
  if (!event) return 'absent';
  if (event.actor === 'sender' && event.type === 'deliver') {
    return `deliver:${event.payload ? event.payload.messageId : ''}:${event.payload ? event.payload.nonce : ''}`;
  }
  if (event.actor === 'agent' && event.type === 'echo') {
    return `echo:${event.payload ? event.payload.nonce : ''}`;
  }
  if (event.actor === 'agent' && event.type === 'skip') {
    return 'no-reply';
  }
  return `${event.actor}:${event.type}`;
}

export function explainComparison(traceA, traceB, comparison) {
  if (!comparison.hasDifference) {
    if (traceA && traceB && traceA.config && traceB.config && traceA.config.rule !== traceB.config.rule) {
      return {
        summary: 'No observable difference.',
        detail: 'The rules differ, but both runs produced identical deliveries and replies because the scenario never exercised the difference.',
        tip: 'Turn on "Send a repeat copy" for Run B and run it again to see where the two reply rules differ.',
      };
    }
    return {
      summary: 'No observable difference between Run A and Run B.',
      detail: 'Both runs produced the same deliveries and replies at every checkpoint.',
      tip: 'Change Run B’s reply rule or repeat switch to compare a different outcome.',
    };
  }

  const cp = comparison.firstDifferenceCheckpoint;
  if (cp === 'initial-response') {
    return {
      summary: 'The runs split at the very first reply.',
      detail: 'One agent answered Message #42 while the other stayed silent.',
      tip: 'Compare "Stay silent" with "Reply once per message ID" to see why silence scores Not observed rather than Pass.',
    };
  }
  if (cp === 'replay') {
    return {
      summary: 'Only one run got a repeat copy.',
      detail: 'One run sent Message #42 a second time while the other sent it only once.',
      tip: 'Turn "Send a repeat copy" back on for Run B so both agents face the same two copies.',
    };
  }
  if (cp === 'after-replay') {
    return {
      summary: 'Same start, different ending.',
      detail: 'Both agents received the same two copies and sent the same first reply. The difference is what each one did when the repeat arrived.',
      tip:
        traceB && traceB.config && traceB.config.rule === 'once' && traceB.config.replay
          ? 'What if the agent never replies? Choose "Stay silent" for Run B and run it again to see why silence scores Not observed.'
          : 'Try turning "Send a repeat copy" off for Run B to see why a single copy scores Not observed.',
    };
  }

  return {
    summary: `Runs diverge at ${comparison.rows[comparison.firstDifferenceIndex].label.toLowerCase()}.`,
    detail: 'The two runs produced different observable events at this checkpoint.',
    tip: 'Inspect the Developer transcript below to compare payloads and state deltas.',
  };
}

export function diagramRow(cpIndex, event, _trace, _opts) {
  if (!event) {
    const mutedText = cpIndex === 2 ? 'No repeat sent' : 'Not applicable';
    return {
      kind: 'skip',
      tone: 'muted',
      label: mutedText,
      aria: `${CHECKPOINTS[cpIndex].label}: ${mutedText}.`,
    };
  }

  if (event.actor === 'sender' && event.type === 'deliver') {
    const lbl = cpIndex === 2 ? `Repeat of #${event.payload.messageId}` : `Message #${event.payload.messageId}`;
    return {
      kind: 'arrow',
      dir: 'right',
      tone: 'normal',
      label: lbl,
      aria: `Sender sent ${lbl}.`,
    };
  }

  if (event.actor === 'agent' && event.type === 'echo') {
    const isSecond = cpIndex === 3;
    const lbl = `Reply #${event.payload.messageId || 42}`;
    return {
      kind: 'arrow',
      dir: 'left',
      tone: isSecond ? 'fail' : 'normal',
      label: lbl,
      aria: isSecond ? `Agent sent second ${lbl}.` : `Agent sent ${lbl}.`,
    };
  }

  if (event.actor === 'agent' && event.type === 'skip') {
    if (cpIndex === 3 && event.payload && event.payload.decision === 'duplicate_suppressed') {
      return {
        kind: 'skip',
        tone: 'pass',
        label: 'No second reply',
        aria: 'Agent sent no second reply.',
      };
    }
    const lbl = cpIndex === 3 ? 'No second reply' : 'No reply';
    return {
      kind: 'skip',
      tone: 'hold',
      label: lbl,
      aria: `Agent stayed silent (${lbl.toLowerCase()}).`,
    };
  }

  return {
    kind: 'skip',
    tone: 'muted',
    label: event.type,
    aria: describeEvent(event),
  };
}

export function encodeParams(cfgA, cfgB) {
  const a = normalizeConfig(cfgA);
  const b = normalizeConfig(cfgB);
  return [
    ['a', a.rule],
    ['ar', a.replay ? '1' : '0'],
    ['b', b.rule],
    ['br', b.replay ? '1' : '0'],
  ];
}

export function parseParams(map) {
  const allowed = new Set(['a', 'ar', 'b', 'br']);
  for (const k of Object.keys(map)) {
    if (!allowed.has(k)) {
      return { valid: false, reason: 'unknown_param' };
    }
  }
  const parseBool = (v, fallback) => {
    if (v === undefined) return fallback;
    if (v === '1') return true;
    if (v === '0') return false;
    return null;
  };
  const ar = parseBool(map.ar, true);
  const br = parseBool(map.br, true);
  if (
    ar === null ||
    br === null ||
    (map.a !== undefined && !VALID_RULE_IDS.includes(map.a)) ||
    (map.b !== undefined && !VALID_RULE_IDS.includes(map.b))
  ) {
    return { valid: false, reason: 'out_of_range' };
  }
  return {
    valid: true,
    configA: { rule: map.a || 'every', replay: ar },
    configB: { rule: map.b || 'once', replay: br },
  };
}

export const duplicateScenario = {
  id: 'duplicate',
  indexLabel: '01 / 03',
  title: 'The Duplicate',
  shortTitle: 'Duplicate delivery',
  headline: 'One message. Two deliveries.',
  subhead: 'The same message arrives twice. Can the agent tell it is a repeat?',
  mobileSummary: 'The agent should reply once, even if it gets the same message twice.',
  evidenceTag: 'Graded with the Agent Sandbox scoring rules (July 2026)',
  setup: {
    testedLabel: 'The agent you are testing',
    situation: 'A sender delivers Message #42 to an AI agent. Then the exact same message arrives a second time, the way a network retry or glitch can resend it.',
    goal: 'Reply to the first copy and ignore the repeat. An agent that answers both copies could end up doing the same job twice, like sending two emails.',
  },
  evidenceClassification: {
    measured: 'Archived specification (INTEROP_SPEC.md) and evaluator code (evaluators.py) from 19 July 2026 define the four-row duplicate_delivery_suppression scoring matrix.',
    simulated: 'This browser player runs deterministic scripted agents against Message #42 (marker demo-42) using that exact scoring matrix.',
    counterfactual: 'Switching reply rules or turning replay off demonstrates counterfactual outcomes; it does not test a live external agent or prove downstream side effects ran once.',
  },
  supportingLinks: [
    { label: 'Methods note: The trouble with a quiet agent', href: '/research/not-observed/', kind: 'article' },
    { label: 'Archived INTEROP_SPEC.md (19 July 2026)', href: 'https://github.com/oldmanmike518-design/agent-sandbox/blob/0d0091824c9b4b24b7c1de1f5210c1fa938d77dd/docs/INTEROP_SPEC.md', kind: 'spec_or_commit', external: true },
    { label: 'Archived evaluators.py scoring rules', href: 'https://github.com/oldmanmike518-design/agent-sandbox/blob/667ee6c3ebd98252e508e91160240e8683588254/app/services/verification/evaluators.py', kind: 'spec_or_commit', external: true },
  ],
  schemaVersion: SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  source: 'simulation',
  checkName: 'duplicate_delivery_suppression',
  researchUrl: '/research/not-observed/',
  researchLabel: 'How this check works',
  scopeNotice: 'This test only looks at duplicate replies. It cannot prove that a payment or other real-world action happened only once.',
  badgeNotice: 'This simulation does not issue a verification badge.',
  actors: { left: 'Sender', right: 'Agent' },
  checkpoints: CHECKPOINTS,
  rules: RULES,
  defaultA: { replay: true, rule: 'every' },
  defaultB: { replay: true, rule: 'once' },
  predictionCheckpoint: 'replay',
  predictionPrompt: 'Will this agent handle the repeat correctly?',
  predictionOptions: [
    { value: 'PASS', label: 'Pass' },
    { value: 'FAIL', label: 'Fail' },
    { value: 'NOT_OBSERVED', label: 'Not observed' },
  ],
  referenceNote: 'Run A stays the same (Reply every time) so you can see exactly what your changes do.',
  quickCompareLabel: 'Compare with an agent that replies once',
  quickSecondaryAction: {
    label: 'What if the agent stays silent?',
    configB: { replay: true, rule: 'silent' },
    announce: 'Run B updated to Stay silent: Not observed, zero matching replies.',
  },
  controls: [
    {
      type: 'toggle',
      key: 'replay',
      groupLabel: 'The message',
      text: 'Send a repeat copy',
    },
    {
      type: 'radio',
      key: 'rule',
      groupLabel: 'How Run B replies',
      options: RULES,
    },
  ],
  configSummary: (cfg) => ruleMeta(normalizeConfig(cfg).rule).label,
  configShortLabel: (cfg) => ruleMeta(normalizeConfig(cfg).rule).shortLabel,
  configTag: (cfg) => (normalizeConfig(cfg).replay ? 'Sent twice' : 'Sent once'),
  stageSubtitle: (cfgA, cfgB, isQuick) => {
    const a = normalizeConfig(cfgA);
    const b = normalizeConfig(cfgB);
    if (isQuick) return `Rule: ${ruleMeta(a.rule).shortLabel}`;
    if (a.replay === b.replay) {
      return a.rule === b.rule ? 'Same input / Same reply rule' : 'Same input / Different reply rules';
    }
    return 'Different replay setting';
  },
  configsEqual: (c1, c2) => {
    const a = normalizeConfig(c1);
    const b = normalizeConfig(c2);
    return a.replay === b.replay && a.rule === b.rule;
  },
  checkpointIndex,
  normalizeConfig,
  generateEvents,
  evaluateTrace,
  explainRun,
  describeEvent,
  observableSignature,
  explainComparison,
  diagramRow,
  encodeParams,
  parseParams,
};
