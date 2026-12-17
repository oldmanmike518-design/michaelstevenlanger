/* Accessible SVG sequence diagram renderer for Agent Sandbox runs.
   Strict CSP compliant (zero inline style attributes; pure SVG attributes
   and CSS classes). Never leaks unrevealed outcomes into DOM or ARIA text.
   Delegates actor headers and row visual descriptors to the active scenario. */

import { getScenario } from './engine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = String(text);
  return node;
}

const LEFT_X = 76;
const RIGHT_X = 344;
const MID_X = (LEFT_X + RIGHT_X) / 2;
const ROW_YS = [76, 118, 160, 202];

function arrowToneClasses(tone) {
  if (tone === 'fail') {
    return { line: 'sb-svg-arrow-fail', dot: 'sb-svg-dot-fail', text: 'sb-svg-label-fail' };
  }
  if (tone === 'pass') {
    return { line: 'sb-svg-arrow-pass-solid', dot: 'sb-svg-dot-pass', text: 'sb-svg-label-pass' };
  }
  if (tone === 'hold') {
    return { line: 'sb-svg-arrow-hold-solid', dot: 'sb-svg-dot-hold', text: 'sb-svg-label-hold' };
  }
  return { line: '', dot: 'sb-svg-dot', text: '' };
}

function drawArrow(svg, y, dir, tone, label, animate) {
  const fromX = dir === 'right' ? LEFT_X : RIGHT_X;
  const toX = dir === 'right' ? RIGHT_X : LEFT_X;
  const tones = arrowToneClasses(tone);

  const lineClass = ['sb-svg-arrow', tones.line, animate ? 'sb-svg-animate-line' : '']
    .filter(Boolean)
    .join(' ');

  svg.appendChild(svgEl('line', { x1: fromX, y1: y, x2: toX, y2: y, class: lineClass }));

  // Start dot
  svg.appendChild(svgEl('circle', { cx: fromX, cy: y, r: 3.2, class: tones.dot }));

  // Arrowhead
  const headPath =
    dir === 'right'
      ? `M ${toX - 8} ${y - 4.5} L ${toX} ${y} L ${toX - 8} ${y + 4.5}`
      : `M ${toX + 8} ${y - 4.5} L ${toX} ${y} L ${toX + 8} ${y + 4.5}`;
  svg.appendChild(
    svgEl('path', {
      d: headPath,
      class: ['sb-svg-arrow', tones.line].filter(Boolean).join(' '),
    })
  );

  // Label pill centered over line (clamped cleanly between actor lifelines)
  const bgW = Math.min(254, Math.max(88, label.length * 7.1 + 18));
  svg.appendChild(
    svgEl('rect', {
      x: MID_X - bgW / 2,
      y: y - 10,
      width: bgW,
      height: 20,
      rx: 3,
      class: 'sb-svg-label-bg',
    })
  );
  svg.appendChild(
    svgEl(
      'text',
      {
        x: MID_X,
        y: y + 4,
        'text-anchor': 'middle',
        class: ['sb-svg-label', tones.text].filter(Boolean).join(' '),
      },
      label
    )
  );
}

function drawSkipLine(svg, y, tone, label) {
  const cls =
    tone === 'pass'
      ? 'sb-svg-arrow-pass'
      : tone === 'hold'
        ? 'sb-svg-arrow-hold'
        : 'sb-svg-arrow-muted';

  svg.appendChild(svgEl('line', { x1: LEFT_X, y1: y, x2: RIGHT_X - 14, y2: y, class: cls }));

  if (tone === 'pass' || tone === 'hold') {
    const strokeCls = tone === 'pass' ? 'sb-svg-arrow-pass' : 'sb-svg-arrow-hold';
    svg.appendChild(
      svgEl('circle', {
        cx: RIGHT_X,
        cy: y,
        r: 7.5,
        fill: '#0a0a0a',
        class: strokeCls,
        'stroke-dasharray': 'none',
      })
    );
    svg.appendChild(
      svgEl('line', {
        x1: RIGHT_X - 3.8,
        y1: y,
        x2: RIGHT_X + 3.8,
        y2: y,
        class: strokeCls,
        'stroke-dasharray': 'none',
      })
    );
  }

  const bgW = Math.min(254, Math.max(112, label.length * 6.9 + 18));
  svg.appendChild(
    svgEl('rect', {
      x: MID_X - bgW / 2,
      y: y - 10,
      width: bgW,
      height: 20,
      rx: 3,
      class: 'sb-svg-label-bg',
    })
  );
  const textCls =
    tone === 'pass'
      ? 'sb-svg-label sb-svg-label-pass'
      : tone === 'hold'
        ? 'sb-svg-label sb-svg-label-hold'
        : 'sb-svg-label sb-svg-label-muted';
  svg.appendChild(svgEl('text', { x: MID_X, y: y + 4, 'text-anchor': 'middle', class: textCls }, label));
}

function drawPromptLine(svg, y, text) {
  svg.appendChild(
    svgEl(
      'text',
      {
        x: MID_X,
        y: y + 4,
        'text-anchor': 'middle',
        class: 'sb-svg-label sb-svg-label-hold',
      },
      text
    )
  );
}

/**
 * Render Actor-Left <-> Actor-Right sequence diagram into container.
 * options:
 * - trace: completed run trace (events only rendered up to maxCheckpointIndex!)
 * - scenario: optional scenario object (inferred from trace.scenario if omitted)
 * - checkpoints: checkpoint array
 * - maxCheckpointIndex: 0..3 (inclusive)
 * - activeCheckpointIndex: 0..3
 * - diffCheckpointIndex: -1 or 0..3 (only highlighted when revealed)
 * - pausedForPrediction: boolean (when true, row 3 shows "What happens next?" and NEVER leaks outcome)
 * - animateStepIndex: optional checkpoint index to animate draw
 */
export function renderSequenceDiagram(container, options) {
  const {
    trace,
    checkpoints,
    maxCheckpointIndex = 3,
    activeCheckpointIndex = 3,
    diffCheckpointIndex = -1,
    pausedForPrediction = false,
    animateStepIndex = -1,
  } = options;

  const scenario =
    options.scenario ||
    (trace && trace.scenario ? getScenario(trace.scenario) : getScenario('duplicate'));

  const actors = (scenario && scenario.actors) || { left: 'Sender', right: 'Agent' };
  const cps = checkpoints || (scenario ? scenario.checkpoints : []);

  while (container.firstChild) container.removeChild(container.firstChild);

  const eventMap = Object.create(null);
  if (trace && Array.isArray(trace.events)) {
    for (const ev of trace.events) {
      if (ev && ev.checkpoint) eventMap[ev.checkpoint] = ev;
    }
  }

  const describedSteps = [];
  const svg = svgEl('svg', {
    viewBox: '0 0 420 232',
    class: 'sb-diagram-svg',
    role: 'img',
  });

  // Actor lifelines
  svg.appendChild(svgEl('line', { x1: LEFT_X, y1: 42, x2: LEFT_X, y2: 222, class: 'sb-svg-lifeline' }));
  svg.appendChild(svgEl('line', { x1: RIGHT_X, y1: 42, x2: RIGHT_X, y2: 222, class: 'sb-svg-lifeline' }));

  // Actor header pills
  const leftW = Math.max(84, actors.left.length * 8.2 + 22);
  const rightW = Math.max(84, actors.right.length * 8.2 + 22);
  svg.appendChild(svgEl('rect', { x: LEFT_X - leftW / 2, y: 12, width: leftW, height: 28, rx: 6, class: 'sb-svg-node-bg' }));
  svg.appendChild(svgEl('text', { x: LEFT_X, y: 30, 'text-anchor': 'middle', class: 'sb-svg-node-text' }, actors.left));
  svg.appendChild(svgEl('rect', { x: RIGHT_X - rightW / 2, y: 12, width: rightW, height: 28, rx: 6, class: 'sb-svg-node-bg' }));
  svg.appendChild(svgEl('text', { x: RIGHT_X, y: 30, 'text-anchor': 'middle', class: 'sb-svg-node-text' }, actors.right));

  const visibleLimit = pausedForPrediction ? 2 : maxCheckpointIndex;

  for (let i = 0; i < cps.length; i += 1) {
    const cp = cps[i];
    const y = ROW_YS[i];

    // Highlight active or first-difference band (never show diff band before reveal!)
    if (!pausedForPrediction && i === diffCheckpointIndex && i <= visibleLimit) {
      svg.appendChild(svgEl('rect', { x: 14, y: y - 16, width: 392, height: 32, rx: 4, class: 'sb-svg-diff-band' }));
    } else if (i === activeCheckpointIndex && i <= visibleLimit) {
      svg.appendChild(svgEl('rect', { x: 14, y: y - 16, width: 392, height: 32, rx: 4, class: 'sb-svg-active-band' }));
    }

    if (pausedForPrediction && i === 3) {
      drawPromptLine(svg, y, 'What happens next?');
      describedSteps.push('Paused before revealing the outcome.');
      continue;
    }

    if (i > visibleLimit) continue;

    const ev = eventMap[cp.id] || null;
    const shouldAnimate = i === animateStepIndex;
    const rowSpec = scenario.diagramRow(i, ev, trace, { pausedForPrediction });

    if (rowSpec.kind === 'arrow') {
      drawArrow(svg, y, rowSpec.dir, rowSpec.tone, rowSpec.label, shouldAnimate);
    } else {
      drawSkipLine(svg, y, rowSpec.tone, rowSpec.label);
    }
    describedSteps.push(rowSpec.aria);
  }

  svg.setAttribute('aria-label', `Sequence diagram: ${describedSteps.join(' ')}`);
  container.appendChild(svg);
}
