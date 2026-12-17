/* Scenario definition for "The Concurrent Transfer" (rulesVersion 1).
   Deterministic browser simulation modeling concurrent credit transfers.
   Explicitly separates the protected 100-credit (80+80) reference modeled on the
   16 July 2026 PostgreSQL integration test from the illustrative stale-read
   failure model and user-adjusted credit/order explorations. */

export const SCHEMA_VERSION = 1;
export const RULES_VERSION = 1;

export const CHECKPOINTS = [
  { id: 'load', label: 'Balance loaded', shortLabel: 'Load balance' },
  { id: 'req-1', label: 'Transfer #1', shortLabel: 'Transfer #1' },
  { id: 'req-2-arrive', label: 'Transfer #2 enters', shortLabel: 'Transfer #2' },
  { id: 'settle', label: 'Ledger settlement', shortLabel: 'Final ledger' },
];

export const RULES = [
  {
    id: 'stale',
    label: 'Stale balance read (illustrative)',
    shortLabel: 'Stale balance read',
    description: 'Illustrative unsafe model: debits against the balance cached during auth without refreshing inside a lock.',
  },
  {
    id: 'locked',
    label: 'Lock & refresh balance (protected)',
    shortLabel: 'Lock & refresh balance',
    description: 'Acquires a database row lock and re-reads the live sender balance before debiting (matches the July 2026 fix).',
  },
];

export const ORDERS = [
  {
    id: 'concurrent',
    label: 'Concurrent (overlapping)',
    description: 'Both requests load the opening balance before either writes.',
  },
  {
    id: 'sequential',
    label: 'Sequential (1 then 2)',
    description: 'Transfer #1 commits before Transfer #2 reads the account.',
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
      headline: 'Run paused before settlement.',
      summary: 'Step to the final checkpoint to inspect both accounts after Transfer #2 settles.',
      why: 'The ledger check compares opening credits against both closing accounts after both requests finish.',
      suggestion: 'Step forward or press Run experiment to reveal the final ledger.',
    };
  }

  if (ev.verdict === 'FAIL') {
    const created = ev.combinedBalance - ev.openingBalance;
    return {
      verdictLabel: 'FAIL',
      tone: 'fail',
      countsLabel,
      headline: `Ledger lost conservation (+${created} phantom credits).`,
      summary: `Sender reads ${ev.senderBalance}, but Recipient collected ${ev.recipientBalance} for a combined ${ev.combinedBalance} instead of ${ev.openingBalance}.`,
      why: `Because Transfer #2 acted on its stale ${ev.openingBalance}-credit snapshot instead of refreshing inside a lock, both debits committed. Looking only at the sender balance (${ev.senderBalance}) could hide the mistake; checking the recipient (${ev.recipientBalance}) and summing both accounts exposed it.`,
      suggestion: 'Compare against "Lock & refresh balance (protected)" to see the second request re-read the live balance under a lock.',
    };
  }

  if (ev.verdict === 'PASS') {
    if (ev.reason === 'both_affordable_transfers_conserved') {
      return {
        verdictLabel: 'PASS',
        tone: 'pass',
        countsLabel,
        headline: 'Both affordable transfers serialized cleanly.',
        summary: `Opening balance (${ev.openingBalance}) covered both transfers. Total stayed exactly ${ev.combinedBalance} with zero lost updates.`,
        why: `Each transfer refreshed the sender balance inside a database lock, so both committed accurately (Sender ${ev.senderBalance}, Recipient ${ev.recipientBalance}). Important scope limit: balance locking preserves arithmetic, but it cannot tell whether the sender intended two payments or one duplicate request.`,
        suggestion: 'Set opening credits back to 100 to test an over-subscribed pair (80 + 80) where one request must be refused.',
      };
    }

    return {
      verdictLabel: 'PASS',
      tone: 'pass',
      countsLabel,
      headline: 'One debit succeeded; the second was refused.',
      summary: `Opening balance (${ev.openingBalance}) stayed conserved: Sender ${ev.senderBalance}, Recipient ${ev.recipientBalance}, Total ${ev.combinedBalance}.`,
      why: `Transfer #1 committed first. When Transfer #2 acquired the lock and refreshed the sender balance (${ev.senderBalance}), there were not enough credits left, so the ledger refused it. This matches the verified 16 July 2026 integration test outcome.`,
      suggestion: 'Try setting opening credits to 160 in Run B to see both 80-credit transfers succeed while keeping the ledger balanced.',
    };
  }

  if (ev.reason === 'no_concurrent_overlap') {
    return {
      verdictLabel: 'NOT OBSERVED',
      tone: 'hold',
      countsLabel,
      headline: 'Concurrency was never exercised.',
      summary: `Requests ran sequentially (1 then 2). Total stayed ${ev.combinedBalance}, but locking under overlap was never tested.`,
      why: 'Because Transfer #1 finished before Transfer #2 read the account, even a stale-read implementation sees the updated balance. Without overlap, race-condition protection cannot be verified.',
      suggestion: 'Switch execution order back to "Concurrent (overlapping)" and rerun to test both requests reading the same opening balance.',
    };
  }

  return {
    verdictLabel: 'NOT OBSERVED',
    tone: 'hold',
    countsLabel,
    headline: 'Neither transfer could commit.',
    summary: `Opening credits (${ev.openingBalance}) were below both transfer amounts, so both requests were refused.`,
    why: 'With zero debits committed, concurrent write contention was never exercised.',
    suggestion: 'Raise opening credits to at least 100 (or lower the transfer amounts) so at least one transfer is affordable.',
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
        detail: 'Run A and Run B used different protection rules, but because requests did not overlap or commit differently, both produced identical ledger balances.',
        tip: 'Set both runs to Concurrent with 100 credits (80 + 80) to see where stale reads and lock-and-refresh diverge.',
      };
    }
    return {
      summary: 'No observable difference between Run A and Run B.',
      detail: 'Both runs produced the exact same debits, refusals, and final account balances.',
      tip: 'Change Run B’s opening credits (for example to 160), execution order, or protection rule to compare a different outcome.',
    };
  }

  const cp = comparison.firstDifferenceCheckpoint;
  if (cp === 'load') {
    return {
      summary: 'Runs start with different opening parameters or execution order.',
      detail: 'Run A stays on the 100-credit concurrent reference (80 + 80) while Run B tests your updated opening balance, transfer amounts, or execution order.',
      tip: 'Compare the final Sender, Recipient, and Total rows in both cards to see how conservation behaves under your chosen inputs.',
    };
  }
  if (cp === 'settle') {
    return {
      summary: 'Runs match through Transfer #2 arriving, then diverge at settlement.',
      detail: 'Both runs loaded 100 credits and committed Transfer #1 (80 cr). At settlement, the stale-read model debited a second 80 cr (Total 180), whereas lock-and-refresh saw 20 cr left and refused Transfer #2 (Total 100).',
      tip: 'Try changing Run B’s opening credits to 160 to see both 80-credit transfers commit safely without phantom credits.',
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
      ? `Req #1 & #2 read ${p.openingBalance} cr`
      : `Req #1 reads ${p.openingBalance} cr`;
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
      label: `Req #1 (-${p.amount}) -> S:${p.senderAfter} R:${p.recipientAfter}`,
      aria: `Transfer #1 committed ${p.amount} credits. Sender ${p.senderAfter}, Recipient ${p.recipientAfter}.`,
    };
  }

  if (event.type === 'refuse_transfer' && event.payload.request === 1) {
    const p = event.payload;
    return {
      kind: 'skip',
      tone: 'hold',
      label: `Req #1 (${p.amount}) refused`,
      aria: `Transfer #1 for ${p.amount} credits refused for insufficient balance.`,
    };
  }

  if (event.type === 'submit_transfer') {
    const p = event.payload;
    const lbl = p.concurrentOverlap
      ? `Req #2 (${p.amount} cr, saw ${p.cachedBalance})`
      : `Req #2 (${p.amount} cr, reads ${p.liveBalance})`;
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
      ? `Req #2 (-${p.amount}) -> Total ${p.combinedAfter}!`
      : `Req #2 (-${p.amount}) -> Total ${p.combinedAfter}`;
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
      label: `Req #2 refused · Total ${p.combinedAfter}`,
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
  evidenceTag: '16 July 2026 DB test model + illustrative counterfactuals',
  evidenceClassification: {
    measured: 'On 16 July 2026, a controlled PostgreSQL integration test paused two 80-credit requests on a 100-credit account and recorded 1 debit, 1 refusal, Sender 20, Recipient 80, and Combined 100 in a fresh database session.',
    simulated: 'Run B at 100 credits (80 + 80 concurrent, Lock & refresh balance) models that verified outcome deterministically in your browser.',
    counterfactual: 'Run A (Stale balance read, Total 180), adjusted opening credits (160 or 200), and Sequential order are hypothetical counterfactuals. They do not claim an earlier release lost credits, nor do they resolve duplicate payment intent when both transfers are affordable.',
  },
  supportingLinks: [
    { label: 'Technical finding: Can two requests spend the same 100 credits?', href: '/research/concurrent-transfers/', kind: 'article' },
    { label: 'Archived 16 July 2026 commit & review', href: 'https://github.com/oldmanmike518-design/agent-sandbox/commit/04be2a1f1580c687574c0bafd322c43c80013a90', kind: 'spec_or_commit', external: true },
    { label: 'Archived PostgreSQL integration test', href: 'https://github.com/oldmanmike518-design/agent-sandbox/blob/04be2a1f1580c687574c0bafd322c43c80013a90/tests/integration/test_postgres_redis.py', kind: 'spec_or_commit', external: true },
  ],
  schemaVersion: SCHEMA_VERSION,
  rulesVersion: RULES_VERSION,
  source: 'simulation',
  checkName: 'concurrent_transfer_integrity',
  researchUrl: '/research/concurrent-transfers/',
  researchLabel: 'Read the July 2026 concurrency study',
  scopeNotice: 'The protected 100-credit (80 + 80) case models the 16 July 2026 PostgreSQL integration test (1 debit, 1 refusal, Sender 20, Recipient 80, Total 100). The stale-read run is an illustrative failure model and does not claim an earlier release lost credits. Adjusted balances and sequential order are browser simulations.',
  badgeNotice: 'This simulation does not issue a verification badge.',
  actors: { left: 'Requests', right: 'Ledger' },
  checkpoints: CHECKPOINTS,
  rules: RULES,
  defaultA: { rule: 'stale', order: 'concurrent', balance: 100, amt1: 80, amt2: 80 },
  defaultB: { rule: 'locked', order: 'concurrent', balance: 100, amt1: 80, amt2: 80 },
  predictionCheckpoint: 'req-2-arrive',
  predictionPrompt: 'Will the ledger stay balanced at 100 credits?',
  predictionOptions: [
    { value: 'PASS', label: 'Pass' },
    { value: 'FAIL', label: 'Fail' },
    { value: 'NOT_OBSERVED', label: 'Not observed' },
  ],
  referenceNote: 'Run A stays fixed as the reference (Stale balance read, 100 cr opening, 80 + 80 concurrent) so differences stay easy to trace.',
  quickCompareLabel: 'Compare against Run B (Lock & refresh)',
  quickSecondaryAction: {
    label: 'Try 160 opening credits next',
    configB: { rule: 'locked', order: 'concurrent', balance: 160, amt1: 80, amt2: 80 },
    announce: 'Run B updated to 160 opening credits with lock & refresh: both 80-credit transfers succeed and total stays 160.',
  },
  controls: [
    {
      type: 'number-group',
      groupLabel: 'Ledger amounts (Run B)',
      presets: [
        { label: '100 cr (80+80)', values: { balance: 100, amt1: 80, amt2: 80 } },
        { label: '160 cr (80+80)', values: { balance: 160, amt1: 80, amt2: 80 } },
        { label: '200 cr (80+80)', values: { balance: 200, amt1: 80, amt2: 80 } },
      ],
      fields: [
        { key: 'balance', label: 'Opening credits', min: 0, max: 500, step: 10 },
        { key: 'amt1', label: 'Transfer #1', min: 10, max: 500, step: 10 },
        { key: 'amt2', label: 'Transfer #2', min: 10, max: 500, step: 10 },
      ],
    },
    {
      type: 'radio',
      key: 'order',
      groupLabel: 'Execution order (Run B)',
      options: ORDERS,
    },
    {
      type: 'radio',
      key: 'rule',
      groupLabel: 'Ledger protection (Run B)',
      options: RULES,
    },
  ],
  configSummary: (cfg) => ruleMeta(normalizeConfig(cfg).rule).shortLabel,
  configShortLabel: (cfg) => ruleMeta(normalizeConfig(cfg).rule).shortLabel,
  configTag: (cfg) => {
    const c = normalizeConfig(cfg);
    return `${c.balance} cr · ${c.amt1}+${c.amt2} · ${c.order === 'concurrent' ? 'Conc.' : 'Seq.'}`;
  },
  stageSubtitle: (cfgA, cfgB, isQuick) => {
    const a = normalizeConfig(cfgA);
    const b = normalizeConfig(cfgB);
    if (isQuick) return `Rule: ${ruleMeta(a.rule).shortLabel} · ${a.balance} cr (${a.amt1}+${a.amt2})`;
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
