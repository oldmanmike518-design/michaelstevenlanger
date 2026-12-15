/* Lightweight progressive-enhancement reader for /research/data/index.json.
   Allows future published entries to appear automatically across /research/,
   /education/, and related-research slots without duplicating canonical HTML.
   Strict CSP compliant (zero inline styles). */
(function () {
  'use strict';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function disciplineLabel(disciplines, id) {
    for (var i = 0; i < disciplines.length; i++) {
      if (disciplines[i].id === id) return disciplines[i].label;
    }
    return id;
  }

  function buildCard(entry, disciplines) {
    var card = el('article', 'research-entry-card');
    card.setAttribute('data-entry-id', entry.id);

    var badges = el('div', 'featured-note-badges');
    var pill = el('span', 'pill', entry.evidence_status);
    pill.setAttribute('data-tone', entry.evidence_tone || 'neutral');
    badges.appendChild(pill);
    if (entry.published_display) {
      badges.appendChild(el('span', 'discipline-tag', entry.published_display));
    }
    card.appendChild(badges);

    card.appendChild(el('h3', '', entry.title));
    card.appendChild(el('p', '', entry.key_finding || entry.summary));

    if (Array.isArray(entry.disciplines) && entry.disciplines.length) {
      var tags = el('div', 'tag-row');
      entry.disciplines.forEach(function (d) {
        tags.appendChild(el('span', 'discipline-tag', disciplineLabel(disciplines, d)));
      });
      card.appendChild(tags);
    }

    var foot = el('div', 'research-entry-foot');
    var readLink = el('a', 'project-link', 'Read study');
    readLink.href = entry.url;
    foot.appendChild(readLink);
    if (Array.isArray(entry.downloads) && entry.downloads.length) {
      var dl = el('a', 'project-link', entry.downloads[0].label);
      dl.href = entry.downloads[0].url;
      foot.appendChild(dl);
    }
    card.appendChild(foot);
    return card;
  }

  function initFeed(host, data) {
    var section = host.getAttribute('data-research-feed');
    var excludeRaw = host.getAttribute('data-exclude') || '';
    var exclude = excludeRaw ? excludeRaw.split(',').map(function (s) { return s.trim(); }) : [];

    var entries = (data.entries || []).filter(function (entry) {
      var inSection = !section || (Array.isArray(entry.sections) && entry.sections.indexOf(section) !== -1);
      var excluded = exclude.indexOf(entry.id) !== -1;
      return inSection && !excluded;
    });

    if (!entries.length) {
      host.hidden = true;
      return;
    }

    host.hidden = false;
    var activeDisc = 'all';

    // Only show discipline filter buttons when >= 2 publications exist (never empty categories).
    var usedDiscs = [];
    entries.forEach(function (e) {
      (e.disciplines || []).forEach(function (d) {
        if (usedDiscs.indexOf(d) === -1) usedDiscs.push(d);
      });
    });

    function draw() {
      clear(host);

      if (section === 'research' && entries.length >= 2 && usedDiscs.length >= 2) {
        var bar = el('div', 'research-filter-bar');
        bar.appendChild(el('span', 'selector-label', 'Filter by discipline'));
        var grp = el('div', 'control-group');
        grp.setAttribute('role', 'group');
        grp.setAttribute('aria-label', 'Filter published studies by discipline');

        var allBtn = el('button', 'control-btn', 'All');
        allBtn.type = 'button';
        allBtn.setAttribute('aria-pressed', activeDisc === 'all' ? 'true' : 'false');
        allBtn.addEventListener('click', function () { activeDisc = 'all'; draw(); });
        grp.appendChild(allBtn);

        usedDiscs.forEach(function (d) {
          var btn = el('button', 'control-btn', disciplineLabel(data.disciplines || [], d));
          btn.type = 'button';
          btn.setAttribute('aria-pressed', activeDisc === d ? 'true' : 'false');
          btn.addEventListener('click', function () { activeDisc = d; draw(); });
          grp.appendChild(btn);
        });
        bar.appendChild(grp);
        host.appendChild(bar);
      }

      var filtered = activeDisc === 'all'
        ? entries
        : entries.filter(function (e) { return (e.disciplines || []).indexOf(activeDisc) !== -1; });

      var grid = el('div', 'research-archive-grid');
      filtered.forEach(function (entry) {
        grid.appendChild(buildCard(entry, data.disciplines || []));
      });
      host.appendChild(grid);
    }

    draw();
  }

  function initRelated(host, data) {
    var currentId = host.getAttribute('data-related-for');
    if (!currentId) return;
    var current = null;
    (data.entries || []).forEach(function (e) {
      if (e.id === currentId) current = e;
    });
    if (!current || !Array.isArray(current.related_research) || !current.related_research.length) {
      host.hidden = true;
      return;
    }

    var related = (data.entries || []).filter(function (e) {
      return current.related_research.indexOf(e.id) !== -1;
    });
    if (!related.length) {
      host.hidden = true;
      return;
    }

    host.hidden = false;
    clear(host);
    var grid = el('div', 'research-archive-grid');
    related.forEach(function (entry) {
      grid.appendChild(buildCard(entry, data.disciplines || []));
    });
    host.appendChild(grid);
  }

  function init() {
    var feeds = document.querySelectorAll('[data-research-feed]');
    var relatedSlots = document.querySelectorAll('[data-related-for]');
    if (!feeds.length && !relatedSlots.length) return;

    fetch('/research/data/index.json', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.entries)) return;
        Array.prototype.forEach.call(feeds, function (node) { initFeed(node, data); });
        Array.prototype.forEach.call(relatedSlots, function (node) { initRelated(node, data); });
      })
      .catch(function () {
        // Static HTML remains fully accessible without JS.
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
