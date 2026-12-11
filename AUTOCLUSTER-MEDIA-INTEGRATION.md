# Auto Cluster Media inside ERP1

Auto Cluster Media is the standalone media-monitoring app (`d:\AutoCluster-Media`: Archive, Reports and About; filters, cards,
report builder, analytics, metadata correction) about **only the ACDRI Auto Cluster, Chinchwad (Pimpri-Chinchwad), Pune**.
It now lives inside ERP1 as the menu item **Auto Cluster Media** (page `/auto-cluster-media`).

It is a port of the original: the same screens, filters, wording, data, report builder and correction flow. This file lists
every difference. Nothing is committed or pushed; work is on branch `feature/autocluster-media-integration` (from `main`).

## What changed from the standalone app

| Original | In ERP1 | Why |
| --- | --- | --- |
| Its own site at `localhost:3200`, public, no sign-in. | A page inside ERP1's frame (top bar, side menu, phone bottom bar). | It is an ERP1 module now. |
| Editors sign in with a separate key (`MEDIA_EDITOR_KEY`), with Sign in / Sign out buttons. | One ERP1 sign-in. The person's ERP1 permission decides. A person without the edit permission sees the original's "Authorised team members only." line, with no key box and no Sign in / Sign out buttons. | One sign-in for the whole ERP1 (rule: do not add a second login). |
| The correction audit trail names `MEDIA_EDITOR_NAME`. | It names the signed-in person (e.g. "Sunita Joshi"). | The ERP1 user is the actor. |
| SQLite / Cloudflare D1 / Turso storage. | ERP1's Postgres database, in its **own schema `acmedia`** (created on first use, like the original did). | One database; ERP1's tables are not touched. |
| Global stylesheets (`body`, `main`, `*`, `nav`…). | The same CSS, every rule scoped under `.acm-root` (`components/autocluster-media/*.scoped.css`, produced by a script, specificity unchanged), plus a 3-rule file `erp-frame.css` (see below). | So nothing in the module can change the look of the rest of ERP1. |
| Root element `<main id="top">`; the drifting grid canvas was added to `<body>`. | `<div class="acm-root"><div id="top">…`; the canvas is added inside `.acm-root` and cut off at its edge. | ERP1 already has its own `<main>` and `<body>`. |
| Sticky header at the top of the page. | Sticky just below ERP1's top bar (`top: 4rem`; anchor offsets +4rem). | Otherwise it would hide under ERP1's top bar. |
| Images at `/themes/…` and `/fallbacks/…`. | `/auto-cluster-media/themes/…` and `/auto-cluster-media/fallbacks/…` (same files). | Own folder in `public/`. |
| API at `/api/corrections` etc. | `/api/auto-cluster-media/…` (same five endpoints, same answers). | Own prefix; every one needs the ERP1 sign-in. |
| `source-monitoring` answers were cacheable by everyone for 5 minutes. | Cached 5 minutes **in the browser only** (`private`). | The archive is behind sign-in now. |
| Corrections check `Origin` when a cookie signs the request. | Same, but only a request that names *another* website is refused. | Keeps the protection; ERP1's own route tests call without a browser. |
| `.ts` extensions in imports (`from './x.ts'`). | Without the extension (4 files). | ERP1's `tsconfig` does not allow them. |
| Fonts (Bricolage Grotesque, Outfit) from Google Fonts in the page head. | Same two fonts from the same place, loaded by the module's page. | Unchanged behaviour. |
| Per-file line endings. | LF. | Git on this PC. |

Everything else is byte-for-byte the original apart from the lines above: the 15 shared logic and screen files differ from the
originals in only the lines listed here (checked with a diff that ignores line endings), and the ten data files and
`organisation.json` are identical.

The three small style rules in `components/autocluster-media/erp-frame.css`:
the module is its own layer with the grid behind its content and clipped at its edge, the sticky header sits below ERP1's top
bar, and the anchor offsets grow by the same 4rem. Nothing else was written in CSS.

## Access

* Needs the ERP1 sign-in (the front door `proxy.ts`, as for every page and every `/api/*`).
* **`acmedia.view`** ("Open Auto Cluster Media"): the page, the menu item and every read. Given to **every default role**
  (the archive is public in the original); an Admin can untick it for a role under **Settings > Roles**.
* **`acmedia.edit`** ("Correct an article's headline or publication date"): the "Team metadata correction" form.
  Given to **Admin and Manager**; others see the original's "Authorised team members only." text.
* Checked on the page (the layout's `AreaGate`) and on every route (`routeAllow`). Nothing hidden-only.
* **Existing databases keep their current roles** (ERP1 never edits a role an Admin may have changed). On a database that is
  already set up, an Admin ticks the two permissions per role under Settings > Roles. A new or reset (`db:reset`) database has
  them from the start.

## Where things live

| What | Where |
| --- | --- |
| The page and its sign-in/permission check | `app/(app)/auto-cluster-media/` (`layout.tsx`, `page.tsx`) |
| The screens and shared logic (the original's `app/`) | `components/autocluster-media/` (`AutoClusterMediaApp.tsx` is the original `page.tsx`) |
| Data (records, clippings, e-papers, discovery status…) and `organisation.json` | `components/autocluster-media/*.json` |
| Scoped styles | `components/autocluster-media/{globals,theme,archive-usability}.scoped.css`, `erp-frame.css` |
| Images | `public/auto-cluster-media/{themes,fallbacks}/` |
| Endpoints (thin: permission check, then call the server code) | `app/api/auto-cluster-media/{archive-version,editor-session,corrections,uploads,source-monitoring}/route.ts` |
| Server code and Postgres storage | `lib/autocluster-media/{server,store,pagination}.ts` |
| Data scripts (Google News + Bing News discovery, archive check, source verification) | `scripts/autocluster-media/`, run with `npm run acmedia:check`, `acmedia:discover`, `acmedia:test-py` |
| Tests | `lib/autocluster-media/*.test.ts`, `tests/acmedia.db.test.ts`, `tests/acmedia/test_discovery.py` |

## How it is wired into ERP1 (the only edits to existing files)

* `lib/auth/permissions.ts`: the two permissions and the default roles (the view permission on every role; edit on Admin and Manager).
* `components/layout/nav.ts`: the menu item (phone label "Media"). `lib/areas.ts`: the name on the no-access page.
* `eslint.config.mjs`: `@next/next/no-img-element` off for `components/autocluster-media/**` (the original does the same).
* `package.json`: three scripts. No new dependency; `package-lock.json` is unchanged.
* `tests/permission-matrix.db.test.ts` and `tests/users.db.test.ts`: the role table and route list include the new permissions and routes.

## Not carried over

The original also has routes that only its Google Apps Script / GitHub automation uses (form intake, evidence transfer,
upload with OCR, audit log, automation status/auth, automatic publication, Google Drive gateway), and two files nothing
used (`transfer-evidence.ts`, `EditorSignIn.tsx`). The screens never call them, so they are not here. Consequences:

* The "live uploads" and "monitored sources" lists read their tables (`acmedia.clipping_uploads`, `acmedia.source_monitoring`,
  same columns as the original) and show nothing until something fills them. Today both are empty, as in the standalone app's
  bundled state. Uploaded-image URLs (`/api/uploads/<id>/image`) would also need the image route.
* The automatic discovery script still runs from the command line (`npm run acmedia:discover`) and writes the bundled JSON files.
  The original's hosted schedule (GitHub Action) is not set up here.
* The original's `prebuild` hook (archive check before every build) is not added to ERP1's build; run `npm run acmedia:check`.

## Run it

```
npm run dev            # then open /auto-cluster-media after signing in (ERP1's demo sign-in: "Try it as ... Manager")
npm run acmedia:check  # archive data check (also refreshes archive-metadata.json)
npm run acmedia:test-py
```
No new environment variables. The database is the one in `DATABASE_URL`; the `acmedia` schema is created on first use
(needs the right to create a schema, which the normal ERP1 database user has).

## Checked

* `npm run typecheck`, `npm run lint`, `npm run build`: clean.
* Unit tests: the original's 35 logic tests (same assertions, run on vitest against the same neutral fixture organisation),
  6 access tests, 19 route-gate tests (signed out 401, no permission 403, handler never reached; one method per route).
* Database tests: the original's correction tests rebuilt on Postgres (validation, audit entry with the signed-in name, the
  stale-version rule, two simultaneous saves with exactly one winner, published-upload rule, paging), and the
  role/route matrix now lists the new permissions and routes.
* Python tests: the original's 16 discovery tests, pointed at the new folders.
* In a browser (ERP1 demo sign-in): Manager sees the module, edits and saves a correction (stored in `acmedia`, audit shows
  the name); Viewer sees "Authorised team members only." and gets 403 from the save route; signed out gets 401 / the
  sign-in page. 137 results, same cards, filters, Reports and About as the original side by side; 1440, 1100, 800 and 390 px
  widths; no console errors; leaving the module leaves the rest of ERP1 unchanged.

## Things to know

* The module lets people **read** the whole archive; only the correction form writes anything.
* The page needs Google Fonts (as the original did); offline, the system fonts are used.
* ERP1's side menu is fixed width, so on a 1000–1300 px screen the module has less room than the standalone site; its own
  breakpoints are tied to the window width, not to the space left by the menu. 800–1100 px was checked and holds.
* Content questions still open from the research (not decided by this port): who is shown as Managing Director
  (Mr. Shrikrishna Gadgil per the official site, Mr. Kiran Vaidya per some other sources), whether pages hosted by MCCIA
  count, and whether passing/venue mentions stay in.
