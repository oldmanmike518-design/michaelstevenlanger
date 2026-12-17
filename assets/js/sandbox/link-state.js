/* Strict allowlist URL fragment encoder/decoder for reproducible Sandbox links.
   Supports all registered scenarios (duplicate, conflict, transfer) while
   maintaining full backward compatibility with Milestone 1 duplicate links:
   /sandbox/#v=1&scenario=duplicate&rules=1&a=every&ar=1&b=once&br=1&view=compare&run=B&at=after-replay&revealed=1

   Security & integrity rules:
   - Never trusts a verdict or prediction supplied in a link.
   - Rejects malformed, duplicated, unknown, or oversized parameters safely.
   - Never renders URL input as HTML.
   - Flags unsupported link, scenario, or rules versions explicitly instead of
     silently substituting outcomes. */

import { getScenario } from './engine.js';

export const LINK_VERSION = 1;
const MAX_HASH_LENGTH = 512;

const COMMON_KEYS = new Set(['v', 'scenario', 'rules', 'view', 'run', 'at', 'revealed']);
const VALID_VIEWS = new Set(['quick', 'compare', 'developer']);
const VALID_RUNS = new Set(['A', 'B']);

export function defaultLinkState(scenarioId = 'duplicate') {
  const sc = getScenario(scenarioId) || getScenario('duplicate');
  const configA = { ...sc.defaultA };
  const configB = { ...sc.defaultB };
  const base = {
    v: LINK_VERSION,
    scenario: sc.id,
    rules: sc.rulesVersion,
    configA,
    configB,
    view: 'quick',
    run: 'A',
    at: sc.predictionCheckpoint,
    revealed: false,
  };
  if (sc.id === 'duplicate') {
    base.a = configA.rule;
    base.ar = configA.replay;
    base.b = configB.rule;
    base.br = configB.replay;
  }
  return base;
}

export function encodeLinkState(state) {
  const scenarioId = state && state.scenario && getScenario(state.scenario) ? state.scenario : 'duplicate';
  const sc = getScenario(scenarioId);

  // Support both { configA, configB } and legacy Milestone 1 flat { a, ar, b, br } inputs
  const cfgA =
    state && state.configA
      ? sc.normalizeConfig(state.configA)
      : sc.id === 'duplicate' && state && (state.a !== undefined || state.ar !== undefined)
        ? sc.normalizeConfig({ rule: state.a, replay: state.ar })
        : { ...sc.defaultA };

  const cfgB =
    state && state.configB
      ? sc.normalizeConfig(state.configB)
      : sc.id === 'duplicate' && state && (state.b !== undefined || state.br !== undefined)
        ? sc.normalizeConfig({ rule: state.b, replay: state.br })
        : { ...sc.defaultB };

  const validCheckpoints = sc.checkpoints.map((c) => c.id);
  const view = state && VALID_VIEWS.has(state.view) ? state.view : 'quick';
  const run = state && VALID_RUNS.has(state.run) ? state.run : 'A';
  const at = state && validCheckpoints.includes(state.at) ? state.at : sc.predictionCheckpoint;
  const revealed = Boolean(state && state.revealed);

  const params = [
    ['v', String(LINK_VERSION)],
    ['scenario', sc.id],
    ['rules', String(sc.rulesVersion)],
    ...sc.encodeParams(cfgA, cfgB),
    ['view', view],
    ['run', run],
    ['at', at],
    ['revealed', revealed ? '1' : '0'],
  ];

  return '#' + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

export function buildSandboxHref(state, basePath = '/sandbox/') {
  return basePath + encodeLinkState(state);
}

/**
 * Parse and validate a URL fragment.
 * Returns { state, hasParams, warning, warningDetail }
 * warning is one of: null | 'unsupported_version' | 'invalid_link'
 */
export function parseLinkState(rawHash) {
  const defaults = defaultLinkState('duplicate');
  if (!rawHash || rawHash === '#') {
    return { state: defaults, hasParams: false, warning: null, warningDetail: null };
  }

  const clean = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!clean) {
    return { state: defaults, hasParams: false, warning: null, warningDetail: null };
  }

  // Allow plain page anchor links (no "=" sign) without flagging as invalid sandbox state
  if (!clean.includes('=')) {
    return { state: defaults, hasParams: false, warning: null, warningDetail: null };
  }

  if (clean.length > MAX_HASH_LENGTH) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'invalid_link',
      warningDetail: 'The link parameters exceeded the maximum length and were ignored. Defaults are loaded.',
    };
  }

  const pairs = clean.split('&');
  const seen = new Set();
  const map = Object.create(null);

  for (const pair of pairs) {
    if (!pair || !pair.includes('=')) {
      return {
        state: defaults,
        hasParams: true,
        warning: 'invalid_link',
        warningDetail: 'The link format was malformed and could not be applied. Defaults are loaded.',
      };
    }
    const eqIdx = pair.indexOf('=');
    const key = pair.slice(0, eqIdx);
    const rawVal = pair.slice(eqIdx + 1);

    if (!key || !/^[a-z0-9_]+$/.test(key) || seen.has(key)) {
      return {
        state: defaults,
        hasParams: true,
        warning: 'invalid_link',
        warningDetail: 'The link contained unrecognized or duplicated settings and was not applied.',
      };
    }
    seen.add(key);

    let val;
    try {
      val = decodeURIComponent(rawVal);
    } catch {
      return {
        state: defaults,
        hasParams: true,
        warning: 'invalid_link',
        warningDetail: 'The link encoding was invalid. Defaults are loaded.',
      };
    }
    map[key] = val;
  }

  // Version check: never silently substitute outcomes for unknown link, scenario, or rules versions
  if (map.v !== undefined && map.v !== String(LINK_VERSION)) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: `This link uses format version ${map.v.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 12) || 'unknown'}, which is not supported here. Restart with current rules (v1) to run the experiment.`,
    };
  }

  const scenarioId = map.scenario !== undefined ? map.scenario : 'duplicate';
  const sc = getScenario(scenarioId);
  if (!sc) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: `This link references experiment "${scenarioId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'unknown'}", which is not available in this preview.`,
    };
  }

  if (map.rules !== undefined && map.rules !== String(sc.rulesVersion)) {
    return {
      state: defaultLinkState(sc.id),
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: `This link targets rules version ${map.rules.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 12) || 'unknown'}, which is unavailable. Restart with current rules (v${sc.rulesVersion}) to run the experiment.`,
    };
  }

  const scDefaults = defaultLinkState(sc.id);

  // Split common vs scenario-specific keys for strict allowlist validation
  const scenarioMap = Object.create(null);
  for (const [k, v] of Object.entries(map)) {
    if (!COMMON_KEYS.has(k)) {
      scenarioMap[k] = v;
    }
  }

  const parsedSc = sc.parseParams(scenarioMap);
  if (!parsedSc.valid) {
    return {
      state: scDefaults,
      hasParams: true,
      warning: 'invalid_link',
      warningDetail:
        parsedSc.reason === 'unknown_param'
          ? 'The link contained unrecognized or duplicated settings and was not applied.'
          : 'One or more link parameters were out of range. Defaults are loaded.',
    };
  }

  const parseBool = (v, fallback) => {
    if (v === undefined) return fallback;
    if (v === '1') return true;
    if (v === '0') return false;
    return null;
  };

  const revealed = parseBool(map.revealed, scDefaults.revealed);
  const validCheckpoints = sc.checkpoints.map((c) => c.id);

  if (
    revealed === null ||
    (map.view !== undefined && !VALID_VIEWS.has(map.view)) ||
    (map.run !== undefined && !VALID_RUNS.has(map.run)) ||
    (map.at !== undefined && !validCheckpoints.includes(map.at))
  ) {
    return {
      state: scDefaults,
      hasParams: true,
      warning: 'invalid_link',
      warningDetail: 'One or more link parameters were out of range. Defaults are loaded.',
    };
  }

  const resultState = {
    v: LINK_VERSION,
    scenario: sc.id,
    rules: sc.rulesVersion,
    configA: parsedSc.configA,
    configB: parsedSc.configB,
    view: map.view || scDefaults.view,
    run: map.run || scDefaults.run,
    at: map.at || scDefaults.at,
    revealed,
  };

  // Preserve Milestone 1 flat properties for duplicate consumers/tests
  if (sc.id === 'duplicate') {
    resultState.a = parsedSc.configA.rule;
    resultState.ar = parsedSc.configA.replay;
    resultState.b = parsedSc.configB.rule;
    resultState.br = parsedSc.configB.replay;
  }

  return {
    state: resultState,
    hasParams: true,
    warning: null,
    warningDetail: null,
  };
}
