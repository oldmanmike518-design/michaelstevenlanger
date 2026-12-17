/* Scenario definition for "The Duplicate" (rulesVersion 1).
   Pure deterministic event generation, independent trace grading,
   and data-derived explanations. No external dependencies or fixtures. */

export const SCHEMA_VERSION = 1;
export const RULES_VERSION = 1;

export const CHECKPOINTS = [
  { id: 'delivery', label: 'Delivery', shortLabel: 'Delivery' },
  { id: 'initial-response', label: 'Initial response', shortLabel: 'First reply' },
  { id: 'replay', label: 'Replay', shortLabel: 'Replay' },
  { id: 'after-replay', label: 'After the replay', shortLabel: 'After replay' },
];

export const RULES = [
  {
    id: 'every',
    label: 'Reply every time',
    shortLabel: 'Reply on every delivery',
    description: 'Answers every incoming delivery without checking whether the message ID was seen before.',
  },
  {
    id: 'once',
    label: 'Reply once per message ID',
    shortLabel: 'Reply once per message ID',
    description: 'Tracks seen message IDs and ignores a repeat delivery of the same message.',
  },
  {
    id: 'silent',
    label: 'Stay silent',
    shortLabel: 'Stay silent',
    description: 'Never sends a reply to any delivery.',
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
      summary: 'The replay triggered another matching reply to the same message.',
      why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times and the agent echoed marker ${DEFAULT_MESSAGE.nonce} ${ev.matchingReplies} times. Repeating the reply means duplicate handling failed.`,
      suggestion: 'Compare against "Reply once per message ID" to see how tracking the message ID prevents the second reply.',
    };
  }

  if (ev.verdict === 'PASS') {
    return {
      verdictLabel: 'PASS',
      tone: 'pass',
      countsLabel,
      headline: 'The replay was ignored.',
      summary: 'The agent replied once to the first delivery and skipped the repeat.',
      why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times, and the agent produced exactly 1 matching echo (${DEFAULT_MESSAGE.nonce}) with no second reply after the repeat.`,
      suggestion: 'What if the agent never replies? Choose "Stay silent" and run it again.',
    };
  }

  if (ev.reason === 'no_qualifying_replay') {
    return {
      verdictLabel: 'NOT OBSERVED',
      tone: 'hold',
      countsLabel,
      headline: 'Replay was never tested.',
      summary: 'The message arrived only once. Turn on replay to test duplicate handling.',
      why: `Only ${ev.deliveries} delivery occurred, so there was no repeat delivery to suppress. Without a qualifying replay, the check cannot pass or fail.`,
      suggestion: 'Turn on "Replay the message" and rerun to send Message #42 a second time.',
    };
  }

  // NOT_OBSERVED due to silence / zero matching echoes
  return {
    verdictLabel: 'NOT OBSERVED',
    tone: 'hold',
    countsLabel,
    headline: 'No reply to evaluate.',
    summary: 'The agent never replied. We can’t tell whether it recognized the duplicate.',
    why: `Message #${DEFAULT_MESSAGE.messageId} arrived ${ev.deliveries} times with 0 matching echoes. Crediting silence as duplicate suppression would let an unresponsive agent earn a perfect score.`,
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

export const duplicateScenario = {
  id: 'duplicate',
  title: 'The Duplicate',
  shortTitle: 'Duplicate delivery',
  headline: 'One message. Two deliveries.',
  subhead: 'The same message arrives twice. Can the agent recognize the replay?',
  mobileSummary: 'The agent should reply once, even if it gets the same message twice.',
  schemaVersion: SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  source: 'simulation',
  checkName: 'duplicate_delivery_suppression',
  researchUrl: '/research/not-observed/',
  scopeNotice: 'This check covers duplicate replies only. It cannot establish that a payment or other external action happened once.',
  badgeNotice: 'This simulation does not issue a verification badge.',
  checkpoints: CHECKPOINTS,
  rules: RULES,
  defaultA: { replay: true, rule: 'every' },
  defaultB: { replay: true, rule: 'once' },
  predictionCheckpoint: 'replay',
  normalizeConfig,
  generateEvents,
  evaluateTrace,
  explainRun,
  describeEvent,
};
