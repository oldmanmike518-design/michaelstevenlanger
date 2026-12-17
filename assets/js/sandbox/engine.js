/* Reusable Agent Sandbox trace engine and scenario registry.
   Separates scenario rules, independent trace evaluation, and evidence source.

   Future evidence sources (not active in Milestone 1):
   - "recorded_replay": immutable events loaded from a reviewed static JSON
     recording. Uses the exact same schemaVersion, checkpoints, and evaluator;
     never invents hidden reasoning or fills in unrecorded steps.
   - "live_verification": observed HTTP/inbox events mapped from a completed
     verifier report into the same event envelope, preserving NOT_OBSERVED
     whenever an endpoint observation is absent. */

import { duplicateScenario } from './scenarios/duplicate.js';
import { conflictScenario } from './scenarios/conflict.js';
import { transferScenario } from './scenarios/transfer.js';

const SCENARIOS = new Map();
SCENARIOS.set(duplicateScenario.id, duplicateScenario);
SCENARIOS.set(conflictScenario.id, conflictScenario);
SCENARIOS.set(transferScenario.id, transferScenario);

export const SUPPORTED_SOURCES = Object.freeze([
  { id: 'simulation', label: 'Browser simulation', detail: 'Scripted agents · No API key', available: true },
  { id: 'recorded_replay', label: 'Recorded replay', detail: 'Coming later', available: false },
  { id: 'live_verification', label: 'Live verification', detail: 'Hosted verifier', available: false },
]);

export function registerScenario(scenario) {
  if (!scenario || !scenario.id) throw new Error('Scenario requires an id');
  SCENARIOS.set(scenario.id, scenario);
}

export function getScenario(id) {
  return SCENARIOS.get(id) || null;
}

export function listScenarios() {
  return Array.from(SCENARIOS.values());
}

/**
 * Execute a deterministic simulation run and evaluate the resulting trace.
 */
export function executeRun(scenarioId, rawConfig, runId = 'A', options = {}) {
  const scenario = getScenario(scenarioId);
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`);

  const config = scenario.normalizeConfig(rawConfig);
  const allEvents = scenario.generateEvents(config);
  const complete = options.complete !== undefined ? Boolean(options.complete) : true;
  const maxEvents = typeof options.maxEvents === 'number' ? options.maxEvents : allEvents.length;
  const events = complete ? allEvents : allEvents.slice(0, maxEvents);

  const trace = {
    schemaVersion: scenario.schemaVersion,
    scenario: scenario.id,
    rulesVersion: scenario.rulesVersion,
    source: 'simulation',
    runId,
    config,
    complete,
    events,
  };

  trace.evaluation = scenario.evaluateTrace(trace);
  return trace;
}

/**
 * Evaluate an arbitrary trace object (e.g., unit test fixtures with nonmatching
 * echoes or incomplete runs) using the scenario's independent evaluator.
 */
export function evaluateArbitraryTrace(scenarioId, trace) {
  const scenario = getScenario(scenarioId);
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`);
  return scenario.evaluateTrace(trace);
}

/**
 * Build the downloadable JSON export payload matching the exact traces on screen.
 * Never attaches a verification badge or claims a live agent was tested.
 */
export function buildExportPayload(scenarioId, traceA, traceB, comparison) {
  const scenario = getScenario(scenarioId);
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`);

  const payload = {
    schemaVersion: scenario.schemaVersion,
    scenario: scenario.id,
    rulesVersion: scenario.rulesVersion,
    source: 'simulation',
    notice: 'Browser simulation trace exported locally. This simulation does not issue a verification badge and did not test a live external agent.',
    runs: {
      A: traceA,
    },
  };

  if (traceB) {
    payload.runs.B = traceB;
  }

  if (comparison) {
    payload.comparison = {
      hasObservableDifference: comparison.hasDifference,
      firstDifferenceCheckpoint: comparison.firstDifferenceCheckpoint,
      summary: comparison.summary,
    };
  }

  return payload;
}
