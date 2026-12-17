/* Observable-behavior comparison engine for Agent Sandbox runs.
   Aligns Run A and Run B by shared checkpoint and causal observable behavior.
   Ignores run IDs, rule names, timestamps, and internal bookkeeping so a rule
   change alone is never reported as an observed divergence. */

import { getScenario } from './engine.js';

function eventByCheckpoint(trace, checkpointId) {
  if (!trace || !Array.isArray(trace.events)) return null;
  return trace.events.find((e) => e && e.checkpoint === checkpointId) || null;
}

/**
 * Compute an observable signature for a checkpoint event using the scenario's
 * observableSignature contract when available.
 */
export function observableSignature(event, scenario) {
  if (scenario && typeof scenario.observableSignature === 'function') {
    return scenario.observableSignature(event);
  }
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

export function compareRuns(traceA, traceB, checkpoints, explicitScenario) {
  const scenario =
    explicitScenario ||
    (traceA && traceA.scenario ? getScenario(traceA.scenario) : null) ||
    (traceB && traceB.scenario ? getScenario(traceB.scenario) : null);

  const cps = checkpoints || (scenario ? scenario.checkpoints : []);
  const rows = [];
  let firstDifferenceCheckpoint = null;
  let firstDifferenceIndex = -1;

  for (let i = 0; i < cps.length; i += 1) {
    const cp = cps[i];
    const eventA = eventByCheckpoint(traceA, cp.id);
    const eventB = eventByCheckpoint(traceB, cp.id);
    const sigA = observableSignature(eventA, scenario);
    const sigB = observableSignature(eventB, scenario);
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
  const baseComparison = {
    hasDifference,
    firstDifferenceCheckpoint,
    firstDifferenceIndex,
    rows,
  };

  if (scenario && typeof scenario.explainComparison === 'function') {
    const exp = scenario.explainComparison(traceA, traceB, baseComparison);
    return {
      ...baseComparison,
      summary: exp.summary,
      detail: exp.detail,
      tip: exp.tip,
    };
  }

  let summary = 'No observable difference between Run A and Run B.';
  let detail = 'Both runs produced the same observable events at every checkpoint.';
  if (hasDifference) {
    const firstRow = rows[firstDifferenceIndex];
    summary = `Runs diverge at ${firstRow.label.toLowerCase()}.`;
    detail = 'The two runs produced different observable events at this checkpoint.';
  }

  return {
    ...baseComparison,
    summary,
    detail,
    tip: 'Inspect the Developer transcript below to compare payloads and state changes.',
  };
}
