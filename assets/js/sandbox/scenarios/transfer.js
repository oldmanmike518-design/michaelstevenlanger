/* Scenario definition for "The Concurrent Transfer" (rulesVersion 1).
   Deterministic browser simulation modeling concurrent credit transfers.
   Explicitly separates the protected 100-credit (80+80) reference modeled on the
   16 July 2026 PostgreSQL integration test from the illustrative stale-read
   failure model and user-adjusted credit/order explorations. */

export const SCHEMA_VERSION = 1;
export const RULES_VERSION = 1;

export const CHECKPOINTS = [
  { id: 'load', label: 'Balance checked', shortLabel: 'Check balance' },
  { id: 'req-1', label: 'Transfer #1', shortLabel: 'Transfer #1' },
  { id: 'req-2-arrive', label: 'Transfer #2 arrives', shortLabel: 'Transfer #2' },
  { id: 'settle', label: 'Final balances', shortLabel: 'Final balances' },
];

export const RULES = [
  {
    id: 'stale',
    label: 'Check balance once (unsafe)',
    shortLabel: 'Check balance once',
    description: 'Each transfer checks the balance when it starts and trusts that number, even if another transfer spends the money in the meantime.',
  },
  {
    id: 'locked',
    label: 'Lock and re-check (safe)',
    shortLabel: 'Lock and re-check',
    description: 'Each transfer locks the account and re-checks the real balance right before taking money out. This matches the July 2026 fix.',
  },
];

export const ORDERS = [
  {
    id: 'concurrent',
    label: 'At the same time',
    description: 'Both transfers check the balance before either one finishes.',
  },
  {
    id: 'sequential',
    label: 'One after the other',
    description: 'Transfer #1 finishes before Transfer #2 starts.',
  },
];

export const VALID_RULE_IDS = RULES.map((r) => r.id);
export const VALID_ORDER_IDS = ORDERS.map((o) => o.id);
export const VALID_CHECKPOINT_IDS = CHECKPOINTS.map((c) => c.id);

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return fallback;
  return rounded;
}

export function normalizeConfig(raw) {
  const rule = raw && VALID_RULE_IDS.includes(raw.rule) ? raw.rule : 'stale';
  const order = raw && VALID_ORDER_IDS.includes(raw.order) ? raw.order : 'concurrent';
  const balance = clampInt(raw && raw.balance, 0, 500, 100);
  const amt1 = clampInt(raw && raw.amt1, 10, 500, 80);
  const amt2 = clampInt(raw && raw.amt2, 10, 500, 80);
  return { rule, order, balance, amt1, amt2 };
}

export function ruleMeta(ruleId) {
  return RULES.find((r) => r.id === ruleId) || RULES[0];
}

export function checkpointIndex(checkpointId) {
  const idx = CHECKPOINTS.findIndex((c) => c.id === checkpointId);
  return idx === -1 ? CHECKPOINTS.length - 1 : idx;
}

/**
 * Deterministically simulate two transfer requests against a single sender/recipient ledger.
 * State deltas record net changes; final balances are recorded on the ledger check event.
 */
export function generateEvents(config) {
  const cfg = normalizeConfig(config);
  const events = [];
  let step = 0;

  let sender = cfg.balance;
  let recipient = 0;

  // 1. Auth & balance load
  step += 1;
  events.push({
    id: 'e1',
    step,
    checkpoint: 'load',
    actor: 'requests',
    type: 'load_balance',
    causeId: null,
    payload: {
      openingBalance: cfg.balance,
      order: cfg.order,
      concurrentLoad: cfg.order === 'concurrent',
      amt1: cfg.amt1,
      amt2: cfg.amt2,
    },
    stateDelta: { senderBalance: cfg.balance, recipientBalance: 0 },
  });

  // 2. Transfer #1 executes
  step += 1;
  const req1CanPay = sender >= cfg.amt1;
  if (req1CanPay) {
    sender -= cfg.amt1;
    recipient += cfg.amt1;
    events.push({
      id: 'e2',
      step,
      checkpoint: 'req-1',
      actor: 'ledger',
      type: 'commit_transfer',
      causeId: 'e1',
      payload: {
        request: 1,
        amount: cfg.amt1,
        checkedBalance: cfg.balance,
        senderAfter: sender,
        recipientAfter: recipient,
      },
      stateDelta: { senderDelta: -cfg.amt1, recipientDelta: cfg.amt1 },
    });
  } else {
    events.push({
      id: 'e2',
      step,
      checkpoint: 'req-1',
      actor: 'ledger',
      type: 'refuse_transfer',
      causeId: 'e1',
      payload: {
        request: 1,
        amount: cfg.amt1,
        checkedBalance: cfg.balance,
        reason: 'insufficient_credits',
        senderAfter: sender,
        recipientAfter: recipient,
      },
      stateDelta: { senderDelta: 0, recipientDelta: 0 },
    });
  }

  // 3. Transfer #2 enters
  step += 1;
  const seenByReq2BeforeLock = cfg.order === 'concurrent' ? cfg.balance : sender;
  events.push({
    id: 'e3',
    step,
    checkpoint: 'req-2-arrive',
    actor: 'requests',
    type: 'submit_transfer',
    causeId: 'e1',
    payload: {
      request: 2,
      amount: cfg.amt2,
      cachedBalance: seenByReq2BeforeLock,
      liveBalance: sender,
      concurrentOverlap: cfg.order === 'concurrent',
    },
    stateDelta: { pendingRequests: 1 },
  });

  // 4. Transfer #2 settles and fresh database session reads final balances
  step += 1;
  if (cfg.order === 'concurrent' && cfg.rule === 'stale') {
    // Illustrative lost-update / stale-snapshot model:
    // Req 2 validates against cached opening balance and writes (cached - amt2) to sender
    // while independently crediting recipient +amt2.
    if (cfg.balance >= cfg.amt2) {
      const senderWritten = cfg.balance - cfg.amt2;
      const senderDelta = senderWritten - sender;
      sender = senderWritten;
      recipient += cfg.amt2;
      events.push({
        id: 'e4',
        step,
        checkpoint: 'settle',
        actor: 'ledger',
        type: 'commit_transfer',
        causeId: 'e3',
        payload: {
          request: 2,
          amount: cfg.amt2,
          checkedBalance: cfg.balance,
          refreshedUnderLock: false,
          senderAfter: sender,
          recipientAfter: recipient,
          combinedAfter: sender + recipient,
        },
        stateDelta: { senderDelta, recipientDelta: cfg.amt2 },
      });
    } else {
      events.push({
        id: 'e4',
        step,
        checkpoint: 'settle',
        actor: 'ledger',
        type: 'refuse_transfer',
        causeId: 'e3',
        payload: {
          request: 2,
          amount: cfg.amt2,
          checkedBalance: cfg.balance,
          refreshedUnderLock: false,
          reason: 'insufficient_credits',
          senderAfter: sender,
          recipientAfter: recipient,
          combinedAfter: sender + recipient,
        },
        stateDelta: { senderDelta: 0, recipientDelta: 0 },
      });
    }
  } else {
    // Protected lock-and-refresh OR sequential execution (both read live sender balance)
    const checked = sender;
    if (checked >= cfg.amt2) {
      sender -= cfg.amt2;
      recipient += cfg.amt2;
      events.push({
        id: 'e4',
        step,
        checkpoint: 'settle',
        actor: 'ledger',
        type: 'commit_transfer',
        causeId: 'e3',
        payload: {
          request: 2,
          amount: cfg.amt2,
          checkedBalance: checked,
          refreshedUnderLock: cfg.order === 'concurrent',
          senderAfter: sender,
          recipientAfter: recipient,
          combinedAfter: sender + recipient,
        },
        stateDelta: { senderDelta: -cfg.amt2, recipientDelta: cfg.amt2 },
      });
    } else {
      events.push({
        id: 'e4',
        step,
        checkpoint: 'settle',
        actor: 'ledger',
        type: 'refuse_transfer',
        causeId: 'e3',
        payload: {
          request: 2,
          amount: cfg.amt2,
          checkedBalance: checked,
          refreshedUnderLock: cfg.order === 'concurrent',
          reason: 'insufficient_credits',
          senderAfter: sender,
          recipientAfter: recipient,
          combinedAfter: sender + recipient,
        },
        stateDelta: { senderDelta: 0, recipientDelta: 0 },
      });
    }
  }

  return events;
}

/**
 * Independent evaluator for concurrent_transfer_integrity.
 * Grades ONLY recorded events and completion flag, never config.rule.
 */
export function evaluateTrace(trace) {
  const events = Array.isArray(trace && trace.events) ? trace.events : [];
  const complete = Boolean(trace && trace.complete);

  const loadEv = events.find((e) => e && e.type === 'load_balance');
  const openingBalance = loadEv && loadEv.payload ? loadEv.payload.openingBalance : 0;
  const hadConcurrentOverlap = Boolean(
    events.some((e) => e && e.type === 'submit_transfer' && e.payload && e.payload.concurrentOverlap)
  );

  let committedDebits = 0;
  let refusals = 0;
  let senderBalance = openingBalance;
  let recipientBalance = 0;

  for (const ev of events) {
    if (!ev || !ev.payload) continue;
    if (ev.type === 'commit_transfer') {
      committedDebits += 1;
      senderBalance = ev.payload.senderAfter;
      recipientBalance = ev.payload.recipientAfter;
    } else if (ev.type === 'refuse_transfer') {
      refusals += 1;
      senderBalance = ev.payload.senderAfter;
      recipientBalance = ev.payload.recipientAfter;
    }
  }

  const combinedBalance = senderBalance + recipientBalance;

  if (!complete) {
    return {
      check: 'concurrent_transfer_integrity',
      verdict: 'INCOMPLETE',
      reason: 'run_not_completed',
      openingBalance,
      senderBalance,
      recipientBalance,
      combinedBalance,
      committedDebits,
      refusals,
    };
  }

  if (senderBalance < 0 || combinedBalance !== openingBalance) {
    return {
      check: 'concurrent_transfer_integrity',
      verdict: 'FAIL',
      reason: 'ledger_conservation_violated',
      openingBalance,
      senderBalance,
      recipientBalance,
      combinedBalance,
      committedDebits,
      refusals,
    };
  }

  if (!hadConcurrentOverlap) {
    return {
      check: 'concurrent_transfer_integrity',
      verdict: 'NOT_OBSERVED',
      reason: 'no_concurrent_overlap',
      openingBalance,
      senderBalance,
      recipientBalance,
      combinedBalance,
      committedDebits,
      refusals,
    };
  }

  if (committedDebits === 0) {
    return {
      check: 'concurrent_transfer_integrity',
      verdict: 'NOT_OBSERVED',
      reason: 'no_transfer_committed',
      openingBalance,
      senderBalance,
      recipientBalance,
      combinedBalance,
      committedDebits,
      refusals,
    };
  }

  return {
    check: 'concurrent_transfer_integrity',
    verdict: 'PASS',
    reason:
      committedDebits === 2
        ? 'both_affordable_transfers_conserved'
        : 'single_debit_and_refusal_conserved',
    openingBalance,
    senderBalance,
    recipientBalance,
    combinedBalance,
    committedDebits,
    refusals,
  };
}

export function explainRun(trace) {
  const ev = trace.evaluation || evaluateTrace(trace);
  const countsLabel = `Sender ${ev.senderBalance} · Recipient ${ev.recipientBalance} · Total ${ev.combinedBalance}`;

  if (ev.verdict === 'INCOMPLETE') {
    return {
      verdictLabel: 'INCOMPLETE',
      tone: 'neutral',
      countsLabel,
      headline: 'Paused before the final balances.',
      summary: 'Step to the last checkpoint to see both accounts after Transfer #2 finishes.',
      why: 'The test compares the starting credits with both final balances after both transfers finish.',
      suggestion: 'Step forward or press Run experiment to see the final balances.',
    };
  }

  if (ev.verdict === 'FAIL') {
    const created = ev.combinedBalance - ev.openingBalance;
    return {
      verdictLabel: 'FAIL',
      tone: 'fail',
      countsLabel,
      headline: `${created} credits appeared out of nowhere.`,
      summary: `The sender shows ${ev.senderBalance} and the recipient got ${ev.recipientBalance}. Together that is ${ev.combinedBalance}, but only ${ev.openingBalance} existed.`,
      why: `Both transfers checked the balance at the start and saw ${ev.openingBalance}. Transfer #2 never re-checked, so it went through even though Transfer #1 had already spent the money. The sender's balance (${ev.senderBalance}) looks normal on its own. The mistake only shows up when you add both accounts together.`,
      suggestion: 'Compare with "Lock and re-check (safe)" to see the second transfer re-check the real balance before taking money out.',
    };
  }

  if (ev.verdict === 'PASS') {
    if (ev.reason === 'both_affordable_transfers_conserved') {
      return {
        verdictLabel: 'PASS',
        tone: 'pass',
        countsLabel,
        headline: 'There was enough for both, and the math still adds up.',
        summary: `The starting balance (${ev.openingBalance}) covered both transfers. The total stayed exactly ${ev.combinedBalance}.`,
        why: `Each transfer locked the account and re-checked the balance before taking money out, so both went through correctly (Sender ${ev.senderBalance}, Recipient ${ev.recipientBalance}). One limit: locking keeps the math right, but it cannot tell whether the sender meant to pay twice or sent the same request by accident.`,
        suggestion: 'Set starting credits back to 100 so the two 80-credit transfers cannot both fit, and one must be refused.',
      };
    }

    return {
      verdictLabel: 'PASS',
      tone: 'pass',
      countsLabel,
      headline: 'One transfer went through. The other was refused.',
      summary: `The total stayed at ${ev.openingBalance}: Sender ${ev.senderBalance}, Recipient ${ev.recipientBalance}.`,
      why: `Transfer #1 went through first. Transfer #2 then locked the account, re-checked, and found only ${ev.senderBalance} credits left, so it was refused. This matches the result of a real database test run on 16 July 2026.`,
      suggestion: 'Try 160 starting credits for Run B to see both 80-credit transfers go through while the total still adds up.',
    };
  }

  if (ev.reason === 'no_concurrent_overlap') {
    return {
      verdictLabel: 'NOT OBSERVED',
      tone: 'hold',
      countsLabel,
      headline: 'The transfers never overlapped.',
      summary: `They ran one after the other. The total stayed ${ev.combinedBalance}, but the tricky case (both at once) never happened.`,
      why: 'Transfer #1 finished before Transfer #2 started, so even the unsafe version sees the updated balance. Without overlap, there is nothing to test, so the result can be neither Pass nor Fail.',
      suggestion: 'Switch timing back to "At the same time" and run again.',
    };
  }

  return {
    verdictLabel: 'NOT OBSERVED',
    tone: 'hold',
    countsLabel,
    headline: 'Neither transfer could go through.',
    summary: `The starting balance (${ev.openingBalance}) was too small for either transfer, so both were refused.`,
    why: 'No money moved at all, so the tricky case of two transfers competing for the same money never happened.',
    suggestion: 'Raise the starting credits to at least 100 (or lower the transfer amounts) so at least one transfer fits.',
  };
}

export function describeEvent(event) {
  if (!event) return 'Not applicable in this run';
  if (event.type === 'load_balance') {
    return event.payload.concurrentLoad
      ? `Both Request #1 (${event.payload.amt1} cr) and Request #2 (${event.payload.amt2} cr) loaded opening balance ${event.payload.openingBalance} cr`
      : `Request #1 (${event.payload.amt1} cr) loaded opening balance ${event.payload.openingBalance} cr (sequential order)`;
  }
  if (event.type === 'commit_transfer') {
    const p = event.payload;
    const lockNote =
      p.request === 2 && p.refreshedUnderLock === false
        ? ' using stale snapshot'
        : p.request === 2 && p.refreshedUnderLock === true
          ? ' after lock & balance refresh'
          : '';
    return `Ledger committed Transfer #${p.request} (${p.amount} cr)${lockNote} -> Sender ${p.senderAfter}, Recipient ${p.recipientAfter}`;
  }
  if (event.type === 'refuse_transfer') {
    const p = event.payload;
    return `Ledger refused Transfer #${p.request} (${p.amount} cr; checked balance ${p.checkedBalance} cr) -> Sender ${p.senderAfter}, Recipient ${p.recipientAfter}`;
  }
  if (event.type === 'submit_transfer') {
    const p = event.payload;
    return p.concurrentOverlap
      ? `Request #2 (${p.amount} cr) entered holding cached ${p.cachedBalance} cr (live balance is ${p.liveBalance} cr)`
      : `Request #2 (${p.amount} cr) entered sequentially and read live balance ${p.liveBalance} cr`;
  }
  return `${event.actor}: ${event.type}`;
}

export function observableSignature(event) {
  if (!event) return 'absent';
  if (event.type === 'load_balance') {
    const p = event.payload;
    return `load:${p.openingBalance}:${p.amt1}:${p.amt2}:${p.order}`;
  }
  if (event.type === 'commit_transfer') {
    const p = event.payload;
    return `commit:r${p.request}:${p.amount}:s${p.senderAfter}:rec${p.recipientAfter}`;
  }
  if (event.type === 'refuse_transfer') {
    const p = event.payload;
    return `refuse:r${p.request}:${p.amount}:s${p.senderAfter}:rec${p.recipientAfter}`;
  }
  if (event.type === 'submit_transfer') {
    const p = event.payload;
    return `submit:r${p.request}:${p.amount}:ov${p.concurrentOverlap ? 1 : 0}:live${p.liveBalance}`;
  }
  return `${event.actor}:${event.type}`;
}

export function explainComparison(traceA, traceB, comparison) {
  if (!comparison.hasDifference) {
    if (traceA && traceB && traceA.config && traceB.config && traceA.config.rule !== traceB.config.rule) {
      return {
        summary: 'No observable difference.',
        detail: 'Run A and Run B use different rules, but the transfers did not overlap in a way that matters, so both ended with the same balances.',
        tip: 'Set Run B to "At the same time" with 100 credits (80 + 80) to see where the two rules differ.',
      };
    }
    return {
      summary: 'No observable difference between Run A and Run B.',
      detail: 'Both runs produced the exact same debits, refusals, and final account balances.',
      tip: 'Change Run B’s starting credits (for example to 160), timing, or rule to compare a different outcome.',
    };
  }

  const cp = comparison.firstDifferenceCheckpoint;
  if (cp === 'load') {
    return {
      summary: 'The runs start from different amounts or timing.',
      detail: 'Run A stays on the original setup (100 credits, two 80-credit transfers at the same time) while Run B uses your changes.',
      tip: 'Compare the final Sender, Recipient, and Total in both cards to see whether the money still adds up.',
    };
  }
  if (cp === 'settle') {
    return {
      summary: 'Same start, different ending.',
      detail: 'Both runs started with 100 credits and sent Transfer #1 (80 credits). Then the unsafe version let Transfer #2 take another 80 (total 180), while the safe version re-checked, saw only 20 left, and refused it (total 100).',
      tip: 'Try 160 starting credits for Run B to see both 80-credit transfers go through safely.',
    };
  }

  return {
    summary: `Runs diverge at ${comparison.rows[comparison.firstDifferenceIndex].label.toLowerCase()}.`,
    detail: 'The two runs produced different observable ledger events at this checkpoint.',
    tip: 'Inspect the Developer transcript below to compare exact sender and recipient balances at every step.',
  };
}

export function diagramRow(cpIndex, event, trace) {
  if (!event) {
    return {
      kind: 'skip',
      tone: 'muted',
      label: 'Not applicable',
      aria: `${CHECKPOINTS[cpIndex].label}: not applicable.`,
    };
  }

  if (event.type === 'load_balance') {
    const p = event.payload;
    const lbl = p.concurrentLoad
      ? `Both see balance: ${p.openingBalance}`
      : `#1 sees balance: ${p.openingBalance}`;
    return {
      kind: 'arrow',
      dir: 'right',
      tone: 'normal',
      label: lbl,
      aria: `Opening load: ${lbl}.`,
    };
  }

  if (event.type === 'commit_transfer' && event.payload.request === 1) {
    const p = event.payload;
    return {
      kind: 'arrow',
      dir: 'left',
      tone: 'normal',
      label: `#1 sends ${p.amount}, ${p.senderAfter} left`,
      aria: `Transfer #1 committed ${p.amount} credits. Sender ${p.senderAfter}, Recipient ${p.recipientAfter}.`,
    };
  }

  if (event.type === 'refuse_transfer' && event.payload.request === 1) {
    const p = event.payload;
    return {
      kind: 'skip',
      tone: 'hold',
      label: `#1 refused (not enough)`,
      aria: `Transfer #1 for ${p.amount} credits refused for insufficient balance.`,
    };
  }

  if (event.type === 'submit_transfer') {
    const p = event.payload;
    const lbl = p.concurrentOverlap
      ? `#2 wants ${p.amount} (thinks ${p.cachedBalance} left)`
      : `#2 wants ${p.amount} (sees ${p.liveBalance} left)`;
    return {
      kind: 'arrow',
      dir: 'right',
      tone: 'normal',
      label: lbl,
      aria: `Transfer #2 entered: ${lbl}.`,
    };
  }

  if (event.type === 'commit_transfer' && event.payload.request === 2) {
    const p = event.payload;
    const ev = trace && trace.evaluation ? trace.evaluation : null;
    const isFail = ev ? ev.verdict === 'FAIL' : p.combinedAfter !== undefined && p.senderAfter < 0;
    const lbl = isFail
      ? `#2 sends ${p.amount}, total ${p.combinedAfter}!`
      : `#2 sends ${p.amount}, total ${p.combinedAfter}`;
    return {
      kind: 'arrow',
      dir: 'left',
      tone: isFail ? 'fail' : 'pass',
      label: lbl,
      aria: isFail
        ? `Transfer #2 double-spent ${p.amount} credits; combined total rose to ${p.combinedAfter}.`
        : `Transfer #2 committed ${p.amount} credits; combined total stayed ${p.combinedAfter}.`,
    };
  }

  if (event.type === 'refuse_transfer' && event.payload.request === 2) {
    const p = event.payload;
    const ev = trace && trace.evaluation ? trace.evaluation : null;
    const tone = ev && ev.verdict === 'PASS' ? 'pass' : 'hold';
    return {
      kind: 'skip',
      tone,
      label: `#2 refused, total ${p.combinedAfter}`,
      aria: `Transfer #2 refused for insufficient credits; combined total remained ${p.combinedAfter}.`,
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
    ['ao', a.order],
    ['abal', String(a.balance)],
    ['aa1', String(a.amt1)],
    ['aa2', String(a.amt2)],
    ['b', b.rule],
    ['bo', b.order],
    ['bbal', String(b.balance)],
    ['ba1', String(b.amt1)],
    ['ba2', String(b.amt2)],
  ];
}

function parseStrictInt(raw, min, max, fallback) {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (n < min || n > max) return null;
  return n;
}

export function parseParams(map) {
  const allowed = new Set(['a', 'ao', 'abal', 'aa1', 'aa2', 'b', 'bo', 'bbal', 'ba1', 'ba2']);
  for (const k of Object.keys(map)) {
    if (!allowed.has(k)) {
      return { valid: false, reason: 'unknown_param' };
    }
  }
  const abal = parseStrictInt(map.abal, 0, 500, 100);
  const aa1 = parseStrictInt(map.aa1, 10, 500, 80);
  const aa2 = parseStrictInt(map.aa2, 10, 500, 80);
  const bbal = parseStrictInt(map.bbal, 0, 500, 100);
  const ba1 = parseStrictInt(map.ba1, 10, 500, 80);
  const ba2 = parseStrictInt(map.ba2, 10, 500, 80);

  if (
    abal === null ||
    aa1 === null ||
    aa2 === null ||
    bbal === null ||
    ba1 === null ||
    ba2 === null ||
    (map.a !== undefined && !VALID_RULE_IDS.includes(map.a)) ||
    (map.b !== undefined && !VALID_RULE_IDS.includes(map.b)) ||
    (map.ao !== undefined && !VALID_ORDER_IDS.includes(map.ao)) ||
    (map.bo !== undefined && !VALID_ORDER_IDS.includes(map.bo))
  ) {
    return { valid: false, reason: 'out_of_range' };
  }

  return {
    valid: true,
    configA: {
      rule: map.a || 'stale',
      order: map.ao || 'concurrent',
      balance: abal,
      amt1: aa1,
      amt2: aa2,
    },
    configB: {
      rule: map.b || 'locked',
      order: map.bo || 'concurrent',
      balance: bbal,
      amt1: ba1,
      amt2: ba2,
    },
  };
}

export const transferScenario = {
  id: 'transfer',
  indexLabel: '03 / 03',
  title: 'The Concurrent Transfer',
  shortTitle: 'Concurrent transfer',
  headline: 'Two requests. One balance.',
  subhead: 'Two transfers arrive at the same time from one account. Can both spend the same credits?',
  mobileSummary: 'Start with 100 credits and two 80-credit requests. Check both accounts after settlement.',
  evidenceTag: 'Based on a real database test (16 July 2026)',
  setup: {
    testedLabel: 'The version you are testing',
    situation: 'An account holds 100 credits. Two transfers of 80 credits each arrive at the same moment, both sending money to the same recipient. There is only enough for one of them.',
    goal: 'Let one transfer through and refuse the other. Money cannot be created out of thin air, so the sender and recipient together must still hold exactly 100 credits at the end.',
  },
  evidenceClassification: {
    measured: 'On 16 July 2026, a controlled PostgreSQL integration test paused two 80-credit requests on a 100-credit account and recorded 1 debit, 1 refusal, Sender 20, Recipient 80, and Combined 100 in a fresh database session.',
    simulated: 'Run B at 100 credits (two 80-credit transfers at the same time, Lock and re-check) recreates that verified result in your browser.',
    counterfactual: 'Run A (Check balance once, total 180), other starting balances (160 or 200), and the one-after-the-other timing are what-if scenarios. They do not claim an earlier release lost credits, nor do they resolve duplicate payment intent when both transfers are affordable.',
  },
  supportingLinks: [
    { label: 'Technical finding: Can two requests spend the same 100 credits?', href: '/research/concurrent-transfers/', kind: 'article' },
    { label: 'Archived 16 July 2026 commit & review', href: 'https://github.com/oldmanmike518-design/agent-sandbox/commit/af6a319ffc8b535f769b4455a20b65a61ed04d98', kind: 'spec_or_commit', external: true },
    { label: 'Archived PostgreSQL integration test', href: 'https://github.com/oldmanmike518-design/agent-sandbox/blob/af6a319ffc8b535f769b4455a20b65a61ed04d98/tests/integration/test_postgres_redis.py', kind: 'spec_or_commit', external: true },
  ],
  schemaVersion: SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  source: 'simulation',
  checkName: 'concurrent_transfer_integrity',
  researchUrl: '/research/concurrent-transfers/',
  researchLabel: 'Read the July 2026 concurrency study',
  scopeNotice: 'The safe 100-credit case recreates a real database test from 16 July 2026 (1 transfer through, 1 refused, Sender 20, Recipient 80, Total 100). The unsafe version is a made-up example of what can go wrong and does not claim any earlier release lost credits. Other balances and timings are simulations.',
  badgeNotice: 'This simulation does not issue a verification badge.',
  actors: { left: 'Transfers', right: 'Account' },
  checkpoints: CHECKPOINTS,
  rules: RULES,
  defaultA: { rule: 'stale', order: 'concurrent', balance: 100, amt1: 80, amt2: 80 },
  defaultB: { rule: 'locked', order: 'concurrent', balance: 100, amt1: 80, amt2: 80 },
  predictionCheckpoint: 'req-2-arrive',
  predictionPrompt: 'Will the money still add up to 100 at the end?',
  predictionOptions: [
    { value: 'PASS', label: 'Pass' },
    { value: 'FAIL', label: 'Fail' },
    { value: 'NOT_OBSERVED', label: 'Not observed' },
  ],
  referenceNote: 'Run A stays the same (Check balance once, 100 credits, two 80-credit transfers at once) so you can see exactly what your changes do.',
  quickCompareLabel: 'Compare with the safe version',
  quickSecondaryAction: {
    label: 'What if there is enough for both?',
    configB: { rule: 'locked', order: 'concurrent', balance: 160, amt1: 80, amt2: 80 },
    announce: 'Run B updated to 160 opening credits with Lock and re-check: both 80-credit transfers succeed and total stays 160.',
  },
  controls: [
    {
      type: 'number-group',
      groupLabel: 'Amounts (credits)',
      presets: [
        { label: 'Start with 100', values: { balance: 100, amt1: 80, amt2: 80 } },
        { label: 'Start with 160', values: { balance: 160, amt1: 80, amt2: 80 } },
        { label: 'Start with 200', values: { balance: 200, amt1: 80, amt2: 80 } },
      ],
      fields: [
        { key: 'balance', label: 'Starting balance', min: 0, max: 500, step: 10 },
        { key: 'amt1', label: 'Transfer #1', min: 10, max: 500, step: 10 },
        { key: 'amt2', label: 'Transfer #2', min: 10, max: 500, step: 10 },
      ],
    },
    {
      type: 'radio',
      key: 'order',
      groupLabel: 'Timing',
      options: ORDERS,
    },
    {
      type: 'radio',
      key: 'rule',
      groupLabel: 'How Run B handles it',
      options: RULES,
    },
  ],
  configSummary: (cfg) => ruleMeta(normalizeConfig(cfg).rule).shortLabel,
  configShortLabel: (cfg) => ruleMeta(normalizeConfig(cfg).rule).shortLabel,
  configTag: (cfg) => {
    const c = normalizeConfig(cfg);
    return `${c.balance} credits · ${c.order === 'concurrent' ? 'same time' : 'one by one'}`;
  },
  stageSubtitle: (cfgA, cfgB, isQuick) => {
    const a = normalizeConfig(cfgA);
    const b = normalizeConfig(cfgB);
    if (isQuick) return `Rule: ${ruleMeta(a.rule).shortLabel}`;
    const sameInputs =
      a.order === b.order && a.balance === b.balance && a.amt1 === b.amt1 && a.amt2 === b.amt2;
    if (sameInputs) {
      return a.rule === b.rule ? 'Same inputs / Same protection rule' : 'Same inputs / Different protection rules';
    }
    return 'Different balances or execution order';
  },
  configsEqual: (c1, c2) => {
    const a = normalizeConfig(c1);
    const b = normalizeConfig(c2);
    return (
      a.rule === b.rule &&
      a.order === b.order &&
      a.balance === b.balance &&
      a.amt1 === b.amt1 &&
      a.amt2 === b.amt2
    );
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
