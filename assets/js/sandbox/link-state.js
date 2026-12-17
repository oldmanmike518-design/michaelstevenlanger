/* Strict allowlist URL fragment encoder/decoder for reproducible Sandbox links.
   Example:
   /sandbox/#v=1&scenario=duplicate&rules=1&a=every&ar=1&b=once&br=1&view=compare&run=B&at=after-replay&revealed=1

   Security & integrity rules:
   - Never trusts a verdict or prediction supplied in a link.
   - Rejects malformed, duplicated, unknown, or oversized parameters safely.
   - Never renders URL input as HTML.
   - Flags unsupported link or rules versions explicitly instead of silently
     substituting outcomes. */

import { RULES_VERSION, VALID_CHECKPOINT_IDS, VALID_RULE_IDS } from './scenarios/duplicate.js';

export const LINK_VERSION = 1;
const MAX_HASH_LENGTH = 512;

const ALLOWED_KEYS = new Set([
  'v',
  'scenario',
  'rules',
  'a',
  'ar',
  'b',
  'br',
  'view',
  'run',
  'at',
  'revealed',
]);

const VALID_VIEWS = new Set(['quick', 'compare', 'developer']);
const VALID_RUNS = new Set(['A', 'B']);
const VALID_SCENARIOS = new Set(['duplicate']);

export function defaultLinkState() {
  return {
    v: LINK_VERSION,
    scenario: 'duplicate',
    rules: RULES_VERSION,
    a: 'every',
    ar: true,
    b: 'once',
    br: true,
    view: 'quick',
    run: 'A',
    at: 'replay',
    revealed: false,
  };
}

export function encodeLinkState(state) {
  const s = state || defaultLinkState();
  const params = [
    ['v', String(LINK_VERSION)],
    ['scenario', VALID_SCENARIOS.has(s.scenario) ? s.scenario : 'duplicate'],
    ['rules', String(RULES_VERSION)],
    ['a', VALID_RULE_IDS.includes(s.a) ? s.a : 'every'],
    ['ar', s.ar ? '1' : '0'],
    ['b', VALID_RULE_IDS.includes(s.b) ? s.b : 'once'],
    ['br', s.br ? '1' : '0'],
    ['view', VALID_VIEWS.has(s.view) ? s.view : 'quick'],
    ['run', VALID_RUNS.has(s.run) ? s.run : 'A'],
    ['at', VALID_CHECKPOINT_IDS.includes(s.at) ? s.at : 'replay'],
    ['revealed', s.revealed ? '1' : '0'],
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
  const defaults = defaultLinkState();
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

    if (!ALLOWED_KEYS.has(key) || seen.has(key)) {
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

  // Version check: never silently substitute outcomes for unknown link or rules versions
  if (map.v !== undefined && map.v !== String(LINK_VERSION)) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: `This link uses format version ${map.v.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 12) || 'unknown'}, which is not supported here. Restart with current rules (v1) to run the experiment.`,
    };
  }
  if (map.rules !== undefined && map.rules !== String(RULES_VERSION)) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: `This link targets rules version ${map.rules.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 12) || 'unknown'}, which is unavailable. Restart with current rules (v1) to run the experiment.`,
    };
  }
  if (map.scenario !== undefined && !VALID_SCENARIOS.has(map.scenario)) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'unsupported_version',
      warningDetail: 'This link references an experiment that is not available in this preview.',
    };
  }

  const boolFrom = (v, fallback) => {
    if (v === undefined) return fallback;
    if (v === '1') return true;
    if (v === '0') return false;
    return null;
  };

  const ar = boolFrom(map.ar, defaults.ar);
  const br = boolFrom(map.br, defaults.br);
  const revealed = boolFrom(map.revealed, defaults.revealed);

  if (
    ar === null ||
    br === null ||
    revealed === null ||
    (map.a !== undefined && !VALID_RULE_IDS.includes(map.a)) ||
    (map.b !== undefined && !VALID_RULE_IDS.includes(map.b)) ||
    (map.view !== undefined && !VALID_VIEWS.has(map.view)) ||
    (map.run !== undefined && !VALID_RUNS.has(map.run)) ||
    (map.at !== undefined && !VALID_CHECKPOINT_IDS.includes(map.at))
  ) {
    return {
      state: defaults,
      hasParams: true,
      warning: 'invalid_link',
      warningDetail: 'One or more link parameters were out of range. Defaults are loaded.',
    };
  }

  return {
    state: {
      v: LINK_VERSION,
      scenario: map.scenario || defaults.scenario,
      rules: RULES_VERSION,
      a: map.a || defaults.a,
      ar,
      b: map.b || defaults.b,
      br,
      view: map.view || defaults.view,
      run: map.run || defaults.run,
      at: map.at || defaults.at,
      revealed,
    },
    hasParams: true,
    warning: null,
    warningDetail: null,
  };
}
