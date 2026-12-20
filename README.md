# mikeslanger.com

Source for the personal site of Michael Steven Langer (Sales · AI Tools · Independent Research): sales development at Swivl, former classroom teacher, self-taught software builder, and independent AI researcher based in Alexandria, Egypt. Plain static HTML, CSS, and vanilla JavaScript with no framework, no build step, and no package manager.

Live site: https://mikeslanger.com/

## Pages

| URL | File | What it is |
| --- | --- | --- |
| `/` | `index.html` | Hero with decorative WebGL globe, Selected Work with on-demand Agent Sandbox preview, rotating editorial Research selection, built tools strip, About brief, and Contact |
| `/sandbox/` | `sandbox/index.html` | Interactive browser simulations for Agent Sandbox ("The Duplicate", "The Conflicting Instruction", and "The Concurrent Transfer"): prediction gate, side-by-side Run A/B comparison, timeline scrubber, reproducible fragment links, and local JSON trace export |
| `/work/` | `work/index.html` | Case studies (Prompt Duel, Agent Sandbox), internal Swivl note, and Prototypes & creative work linked to related research |
| `/research/` | `research/index.html` | Independent AI evaluation research hub: Exploring applied AI since 2023, Some of the tools I’ve built, searchable Research archive across 3 categories with downloadable PDFs, Selected milestones from 2023 to 2026, and AI assistance attribution |
| `/research/grant-check/` | `research/grant-check/index.html` | Research Note 01 (published 15 December 2026): deterministic 12-case grader audit on synthetic case C05 with interactive replay, recorded JSON, and Reader’s guide PDF |
| `/research/<slug>/` | `research/<slug>/index.html` | Nine individual published reading pages and downloadable PDFs (`not-observed`, `oral-defense`, `concurrent-transfers`, `inbox-replay`, `one-replacement`, `latency-under-load`, `heartbeat-activity`, `prompt-duel`, `prompt-pilot`) |
| `/about/` | `about/index.html` | Background (sales, software building, prior teaching) and interactive travel map |
| `/education/` | `education/index.html` | Educator survey introduction, Swivl affiliation disclosure, and bridge connecting teaching background with independent AI research |
| `/education/share/` | `education/share/index.html` | Educator survey embedded from Tally |
| 404 | `404.html` | Page not found, served by GitHub Pages for unknown URLs |

Contact details live in the `#contact` section on the home page. Other pages link to `/#contact`.

## Folder structure

```
index.html
sandbox/index.html            Interactive Agent Sandbox (3 browser simulations)
work/index.html
research/
  index.html
  grant-check/                Research Note 01 (index.html + article.pdf Reader’s guide)
  not-observed/               Methods note (index.html + article.pdf)
  oral-defense/               Worked example (index.html + article.pdf)
  concurrent-transfers/       Database test (index.html + article.pdf)
  inbox-replay/               Field log (index.html + article.pdf)
  one-replacement/            Test design (index.html + article.pdf)
  latency-under-load/         Measurement report (index.html + article.pdf)
  heartbeat-activity/         Field observation (index.html + article.pdf)
  prompt-duel/                Design retrospective (index.html + article.pdf)
  prompt-pilot/               Design retrospective, discontinued (index.html + article.pdf)
  data/
    index.json                centralized canonical registry of all 10 research articles
    grant-check-c05.json      recorded 12-case deterministic dataset for Research Note 01
about/index.html
education/
  index.html
  share/index.html
404.html
robots.txt
sitemap.xml
CNAME
assets/
  css/
    site.css                  shared tokens, fonts, header, footer, cards, contact
    home.css                  home page hero
    about.css                 travel map and place list
    education.css             education landing page and survey layout
    research.css              research hub, study pages, and cross-section research cards
    sandbox.css               interactive /sandbox/ workspace, diagrams, evidence, and collaboration bands
    sandbox-preview.css       lightweight on-demand preview card on the home page
  js/
    site.js                   shared behavior: header state, fade in, email, cursor trail, legacy hash redirects
    hero-globe.js             decorative hero globe (home)
    home-research.js          rotating editorial research selector (home)
    travel-map.js             interactive travel map (about)
    research-index.js         archive search, category filtering, and research/data/index.json reader
    grant-check.js            interactive 12-case replay workbench for /research/grant-check/
    sandbox/
      engine.js               scenario registry, trace builder, and JSON export helper
      compare.js              observable-behavior comparison and first-difference detector
      link-state.js           strict allowlist URL fragment codec
      diagram.js              CSP-safe SVG sequence diagram renderer
      metrics.js              privacy-conscious aggregate measurement schema (disabled by default; zero external dependencies)
      app.js                  reusable /sandbox/ controller
      home-loader.js          on-demand home page loader (defers full player until click)
      quick-widget.js         lightweight home page Quick widget
      scenarios/              duplicate.js, conflict.js, transfer.js
    vendor/
      three.min.js            Three.js r134, unmodified, with its license
      three.LICENSE.txt
  data/
    world.geojson             country outlines used by both globes, with its license
    world.geojson.LICENSE.txt
  fonts/                      Bebas Neue and Inter (latin subset, woff2), with their licenses
  images/                     portrait, Prompt Duel poster, social share image, favicon
```

## Run it locally

All paths start with `/`, so serve the repository root over HTTP:

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080/. Opening files directly from disk (`file://`) will not load root-relative assets or JSON datasets.

## Editing & Maintenance

- **Shared chrome**: The `<head>`, 5-link `.site-header` (`Work`, `Research`, `About`, `Education`, `Contact`), and `.site-footer` are written out in each HTML file. When changing navigation or footer links, update all pages and keep `aria-current="page"` on the active section link.
- **Travel map**: Places on `/about/` are driven by `<li data-id="..." data-lat="..." data-lng="...">` items in `about/index.html`. Add or remove an item and the globe, buttons, and counts update automatically. Decorative arcs live in `routeIds` in `assets/js/travel-map.js`.
- **Public repository discipline**: GitHub Pages publishes directly from `main`, and the repository is public. Never commit drafts, placeholder metrics, or unpublished experiments to `main`. Keep work in progress on local/private branches or outside this repository.

## Adding a New Project (`/work/`)

1. For a full case study, add an `<article class="project case no-media" id="slug">` block in `work/index.html` using `<dl class="facts">` (`The problem`, `What it does`, `My part`, `What you can inspect`).
2. For a smaller experiment or prototype, add an `<article class="card exp" id="slug">` card inside `#more-work` with a clear status label (`Public prototype`, `Prototype`, `Internal`, etc.).
3. If the project connects to published research, link directly to the study’s canonical URL under `/research/<slug>/`.

## Adding a New Research Publication (`/research/<slug>/`)

Each published study has **one canonical URL** (`/research/<slug>/`) and can surface across multiple sections (Research hub, Homepage, Education, Related Research) without duplicating its body content.

1. **Create the study page**: Copy `research/grant-check/index.html` to `research/<slug>/index.html` and fill in the reusable publication structure:
   - Canonical URL, publication date, `<title>`, meta/OG/Twitter tags, and `aria-current="page"` on `Research`
   - `.page-head`: back link (`/research/`), study label, `h1.page-title`, `.divider`, `.lede`, byline, and `.note-scope-grid` evidence badges
   - Research question & key findings
   - Optional interactive demonstration (keep JS in `assets/js/<slug>.js` and provide readable static/table content so key findings remain accessible without JavaScript)
   - Recorded results, methodology, honest limitations, and optional downloadable JSON/code in `research/data/<slug>.json`
   - Related work & `<div data-related-for="<slug>" hidden></div>` slot
2. **Register it in `research/data/index.json`**: Append an entry to `entries` with `id`, `number`, `title`, `url`, `published`, `published_display`, `research_question`, `evidence_status`, `evidence_tone`, `evidence_scope`, `disciplines`, `sections`, `summary`, `key_finding`, `metrics`, `downloads`, and `related_research`.
   - `assets/js/research-index.js` automatically appends additional entries into `/research/` (`#more-research`), enables discipline filter controls once 2+ studies exist, surfaces education-tagged entries on `/education/#educator-research`, and populates `[data-related-for]` cross-links.
   - If the new study becomes the flagship finding, update the static `.featured-note` block in `research/index.html` and `index.html` (and update `data-exclude` on the feed container) so it renders immediately even without JavaScript.
3. **Update `sitemap.xml`**: Add `<url><loc>https://mikeslanger.com/research/<slug>/</loc><lastmod>YYYY-MM-DD</lastmod></url>`.
4. **Verify before publishing**: Confirm zero CSP errors, zero inline styles/scripts, zero horizontal overflow across `1440px`, `768px`, `375px`, and `320px`, accurate evidence labels, and 100% synthetic/public-safe content.

## Form invitations

Two invitations link to forms hosted on Tally. Each button opens its form in a new tab.

| Invitation | Where | Tally form |
| --- | --- | --- |
| `#inquiry-invite` | Contact section of `index.html` | Project inquiry, https://tally.so/r/Z99pLv |
| `#playtest-invite` | Prompt Duel case study in `work/index.html` | Prompt Duel playtesting and feedback, https://tally.so/r/o994aM |

To point an invitation at a different form, change the `href` of the button inside it. To take one down, add `hidden` to its `div` and remove the `href`, so no inactive link is left visible.

## Content Security Policy

Each page sets a strict policy in a `<meta>` tag: everything must come from the site's own origin, and inline scripts and inline `style` attributes are not allowed. Keep scripts in `assets/js/` and styles in `assets/css/`. If you ever add an outside resource, add its host to the policy on the pages that need it.

The one exception is `/education/share/`, which adds `frame-src https://tally.so` so the survey can be embedded without loading external scripts.

## Third party code and data

| Item | Version or source | License |
| --- | --- | --- |
| Three.js | r134, from the `three@0.134.0` npm package | MIT, `assets/js/vendor/three.LICENSE.txt` |
| Bebas Neue | `@fontsource/bebas-neue` 5.3.0 | SIL Open Font License 1.1, `assets/fonts/bebas-neue.OFL.txt` |
| Inter | `@fontsource/inter` 5.3.0 | SIL Open Font License 1.1, `assets/fonts/inter.OFL.txt` |
| `world.geojson` | `DATA/world.geojson` from github.com/holtzy/D3-graph-gallery | MIT, `assets/data/world.geojson.LICENSE.txt` |

## Deployment

The site is static files, so GitHub Pages publishes the root of the `main` branch directly. `CNAME` holds the custom domain, `mikeslanger.com`. There is nothing to build.
