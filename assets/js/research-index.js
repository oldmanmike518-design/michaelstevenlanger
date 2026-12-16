/* Progressive-enhancement archive search, category filtering, and registry
   reader for /research/data/index.json. Strict CSP compliant (zero inline
   styles, zero innerHTML). All 10 articles remain fully visible without JS. */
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

  function categoryLabel(categories, id) {
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === id) return categories[i].label;
    }
    return id;
  }

  function buildCard(entry, categories) {
    var card = el('article', 'research-entry-card');
    card.setAttribute('data-entry-id', entry.id);
    if (entry.category) card.setAttribute('data-category', entry.category);

    var badges = el('div', 'featured-note-badges');
    var pill = el('span', 'pill', entry.evidence_status);
    pill.setAttribute('data-tone', entry.evidence_tone || 'neutral');
    badges.appendChild(pill);
    if (entry.published_display) {
      badges.appendChild(el('span', 'discipline-tag', entry.published_display));
    }
    card.appendChild(badges);

    var metaParts = [categoryLabel(categories || [], entry.category), entry.project || entry.form, entry.work_date_display].filter(Boolean);
    card.appendChild(el('p', 'research-entry-meta', metaParts.join(' · ')));

    var heading = el('h3', '');
    var titleLink = el('a', 'card-title-link', entry.title);
    titleLink.href = entry.url;
    heading.appendChild(titleLink);
    card.appendChild(heading);

    card.appendChild(el('p', '', entry.summary));

    var foot = el('div', 'research-entry-foot');
    var readText = entry.interactive ? 'Try all 12 cases' : 'Read article';
    var readLink = el('a', 'project-link', readText);
    readLink.href = entry.url;
    foot.appendChild(readLink);
    if (entry.pdf) {
      var pdfLink = el('a', 'project-link', entry.pdf_label || 'PDF');
      pdfLink.href = entry.pdf;
      foot.appendChild(pdfLink);
    }
    card.appendChild(foot);
    return card;
  }

  function initArchiveControls() {
    var collection = document.getElementById('archive-collection');
    var searchInput = document.getElementById('research-search');
    var filterBtns = Array.prototype.slice.call(document.querySelectorAll('[data-category-filter]'));
    var statusEl = document.getElementById('archive-status');
    var emptyEl = document.getElementById('archive-empty');
    var resetBtn = document.getElementById('archive-reset');

    if (!collection) return;

    var cards = Array.prototype.slice.call(collection.querySelectorAll('[data-entry-id]'));
    var groups = Array.prototype.slice.call(collection.querySelectorAll('[data-category-group]'));
    var activeCategory = 'all';

    function update() {
      var query = searchInput ? searchInput.value.trim().toLowerCase() : '';
      var totalVisible = 0;

      cards.forEach(function (card) {
        var cat = card.getAttribute('data-category') || '';
        var catMatch = activeCategory === 'all' || cat === activeCategory;
        var haystack = (card.textContent + ' ' + (card.getAttribute('data-search-terms') || '')).toLowerCase();
        var queryMatch = !query || haystack.indexOf(query) !== -1;
        var show = catMatch && queryMatch;
        card.hidden = !show;
        if (show) totalVisible += 1;
      });

      groups.forEach(function (group) {
        var groupCards = Array.prototype.slice.call(group.querySelectorAll('[data-entry-id]'));
        var anyVisible = groupCards.some(function (c) { return !c.hidden; });
        group.hidden = !anyVisible;
      });

      filterBtns.forEach(function (btn) {
        var val = btn.getAttribute('data-category-filter');
        btn.setAttribute('aria-pressed', val === activeCategory ? 'true' : 'false');
      });

      if (statusEl) {
        var label = totalVisible === 1 ? '1 article' : totalVisible + ' articles';
        statusEl.textContent = 'Showing ' + label + ' of ' + cards.length;
      }

      if (emptyEl) {
        emptyEl.hidden = totalVisible > 0;
      }
    }

    filterBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeCategory = btn.getAttribute('data-category-filter') || 'all';
        update();
      });
    });

    if (searchInput) {
      searchInput.addEventListener('input', update);
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        activeCategory = 'all';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        update();
      });
    }

    update();
  }

  function initSecondaryFeed(host, data) {
    var section = host.getAttribute('data-research-feed');
    var excludeRaw = host.getAttribute('data-exclude') || '';
    var exclude = excludeRaw ? excludeRaw.split(',').map(function (s) { return s.trim(); }) : [];

    var entries = (data.entries || []).filter(function (entry) {
      var isPublished = entry.status === 'published' || Boolean(entry.published);
      var inSection = !section || (Array.isArray(entry.sections) && entry.sections.indexOf(section) !== -1);
      var excluded = exclude.indexOf(entry.id) !== -1;
      return isPublished && inSection && !excluded;
    });

    if (!entries.length) {
      host.hidden = true;
      return;
    }

    host.hidden = false;
    clear(host);
    var grid = el('div', 'research-archive-grid');
    entries.forEach(function (entry) {
      grid.appendChild(buildCard(entry, data.categories || []));
    });
    host.appendChild(grid);
  }

  function initRelated(host, data) {
    var currentId = host.getAttribute('data-related-for');
    if (!currentId) return;
    var current = null;
    (data.entries || []).forEach(function (e) {
      if (e.id === currentId) current = e;
    });
    if (!current || !Array.isArray(current.related_research) || !current.related_research.length) {
      return;
    }

    var related = (data.entries || []).filter(function (e) {
      return current.related_research.indexOf(e.id) !== -1;
    });
    if (!related.length) return;

    host.hidden = false;
    clear(host);
    var grid = el('div', 'research-archive-grid');
    related.forEach(function (entry) {
      grid.appendChild(buildCard(entry, data.categories || []));
    });
    host.appendChild(grid);
  }

  function init() {
    initArchiveControls();

    var feeds = document.querySelectorAll('[data-research-feed]');
    var relatedSlots = document.querySelectorAll('[data-related-for]');
    if (!feeds.length && !relatedSlots.length) return;

    fetch('/research/data/index.json', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.entries)) return;
        Array.prototype.forEach.call(feeds, function (node) {
          if (node.id === 'archive-collection') return;
          initSecondaryFeed(node, data);
        });
        Array.prototype.forEach.call(relatedSlots, function (node) {
          initRelated(node, data);
        });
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
