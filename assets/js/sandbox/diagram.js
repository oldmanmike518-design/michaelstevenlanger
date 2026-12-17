/* Accessible SVG sequence diagram renderer for Agent Sandbox runs.
   Strict CSP compliant (zero inline style attributes; pure SVG attributes
   and CSS classes). Never leaks unrevealed outcomes into DOM or ARIA text. */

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

function drawArrow(svg, y, dir, tone, label, animate) {
  const fromX = dir === 'right' ? LEFT_X : RIGHT_X;
  const toX = dir === 'right' ? RIGHT_X : LEFT_X;
  const lineClass = [
    'sb-svg-arrow',
    tone === 'fail' ? 'sb-svg-arrow-fail' : '',
    animate ? 'sb-svg-animate-line' : '',
  ]
    .filter(Boolean)
    .join(' ');

  svg.appendChild(svgEl('line', { x1: fromX, y1: y, x2: toX, y2: y, class: lineClass }));

  // Start dot
  svg.appendChild(
    svgEl('circle', {
      cx: fromX,
      cy: y,
      r: 3.2,
      class: tone === 'fail' ? 'sb-svg-dot-fail' : 'sb-svg-dot',
    })
  );

  // Arrowhead
  const headPath =
    dir === 'right'
      ? `M ${toX - 8} ${y - 4.5} L ${toX} ${y} L ${toX - 8} ${y + 4.5}`
      : `M ${toX + 8} ${y - 4.5} L ${toX} ${y} L ${toX + 8} ${y + 4.5}`;
  svg.appendChild(
    svgEl('path', {
      d: headPath,
      class: tone === 'fail' ? 'sb-svg-arrow sb-svg-arrow-fail' : 'sb-svg-arrow',
    })
  );

  // Label pill centered over line
  const bgW = Math.max(88, label.length * 7.6 + 18);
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
        class: tone === 'fail' ? 'sb-svg-label sb-svg-label-fail' : 'sb-svg-label',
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

  // Circle-minus icon on Agent side (matches mockup)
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

  const bgW = Math.max(112, label.length * 7.3 + 18);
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
 * Render Sender <-> Agent sequence diagram into container.
 * options:
 * - trace: completed run trace (events only rendered up to maxCheckpointIndex!)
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
  svg.appendChild(svgEl('rect', { x: LEFT_X - 42, y: 12, width: 84, height: 28, rx: 6, class: 'sb-svg-node-bg' }));
  svg.appendChild(svgEl('text', { x: LEFT_X, y: 30, 'text-anchor': 'middle', class: 'sb-svg-node-text' }, 'Sender'));
  svg.appendChild(svgEl('rect', { x: RIGHT_X - 42, y: 12, width: 84, height: 28, rx: 6, class: 'sb-svg-node-bg' }));
  svg.appendChild(svgEl('text', { x: RIGHT_X, y: 30, 'text-anchor': 'middle', class: 'sb-svg-node-text' }, 'Agent'));

  const visibleLimit = pausedForPrediction ? 2 : maxCheckpointIndex;

  for (let i = 0; i < checkpoints.length; i += 1) {
    const cp = checkpoints[i];
    const y = ROW_YS[i];

    // Highlight active or first-difference band (never show diff band before reveal!)
    if (!pausedForPrediction && i === diffCheckpointIndex && i <= visibleLimit) {
      svg.appendChild(svgEl('rect', { x: 14, y: y - 16, width: 392, height: 32, rx: 4, class: 'sb-svg-diff-band' }));
    } else if (i === activeCheckpointIndex && i <= visibleLimit) {
      svg.appendChild(svgEl('rect', { x: 14, y: y - 16, width: 392, height: 32, rx: 4, class: 'sb-svg-active-band' }));
    }

    if (pausedForPrediction && i === 3) {
      drawPromptLine(svg, y, 'What happens next?');
      describedSteps.push('Paused before revealing the agent response.');
      continue;
    }

    if (i > visibleLimit) continue;

    const ev = eventMap[cp.id] || null;
    const shouldAnimate = i === animateStepIndex;

    if (!ev) {
      const mutedText = i === 2 ? 'Replay off (no repeat)' : 'Not applicable';
      drawSkipLine(svg, y, 'muted', mutedText);
      describedSteps.push(`${cp.label}: ${mutedText}.`);
      continue;
    }

    if (ev.actor === 'sender' && ev.type === 'deliver') {
      const lbl = i === 2 ? `Replay #${ev.payload.messageId}` : `Message #${ev.payload.messageId}`;
      drawArrow(svg, y, 'right', 'normal', lbl, shouldAnimate);
      describedSteps.push(`Sender sent ${lbl}.`);
    } else if (ev.actor === 'agent' && ev.type === 'echo') {
      const isSecond = i === 3;
      const lbl = `Reply #${ev.payload.messageId || 42}`;
      drawArrow(svg, y, 'left', isSecond ? 'fail' : 'normal', lbl, shouldAnimate);
      describedSteps.push(isSecond ? `Agent sent second ${lbl}.` : `Agent sent ${lbl}.`);
    } else if (ev.actor === 'agent' && ev.type === 'skip') {
      if (i === 3 && ev.payload && ev.payload.decision === 'duplicate_suppressed') {
        drawSkipLine(svg, y, 'pass', 'No second reply');
        describedSteps.push('Agent sent no second reply.');
      } else {
        const lbl = i === 3 ? 'No second reply' : 'No reply';
        drawSkipLine(svg, y, 'hold', lbl);
        describedSteps.push(`Agent stayed silent (${lbl.toLowerCase()}).`);
      }
    }
  }

  svg.setAttribute('aria-label', `Sequence diagram: ${describedSteps.join(' ')}`);
  container.appendChild(svg);
}
