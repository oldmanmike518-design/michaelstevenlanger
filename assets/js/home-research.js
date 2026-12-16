/* Rotating editorial selection on the homepage #research panel.
   Strict CSP compliant (zero inline styles). Without JS, all three curated
   selections remain visible in static HTML. Respects prefers-reduced-motion. */
(function () {
  'use strict';

  function init() {
    var root = document.getElementById('home-editorial');
    if (!root) return;

    var slides = Array.prototype.slice.call(root.querySelectorAll('[data-editorial-slide]'));
    var tabBtns = Array.prototype.slice.call(root.querySelectorAll('[data-editorial-tab]'));
    var prevBtn = document.getElementById('editorial-prev');
    var nextBtn = document.getElementById('editorial-next');
    var toggleBtn = document.getElementById('editorial-toggle');
    var statusEl = document.getElementById('editorial-status');

    if (slides.length < 2) return;

    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var active = 0;
    var paused = reducedMotion;
    var hovering = false;
    var timer = null;

    function render(announce) {
      slides.forEach(function (slide, idx) {
        slide.hidden = idx !== active;
      });
      tabBtns.forEach(function (btn, idx) {
        btn.setAttribute('aria-pressed', idx === active ? 'true' : 'false');
      });
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
        toggleBtn.textContent = paused ? 'Resume' : 'Pause';
      }
      if (announce && statusEl) {
        var title = slides[active].querySelector('h3');
        statusEl.textContent = 'Showing selection ' + (active + 1) + ' of ' + slides.length +
          (title ? ': ' + title.textContent : '');
      }
    }

    function step(delta, announce) {
      active = (active + delta + slides.length) % slides.length;
      render(announce);
    }

    function schedule() {
      if (timer) clearInterval(timer);
      timer = null;
      if (paused || reducedMotion) return;
      timer = setInterval(function () {
        if (!hovering && !document.hidden) step(1, false);
      }, 9000);
    }

    tabBtns.forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        active = idx;
        paused = true;
        render(true);
        schedule();
      });
    });

    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        paused = true;
        step(-1, true);
        schedule();
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        paused = true;
        step(1, true);
        schedule();
      });
    }

    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        paused = !paused;
        render(false);
        schedule();
      });
    }

    root.addEventListener('mouseenter', function () { hovering = true; });
    root.addEventListener('mouseleave', function () { hovering = false; });
    root.addEventListener('focusin', function () { hovering = true; });
    root.addEventListener('focusout', function () { hovering = false; });

    render(false);
    schedule();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
