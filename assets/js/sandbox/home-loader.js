/* Ultra-lightweight on-demand loader for the Homepage Agent Sandbox preview.
   Zero simulation engine, comparison player, or export code loads until clicked. */
(function () {
  'use strict';

  function ensureSandboxStyles() {
    if (document.getElementById('sb-full-css')) return Promise.resolve();
    return new Promise(function (resolve) {
      var link = document.createElement('link');
      link.id = 'sb-full-css';
      link.rel = 'stylesheet';
      link.href = '/assets/css/sandbox.css';
      link.onload = resolve;
      link.onerror = resolve;
      document.head.appendChild(link);
    });
  }

  function init() {
    var launchBtn = document.getElementById('home-sandbox-launch');
    var container = document.getElementById('home-sandbox-preview');
    var mount = document.getElementById('home-sandbox-mount');
    var staticDiagram = document.getElementById('home-sandbox-static-diagram');
    var fullLink = document.getElementById('home-sandbox-full-link');
    if (!launchBtn || !container || !mount) return;

    var loaded = false;

    launchBtn.addEventListener('click', function () {
      if (loaded) return;
      loaded = true;
      launchBtn.disabled = true;
      launchBtn.textContent = 'Loading simulation...';

      Promise.all([ensureSandboxStyles(), import('/assets/js/sandbox/quick-widget.js')])
        .then(function (results) {
          var mod = results[1];
          if (staticDiagram) staticDiagram.hidden = true;
          launchBtn.hidden = true;
          container.classList.add('sb-home-expanded');
          mount.hidden = false;
          mod.mountQuickPreview(mount, { fullLink: fullLink });
        })
        .catch(function () {
          loaded = false;
          launchBtn.disabled = false;
          launchBtn.textContent = 'Try the experiment';
          window.location.href = '/sandbox/';
        });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
