# Payment Advice integration parity report

**Scope:** Payment Advice, Cash Voucher, Staff Reimbursement, and Refund only. Advance, Forwarding Memo, Cash Receipt, and unrelated Payment Advice modules are excluded by the latest scope clarification.

**Source of truth:** `mcciaexplore-netizen/payment-advice`, local checkout `D:\Payment-advice\payment-advice-settings`, `origin/main` commit `3ee71cc` (2026-12-08).

**Branch:** `feature/payment-advice-integration`. No push was made. No database configuration, schema, or migration was changed in this pass; database tests were not run.

## Integrated modules and forms

- **Payment Advice:** signed-in new request and sent-back correction forms; vendor selection/onboarding; submitter, authority, payee, bill/reference, NEFT amounts, bank, enclosures and documents; submit confirmation, request detail, attachment access and PDF.
- **Cash Voucher:** cash payment mode with itemized expenditure, per-item bills/documents and total calculation; request detail and PDF.
- **Staff Reimbursement:** cash or online mode with itemized expenses and bill attachments, own request/dashboard/Finance screens and resubmission behavior.
- **Refund:** separate submit/edit/confirmation/detail forms, recommending-authority review, send-back and resubmission, supporting documents, PDF and Finance refund list.
- **Related screens:** Payment Desk navigation, submitter/team dashboards, authority/approval screens, Finance processing and reports, vendors/vendor requests, staff and authority records, and organisation back office are present under ERP navigation.

The Payment Advice, Cash Voucher, and Reimbursement forms share the existing ERP `RequestForm`; Refund has its own form. This pass did not add database tables or change database settings.

## Source parity and remaining differences

- New-organisation approval defaults use the source sequence: one submitter-selected recommending authority, then Finance's existing stages; Refund has its source authority decision flow. Optional ERP workflow levels remain an ERP extension and can change outcomes if an administrator enables them. They are off in the default workflow configuration; source parity does not hold for organisations that enable them.
- ERP authentication, organisation scoping, route paths, and storage boundaries are integration-specific.
- ERP makes branch/department lists, document rules, some row limits, and Finance settings organisation-configurable. The source uses fixed or source-managed values in these areas. Defaults were not changed in this pass; organisation customisation can therefore produce business-rule differences.
- Identical-input end-to-end comparisons against the source were not completed. Database-backed submit, correction, approval and Finance workflows were not exercised in this pass.
- The report does not claim 100% functional parity. The screens and code paths are integrated, but runtime behavior still depends on the configured Payment Desk database and services.

## Checks

- `npm.cmd run typecheck`: passed.
- Focused Payment Advice module tests: 11 test files, 250 tests passed (validation, reimbursement, Refund, workflow/pipeline, calculation, PDFs, emails and back-office section access).
- Full unit project: 1112 passed, 2 failed in `lib/data-loaders.test.ts`; that test covers ERP-wide legacy loaders in core ERP files, not Payment Desk loaders.
- `npm.cmd run build`: blocked because the build environment could not fetch the existing Google Fonts (DM Serif Display and Outfit). After separating browser-safe route paths from server-only `next/headers` and crypto helpers, the Payment Desk client/server import error no longer appeared.
- `npm.cmd run test:pages`: could not start because Node reported `uv_os_get_passwd returned ENOMEM`.
- Database tests: not run, as instructed.
- Localhost smoke check against the already-running ERP dev server: `/` returned 307 and `/sign-in` returned 200. No authenticated Payment Desk workflow was exercised.

## Changes made in this pass

- Split browser-safe Payment Desk paths from server-only token/absolute-email-link helpers to fix the Next.js client/server boundary build error.
- Limited the Payment Desk email-preview back-office link and loader to the organisation settings permission, matching the existing permission-isolation unit test.
- Set the request-type chooser to two columns from the small-screen breakpoint upward; with all four in-scope types enabled it displays two modules on each of two rows.
- Confirmed the submitter prefill still looks up the latest request in the same organisation by the signed-in email, then prefills name, email, department, branch and an active recommending authority, matching the source. The lookup is read-only and silently falls back to account name/email or an empty form if unavailable.
- Reviewed the Payment Desk permission rules. Each defined permission is tied to an active page, action, or optional workflow feature; no rule was removed because doing so would disable a real capability or alter the agreed opt-in workflow extension. ERP-wide Admin and Manager role permissions were left intact to preserve ERP functionality.
- Fixed an existing test call's missing request-id argument so `tsc --noEmit` passes.
- Follow-up checks: typecheck passed; `staff-autofill.test.ts` and `sections-and-filters.test.ts` passed (30 tests total).
- Typography update: Payment Desk form labels and section headings now follow ERP1's standard form sizes and sans-serif hierarchy while retaining the shared ERP1 Outfit body font and DM Serif page-title font. The latest typecheck reports existing missing `lib/approvals/*` modules elsewhere in the workspace; it reports no errors in the typography files changed here.
- No database tests, migration changes, commits, or pushes.
