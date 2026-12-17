/* Privacy-conscious aggregate measurement module for Agent Sandbox.
   - Zero external tracking dependencies, zero cookies, zero persistent storage.
   - Collection is DISABLED by default (COLLECTION_ENABLED = false). No network
     requests or beacons are sent until explicitly enabled with an approved
     aggregate transport in a future release.
   - Strictly allowlists event names and aggregate scalar properties; drops all
     experimental inputs, custom balances, predictions, trace contents, URLs,
     and personal identifiers before recording. */

export const COLLECTION_ENABLED = false;

const MAX_BUFFER_SIZE = 100;

const ALLOWLIST = Object.freeze({
  sandbox_launch: {
    surface: new Set(['home_preview', 'sandbox_page']),
    scenario: new Set(['duplicate', 'conflict', 'transfer']),
  },
  experiment_completed: {
    scenario: new Set(['duplicate', 'conflict', 'transfer']),
    view: new Set(['quick', 'compare', 'developer']),
    verdict: new Set(['PASS', 'FAIL', 'NOT_OBSERVED', 'INCOMPLETE']),
  },
  comparison_run: {
    scenario: new Set(['duplicate', 'conflict', 'transfer']),
    view: new Set(['compare', 'developer']),
    has_difference: new Set([true, false]),
  },
  trace_export: {
    scenario: new Set(['duplicate', 'conflict', 'transfer']),
    mode: new Set(['single', 'compare']),
  },
  repo_click: {
    target: new Set(['agent_sandbox', 'website_source', 'github_profile', 'spec_or_commit']),
    surface: new Set(['post_result', 'developer_panel', 'evidence_section', 'collaboration_section']),
  },
  collaboration_interest: {
    channel: new Set(['contact_page', 'inquiry_form', 'github_repo']),
    surface: new Set(['sandbox_page', 'research_page']),
  },
});

export const ALLOWED_EVENT_NAMES = Object.freeze(Object.keys(ALLOWLIST));

const memoryBuffer = [];

/**
 * Strictly validate and scrub an event payload against the allowlist.
 * Returns null if the event name is unknown or any required field is invalid.
 * Any unlisted field (inputs, balances, predictions, trace JSON, PII) is dropped.
 */
export function sanitizeMetricEvent(eventName, rawProps = {}) {
  const schema = ALLOWLIST[eventName];
  if (!schema || !rawProps || typeof rawProps !== 'object') return null;

  const cleanProps = Object.create(null);
  for (const [key, allowedValues] of Object.entries(schema)) {
    const val = rawProps[key];
    if (!allowedValues.has(val)) return null;
    cleanProps[key] = val;
  }

  return {
    event: eventName,
    props: { ...cleanProps },
  };
}

/**
 * Record an aggregate event locally in memory (never persisted, never transmitted
 * while COLLECTION_ENABLED is false).
 */
export function recordMetric(eventName, rawProps = {}) {
  const sanitized = sanitizeMetricEvent(eventName, rawProps);
  if (!sanitized) return null;

  if (memoryBuffer.length >= MAX_BUFFER_SIZE) {
    memoryBuffer.shift();
  }
  memoryBuffer.push(sanitized);

  // Explicit gate: do not transmit anything while collection is disabled.
  if (!COLLECTION_ENABLED) {
    return sanitized;
  }

  return sanitized;
}

export function getRecordedMetrics() {
  return memoryBuffer.map((entry) => ({
    event: entry.event,
    props: { ...entry.props },
  }));
}

export function clearRecordedMetrics() {
  memoryBuffer.length = 0;
}

// Read-only browser inspection helper for local preview & automated tests
if (typeof window !== 'undefined') {
  window.__SANDBOX_METRICS__ = {
    collectionEnabled: COLLECTION_ENABLED,
    allowedEvents: ALLOWED_EVENT_NAMES,
    inspect: getRecordedMetrics,
    count: () => memoryBuffer.length,
    clear: clearRecordedMetrics,
  };
}
