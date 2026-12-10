# HR Studio inside ERP1 (branch `feature/hrms-integration`)

HR Studio (https://github.com/mcciaexplore-netizen/HR-Studio) is copied into ERP1. Its sections, flows, rules, validation, roles, payroll, recruitment, documents and imports/exports are the original's. It opens like every other ERP1 module: **/hr**, sidebar entry "HR Studio", inside ERP1's header and menu, in the same tab, with **no second sign-in**.

Status: local only. Nothing is committed or pushed.

## What changed from the first version

1. **One sign-in.** HR Studio's own sign-in screen is gone. Whoever is signed in to ERP1 opens HR Studio directly (see "Who gets what access").
2. **ERP1's frame.** HR Studio no longer takes over the whole screen with its own sidebar, header and footer. It sits in ERP1's page area. Its section list is a tab strip at the top (the way Inventory and Settings do it); the sections, their order and their names are the original's.
3. **ERP1's look.** ERP1's font (Outfit), ERP1's text sizes (Tailwind's defaults, the same as every ERP1 page), ERP1's navy and page title style (DM Serif), ERP1-style cards and buttons. HR Studio's own fonts, text-size overrides and blue palette are not used any more.

## Who gets what access

The ERP1 person is matched to an HR Studio account by **email** (`lib/hrstudio/sso.ts`). HR Studio keeps its own roles (owner, HR, employee) and rules; ERP1 only says who the person is.

| Situation | HR Studio opens as |
| --- | --- |
| ERP1 Admin (can manage users) | the company workspace owner. The workspace (`erpone`, named after the ERP1 organisation) is created the first time an Admin opens HR Studio. |
| Anyone else with an HR Studio account (same email) | the account the owner created for them under *Settings & access* (HR or Employee). The owner does this exactly as in the original: add the employee to the directory, then "Create a team account". The temporary password is no longer needed. |
| Anyone else without an account | a short "No access" message: ask your administrator. |
| Account switched off in HR Studio | "No access" (the owner's switch still works). |
| Demo site (`DEMO_MODE=true`) and the sample workspace exists | the sample account that matches the ERP1 demo role: Admin to Administrator, Manager to HR Manager, everyone else to Employee. "Switch role" in ERP1 switches HR Studio too. |
| Shop-floor tablet (PIN) session | not available |

An account with no employee record yet is linked to the employee with the same email as soon as one exists.

How: the route `/api/hr/*` reads the ERP1 session, then `ensureHrSession` gives that person an HR Studio account and an HR Studio session (HR Studio's own `users` and `sessions` tables and its own cookie), so HR Studio's server code runs unchanged and sees an ordinary signed-in person. HR Studio's own login, registration, sample-account and password endpoints answer 404.

To make someone an HR Manager: add them as an employee in HR Studio (their email must match their ERP1 email), then *Settings & access*, "Create a team account", Access: HR. No new ERP1 permission was added.

## Where things live

| In HR Studio | In ERP1 |
| --- | --- |
| `src/App.tsx`, `src/components/*`, `src/data.ts`, `src/i18n.ts`, `src/types.ts`, `src/onboarding.ts`, `src/api.ts` | `components/hrstudio/` (same names) |
| `src/components/WorkspaceShell.tsx` (sidebar, header, footer) | same file, now the tab strip and notification bell inside ERP1's frame |
| `src/index.css`, `src/workspace.css` | `components/hrstudio/index.css`, `workspace.css` (scoped, ERP1 look block at the end of `workspace.css`) |
| `src/main.tsx`, `index.html` | `components/hrstudio/HrStudioRoot.tsx`, `app/(app)/hr/layout.tsx`, `app/(app)/hr/page.tsx` |
| `server/*.ts`, `server/excel-worker.cjs` | `lib/hrstudio/server/` (same names) |
| `database/schema.sql` | `lib/hrstudio/database/schema.sql` |
| `server.ts` (Express listener) | `app/api/hr/[[...path]]/route.ts` + `lib/hrstudio/next-handler.ts` |
| (new) one sign-in | `lib/hrstudio/sso.ts` |
| `public/*` (logos, brand fonts) | `public/hrstudio/*` |
| `scripts/create-demo.ts`, `populate-demo.ts`, `setup-database.ts` | `scripts/hrstudio/*.mts` |
| `tests/*` | `tests/hrstudio/*` (plus `next-bridge.test.ts` for the route and the one sign-in) |

Browser calls to `/api/...` become `/api/hr/...` (one prefix, in `components/hrstudio/api.ts` and the two download links).

## How it is wired

- **API.** The original Express app (`createApp`) is unchanged. `next-handler.ts` runs it inside one Next route handler (Next `Request` to Node request and back). Company registration and the sample-account buttons are switched off in the options passed to `createApp`.
- **Page.** `/hr` loads the React app on the client only (it was a browser-only app) inside `.hrs-root`, within ERP1's own layout. Sections stay state-based, as in the original.
- **Styling.** HR Studio's CSS is scoped under `.hrs-root` so nothing outside `/hr` changes. Its colour variables point at ERP1's design tokens, its blue/indigo/purple Tailwind scales are ERP1's navy, and its own `--muted` variable is renamed `--hr-muted` (it clashed with ERP1's `--muted`). The dark theme switch is gone (ERP1 has no dark theme).
- **Records.** Same store as the original:
  - `DATABASE_PATH` set: a local SQLite file (HR Studio's local mode, Node 22.13+ or 24).
  - `DATABASE_PATH` empty: the ERP's Neon database, in a separate `hrstudio` schema (create once with `npm run hrstudio:setup-database`).
  - The original picks Postgres first when `DATABASE_URL` is set. ERP1 always has `DATABASE_URL`, so here `DATABASE_PATH` wins when present.
  - If neither works, `/api/hr` answers 503 with a clear message and the rest of ERP1 keeps running.
- **Open without an ERP1 session:** only `/api/hr/integrations/events` (attendance and signature devices); the original authenticates it with its own scoped, revocable keys (`proxy.ts` lets it through).

## What was removed or changed inside HR Studio because of the one sign-in

- Removed from the screen: the landing/sign-in/register view and the sample-role buttons, the "Switch demo role" button (ERP1's "Switch role" does it), the sign-out button, the theme switch, HR Studio's brand mark, section search box, sidebar and footer line.
- *Settings & access*: the temporary-password panel after "Create a team account" now says the person opens HR Studio from ERP1 with their ERP1 sign-in; "Password change required" and the change-password form are gone (a note points to ERP1 Settings, Users for passwords).
- If the ERP1 sign-in ends, HR Studio sends you to ERP1's sign-in and back to `/hr`.

## Other technical differences from the original (no behaviour change)

1. `/api` becomes `/api/hr`; Express runs behind a Next route.
2. Store choice order (above).
3. Paths: the `onboarding` import path, the schema path in `cloud-setup.ts`, the Excel worker path in `import-export.ts`. The worker is started with `turbopackIgnore` comments so Next does not bundle it and wrap its input (without this the Excel import preview failed under Next with a 400).
4. ERP1 compiles in strict TypeScript and lints with Next rules; the original did not. About 40 type-only edits, `lib/hrstudio/node-sqlite.d.ts` (type shim for `node:sqlite`), and `/* eslint-disable */` headers on mirrored files. No logic changed.
5. Demo scripts renamed `.ts` to `.mts` (top-level await).
6. ERP1 additions that are not HR Studio code: the sidebar entry in `components/layout/nav.ts`, `/api/hr/integrations/events` in `proxy.ts`, `outputFileTracingIncludes` in `next.config.ts`, `/var/` in `.gitignore`, an HR Studio block in `.env.example`, npm scripts and dependencies in `package.json` / `package-lock.json`.

New runtime dependencies: `express`, `nodemailer`, `postgres`, `@google/genai`, `html2canvas`, `jspdf`, `motion`. Dev: `@types/express`, `@types/nodemailer`, `@electric-sql/pglite` (used by the Postgres test).

## Not carried over

Things that only existed to run HR Studio as a separate app: `server.ts` (Express listener and Vite middleware), `server/client.ts`, `server/hosted-demo.ts`, `server/vercel.ts`, `api/` (Vercel entry), `vite.config.ts`, `index.html`, `src/main.tsx`, `vercel.json`, `render.yaml`, start/smoke/copy-worker/brand-fetch scripts, README / NEON.md / VERCEL.md. The landing page, sign-in view and brand mark components are still in `components/hrstudio/` but nothing uses them.

## Run it

1. `.env.local` (not committed) has `DATABASE_PATH=var/hrstudio.sqlite`.
2. First run only, for the sample workspace (used on the demo site): `npm run hrstudio:demo-create` then `npm run hrstudio:demo-populate`.
3. `npm run dev`, sign in to ERP1 (on the demo site: "Try it as Admin"), click **HR Studio** in the sidebar.

Optional env: `APP_URL` (exact public address, used for the origin check), `SMTP_*` (mail), `GEMINI_*` (candidate review). Same meaning as in the original.

## Checked

- Type check: 0 errors. Lint: 0 errors. Production build passes.
- Tests (`npm run test:hrstudio`): the original 40 tests pass, plus 5 for the route and the one sign-in (Admin becomes owner and the workspace is created; the cookie is reused; HR Studio's own sign-in endpoints are closed; an account made by the owner opens at its role, a switched-off account is refused, another person in the same browser gets their own session; demo role to sample account, and the fallback when there is no sample workspace).
- In the browser (ERP1 sign-in only, no HR Studio sign-in): all sections open as Admin; Manager opens as HR Manager and Sales as Employee on the demo site; no console errors; no sideways scrolling on a phone-width screen.
- The Excel import preview returns 201 with rows in dev and production.
- ERP1 pages (home, CRM, customers, quotations, orders, planning, inventory, rate card, settings) load as before.

## Things to know

- **The look follows ERP1 but is not a rewrite.** HR Studio's screens keep their own layouts (Tailwind classes in each view); fonts, sizes, colours, headings, cards and buttons come from ERP1. Small differences remain inside individual screens (for example form controls and the ID card designer).
- **Non-demo sites:** only an Admin can open HR Studio the first time; everyone else needs the account described above. Matching is by email, so the HR Studio employee email must equal the person's ERP1 email.
- **SQLite mode** keeps data in `var/hrstudio.sqlite` on the server's disk. On a host without a persistent disk (for example serverless), use the Neon schema mode.
- Some tests in `lib/data-loaders.test.ts` fail on Windows because of CRLF line endings in ERP1 files. This is not caused by this work and was not changed.
