/* Observable-behavior comparison engine for Agent Sandbox runs.
   Aligns Run A and Run B by shared checkpoint and causal observable behavior.
   Ignores run IDs, rule names, timestamps, and internal bookkeeping so a rule
   change alone is never reported as an observed divergence. */

function eventByCheckpoint(trace, checkpointId) {
  if (!trace || !Array.isArray(trace.events)) return null;
  return trace.events.find((e) => e && e.checkpoint === checkpointId) || null;
}

/**
 * Compute an observable signature for a checkpoint event.
 * Two runs with different internal rules that produce the same external
 * behavior (for example, "every" vs "once" when replay is off) have identical
 * observable signatures at every checkpoint.
 */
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

export function compareRuns(traceA, traceB, checkpoints) {
  const rows = [];
  let firstDifferenceCheckpoint = null;
  let firstDifferenceIndex = -1;

  for (let i = 0; i < checkpoints.length; i += 1) {
    const cp = checkpoints[i];
    const eventA = eventByCheckpoint(traceA, cp.id);
    const eventB = eventByCheckpoint(traceB, cp.id);
    const sigA = observableSignature(eventA);
    const sigB = observableSignature(eventB);
    const differs = sigA !== sigB;

    if (differs && firstDifferenceCheckpoint === null) {
      firstDifferenceCheckpoint = cp.id;
      firstDifferenceIndex = i;
    }

    rows.push({
      checkpoint: cp.id,
      label: cp.label,
      shortLabel: cp.shortLabel,
      index: i,
      eventA,
      eventB,
      sigA,
      sigB,
      differs,
      isFirstDifference: differs && firstDifferenceCheckpoint === cp.id,
    });
  }

  const hasDifference = firstDifferenceCheckpoint !== null;
  let summary = 'No observable difference between Run A and Run B.';
  let detail = 'Both runs produced the same deliveries and replies at every checkpoint.';

  if (hasDifference) {
    const firstRow = rows[firstDifferenceIndex];
    if (firstDifferenceCheckpoint === 'initial-response') {
      summary = 'Runs diverge at the initial response.';
      detail = 'One agent answered Message #42 while the other stayed silent.';
    } else if (firstDifferenceCheckpoint === 'replay') {
      summary = 'Runs diverge at replay delivery.';
      detail = 'One run re-delivered Message #42 while the other stopped after a single delivery.';
    } else if (firstDifferenceCheckpoint === 'after-replay') {
      summary = 'Runs match through replay, then diverge after the repeat.';
      detail = 'Run A and Run B saw the exact same deliveries and first reply, then handled the repeated message differently.';
    } else {
      summary = `Runs diverge at ${firstRow.label.toLowerCase()}.`;
      detail = 'The two runs produced different observable events at this checkpoint.';
    }
  } else if (
    traceA &&
    traceB &&
    traceA.config &&
    traceB.config &&
    traceA.config.rule !== traceB.config.rule
  ) {
    summary = 'No observable difference.';
    detail = 'The rules differ, but both runs produced identical deliveries and replies because the scenario never exercised the difference.';
  }

  return {
    hasDifference,
    firstDifferenceCheckpoint,
    firstDifferenceIndex,
    summary,
    detail,
    rows,
  };
}
