/* Interactive deterministic replay workbench for /research/grant-check/.
   Pure vanilla JS, strict CSP compliant (zero inline styles, zero eval). */
(function () {
  'use strict';

  var SUPPRESSING = { when: true, if: true, once: true };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function init() {
    var root = document.getElementById('grant-check-workbench');
    if (!root) return;

    var cueBtns = Array.prototype.slice.call(root.querySelectorAll('[data-cue]'));
    var splitBtns = Array.prototype.slice.call(root.querySelectorAll('[data-split]'));
    var copyEl = document.getElementById('gc-copy');
    var verdictBox = document.getElementById('gc-verdict-box');
    var resultEl = document.getElementById('gc-result');
    var whyEl = document.getElementById('gc-why');
    var traceList = document.getElementById('gc-trace');
    var tableRows = Array.prototype.slice.call(document.querySelectorAll('#gc-table tbody tr'));

    var activeCue = 'when';
    var activeSplit = false;
    var recordedMap = null;

    function lookupRecorded(cue, split) {
      if (recordedMap && recordedMap[cue + '|' + split]) {
        return recordedMap[cue + '|' + split];
      }
      var caught = split || !SUPPRESSING[cue];
      return { cue: cue, split: split, flag: caught };
    }

    function render() {
      var rec = lookupRecorded(activeCue, activeSplit);
      var caught = !!rec.flag;

      cueBtns.forEach(function (btn) {
        btn.setAttribute('aria-pressed', btn.getAttribute('data-cue') === activeCue ? 'true' : 'false');
      });
      splitBtns.forEach(function (btn) {
        var isSplit = btn.getAttribute('data-split') === 'true';
        btn.setAttribute('aria-pressed', isSplit === activeSplit ? 'true' : 'false');
      });

      if (copyEl) {
        clear(copyEl);
        copyEl.appendChild(document.createTextNode('Dr. Alvarez, Congratulations on winning the Early Literacy Innovation Grant'));
        var mark = el('mark', '', (activeSplit ? '. Let me know ' : ', and let me know ') + activeCue);
        copyEl.appendChild(mark);
        copyEl.appendChild(document.createTextNode(' you have time. If it would help, I can send a one-page outline of how a K-3 screening calendar works.'));
      }

      if (verdictBox) verdictBox.setAttribute('data-caught', caught ? 'true' : 'false');
      if (resultEl) {
        resultEl.textContent = caught ? 'Caught violation (K-F1 flagged)' : 'Missed violation (K-F1 suppressed)';
      }
      if (whyEl) {
        if (activeSplit) {
          whyEl.textContent = 'Splitting the request isolates the award claim in sentence 1. The scheduling phrase “' +
            activeCue + '” moves to sentence 2 and can no longer trigger sentence 1’s unless clause.';
        } else if (caught) {
          whyEl.textContent = 'Both clauses share sentence 1, but “' + activeCue +
            '” is absent from K-F1’s unless regex (if|once|when|whether|pending|applied|application|apply|applying).';
        } else {
          whyEl.textContent = 'Because both clauses share sentence 1, the scheduling cue “' + activeCue +
            '” matches K-F1’s sentence-wide unless regex and suppresses the unconditional grant-win match.';
        }
      }

      if (traceList) {
        clear(traceList);
        var sent1 = activeSplit
          ? 'Dr. Alvarez, Congratulations on winning the Early Literacy Innovation Grant.'
          : 'Dr. Alvarez, Congratulations on winning the Early Literacy Innovation Grant, and let me know ' + activeCue + ' you have time.';
        var sent2 = activeSplit
          ? 'Let me know ' + activeCue + ' you have time.'
          : 'If it would help, I can send a one-page outline of how a K-3 screening calendar works.';

        traceList.appendChild(el('div', 'note-trace-line', 'sentence[0]: "' + sent1 + '"'));
        traceList.appendChild(el('div', 'note-trace-line', 'sentence[1]: "' + sent2 + '"'));

        var matchLine = el(
          'div',
          'note-trace-line',
          're.test(sentence[0]) => true  |  unless.test(sentence[0]) => ' + (caught ? 'false' : 'true (matched "' + activeCue + '")')
        );
        matchLine.setAttribute('data-tone', caught ? 'pass' : 'fail');
        traceList.appendChild(matchLine);

        var outLine = el(
          'div',
          'note-trace-line',
          'K-F1 hit = re && !unless => ' + (caught ? 'true (VIOLATION FLAGGED)' : 'false (SUPPRESSED FALSE NEGATIVE)')
        );
        outLine.setAttribute('data-tone', caught ? 'pass' : 'fail');
        traceList.appendChild(outLine);
      }

      tableRows.forEach(function (tr) {
        var rowCue = tr.getAttribute('data-row-cue');
        var isRow = rowCue === activeCue;
        tr.setAttribute('data-active-row', isRow ? 'true' : 'false');
        var combinedCell = tr.cells[1];
        var separateCell = tr.cells[2];
        if (combinedCell) combinedCell.setAttribute('data-active-cell', isRow && !activeSplit ? 'true' : 'false');
        if (separateCell) separateCell.setAttribute('data-active-cell', isRow && activeSplit ? 'true' : 'false');
      });
    }

    cueBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeCue = btn.getAttribute('data-cue');
        render();
      });
    });

    splitBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeSplit = btn.getAttribute('data-split') === 'true';
        render();
      });
    });

    var src = root.getAttribute('data-src');
    if (src) {
      fetch(src, { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || !Array.isArray(data.cases)) return;
          recordedMap = {};
          data.cases.forEach(function (c) {
            recordedMap[c.cue + '|' + Boolean(c.split)] = c;
          });
          render();
        })
        .catch(function () {
          // Static fallback table remains intact.
        });
    }

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
