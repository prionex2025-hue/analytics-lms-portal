# Phase 2 Implementation Report — Split Student Reporting into Two Workspaces

**Scope:** separate student reporting into **Current Reports** (ACTIVE students only) and
**Passout Reports Library** (PASSOUT students + full history), with independent sidebar items,
routes, filter state, exports, saved views, and **backend-enforced** scope.

**Status at time of writing:** implementation complete for the planned Phase 2 surface **and** the
pre-existing D-09…D-22 defect backlog closed (see §11); all automated checks green. Items that
require a live database/Redis are explicitly marked **🕓 needs runtime verification** and were
*not* run here.

---

## 1. Objective and what actually changed

| Concern | Before | After |
| --- | --- | --- |
| Student status | Many ad-hoc statuses (`GRADUATED`, `ON_HOLD`, `ALL`, …) | Exactly two: `studentStatus: "ACTIVE" \| "PASSOUT"` |
| Scope source of truth | Client query param (`studentScope`, `academicStatus`) | Server-bound route workspace (`req.reportWorkspace`) |
| Library | Option/tab inside Reports | Independent route + sidebar item + API mount |
| Scope leaks | Submissions aggregated without the student scope | Numerator and denominator share one scoped student set |
| Promotion | Two divergent pipelines | One authoritative idempotent primitive |

No database was duplicated, no collection was replaced, and no IDs/submissions/attempts/scores/
timestamps were touched. The migration scripts are non-destructive and dry-run-first.

---

## 2. Canonical status contract

`Backend/src/constants/studentStatus.js` (committed) is the source of truth:

```js
STUDENT_STATUS = { ACTIVE: "ACTIVE", PASSOUT: "PASSOUT" }
REPORT_WORKSPACE = { CURRENT: "current", PASSOUT: "passout" }
REPORT_STATUS_MAP = { current: "ACTIVE", passout: "PASSOUT" }
```

`Backend/src/services/report-scope.service.js` exposes the canonical helpers used by every
controller:

- `normalizeStudentScope` — only `current` / `passout`; legacy/unknown (`all`, arbitrary
  statuses, empty) collapse to **current**. There is no `ALL` branch.
- `buildStudentLifecycleWhere` — always emits a concrete `studentStatus`, defaulting to
  `ACTIVE`; an invalid legacy filter can **never** widen to an unfiltered query.
- `buildReportScopeMetadata` — derives canonical `studentScope`/`academicStatus`/`studentStatus`.
- `resolveRequestReportScope(req)` / `resolveRequestAcademicStatus(req)` — the trusted
  workspace wins over any query value.
- `applyWorkspaceScope(filters, req)` — forces `studentScope` from the trusted workspace.

---

## 3. Backend enforcement (mandatory, non-overridable)

New middleware `Backend/src/middleware/report-workspace.js`:

```js
const bindReportWorkspace = (workspace) => (req, _res, next) => {
  req.reportWorkspace = normalizeReportWorkspace(workspace || REPORT_WORKSPACE.CURRENT);
  next();
};
```

It deliberately writes to `req.reportWorkspace`, **not** `req.query`: the `validate()`
middleware replaces `req.query`, so a server-set query field would be stripped.

`Backend/src/app.js` mounts two distinct workspaces per portal (app-level, before per-route
validation):

| Portal | Current (ACTIVE) | Passout (PASSOUT) |
| --- | --- | --- |
| Admin | `/api/admin/reports` | `/api/admin/passout-reports` |
| College Admin | `/api/college-admin/reports` | `/api/college-admin/passout-reports` |
| Super Admin | `/api/super-admin/reports` + `/api/superadmin/reports` | `/api/super-admin/passout-reports` + `/api/superadmin/passout-reports` |

Every controller read path was converted:

- `Admin/reports.controller.js` — all 9 `resolveDateFilters(...)` sites wrapped with
  `applyWorkspaceScope(..., req)`; the analytics scope uses `resolveRequestReportScope`;
  generated jobs persist the workspace (`reportWorkspace` in the job payload); export
  builders inherit the same filters.
- `SuperAdmin/reports.controller.js` — 3 analytics/table scope blocks now use
  `resolveRequestReportScope`/`resolveRequestAcademicStatus`; `generateSuperReport` forces
  `req.reportWorkspace` and persists it.
- `SuperAdmin/advanced-reports.controller.js` — `resolveSuperFilters(query, req)` honours the
  trusted workspace; item-analysis, integrity and the export dataset all thread it through.

**Evidence:** `Backend/src/tests/unit/report-workspace.binding.test.js` proves a current
mount cannot be flipped by `?studentScope=passout` (and vice versa) and that the app wires every
mount (regex assertions over `app.js`).

---

## 4. Current Reports vs Passout Library separation (UI + API)

**Sidebar items (separate, no tab):**
- Admin / College Admin: `${basePath}/reports` and `${basePath}/passout-reports`.
- Super Admin: `/super-admin/reports` and `/super-admin/passout-reports`.

**Routes:** Admin `router.jsx`, CollegeAdmin `router.jsx`, SuperAdmin `router.jsx` each register
both pages; the library renders `Admin/PassoutReportsLibraryPage.jsx` (Admin + College Admin) and
`SuperAdmin/ReportsPage.jsx` in library mode.

**Frontend API (`Frontend/src/services/api.js`):** added `adminApi.passoutReports` and
`superAdminApi.passoutReports` groups pointing at the `/passout-reports/...` mounts. The existing
`resolveAdminScopedPath` rewrites `/admin/...` → `/college-admin/...`, so the same methods serve
both portals.

**Current Reports UI no longer offers passout:**
- Admin: removed the "Student Scope" selector and the passout year/cohort filters entirely;
  `studentScope` is hard-coded to `current`. A legacy `?student_scope=passout` URL still redirects
  into the Library (backward compatibility, no mixed state).
- Super Admin: the Academic Status control only lists **Current** in Current Reports and is
  locked to **Passout** (disabled) in the Library.

**Saved views are partitioned:** Current uses `admin-report` / `college-admin-report` /
`super-admin-report`; the Library uses `admin-passout` / `college-admin-passout` /
`super-admin-passout`. A saved view can never be loaded across workspaces.

---

## 5. Unified promotion workflow (idempotent)

`Backend/src/services/student-lifecycle.service.js` now exports one primitive:

```js
promoteStudentToPassout({ db, studentId, collegeId, passoutYear, passoutCohortId, actorId, actorType, now, tagSubmissions })
```

It is guarded on `{ id, collegeId, studentStatus: "ACTIVE" }`, so replays/double-clicks cannot
double-promote, and it:

1. sets `studentStatus: "PASSOUT"`, `isActive: false`, `disabledReason: "PASSOUT"`,
   `disabledAt`, `archivedAt`, `passoutYear`, `passoutCohortId`;
2. snapshots the student (no fabricated year — the snapshot uses the real `year`, else `null`);
3. tags historical submissions with `passoutYear`/`passoutCohortId` + `studentSnapshot`;
4. revokes sessions (`revokeStudentSessions`);
5. records a status-history event.

Both pipelines now call it:
- annual college-wide promotion (`promoteStudentsForPassout`),
- scoped passout job (`passout.service.js::processPassoutJob`, which previously duplicated the
  status flip + revocation).

`revokeStudentAccess` (the duplicate) was removed from `passout.service.js`.

**Evidence:** `student-lifecycle.promote-student.test.js` (canonical fields, revocation, tagging,
idempotency, no fabricated year), `student-lifecycle.passout.test.js`,
`student-year-promotion.controller.test.js`, `passout.service.test.js`.

---

## 6. Super Admin college scoping

`Backend/src/middleware/super-admin-passout-scope.js` requires an explicit `collegeId`
(`body` / `query` / `params`), validates the college exists and is active, then populates
`req.collegeId` and an admin-shaped `req.admin` (preserving `req.superAdmin` for audit).
`Backend/src/routes/SuperAdmin/passout.routes.js` applies it router-wide, so no super-admin
passout operation can run unscoped. `Backend/src/middleware/permissions.js` treats the
super-admin context (`authenticateSuperAdmin` never sets `req.admin`) as fully permitted, which
resolves the previous unconditional 403.

**Evidence:** `super-admin-passout-authorization.test.js`.
**🕓 needs runtime verification:** live 403-before / 200-after against a running server.

---

## 7. Access revocation on passout

`revokeStudentSessions` bumps the student token version, revokes active refresh tokens and
invalidates the cached auth state. Authentication re-checks the DB principal on every request
(`canStudentAuthenticate` requires `studentStatus === "ACTIVE" && isActive !== false`), so a
PASSOUT student cannot re-authenticate or use student APIs, and a password reset cannot restore
access because the principal is no longer ACTIVE.

**🕓 needs runtime verification:** cache-invalidation timing under a live Redis.

---

## 8. Safe legacy migration

New pure module `Backend/src/services/student-status-migration.service.js`:
- `resolveCanonicalStudentStatus` — maps legacy values to `ACTIVE`/`PASSOUT`, or returns `null`
  for records that need human review (no guessing).
- `resolveAuthoritativePassoutYear` — **never fabricates** a year.
- `detectLifecycleContradictions` — flags `PASSOUT_BUT_IS_ACTIVE`,
  `ACTIVE_BUT_LEGACY_PASSOUT`, `PASSOUT_WITHOUT_AUTHORITATIVE_YEAR`, `ACTIVE_WITH_PASSOUT_YEAR`.
- `summarizeLegacyStatusCombinations` — counts every `(studentStatus, lifecycleStatus, isActive)`
  combination and reports `needsMigration` + `contradictions` + samples.

`Backend/scripts/mongo/migrate-student-passout-fields.js` (rewritten) uses it and is:
dry-run by default, non-destructive, and refuses to write to `NODE_ENV=production` without
`--allow-production`. The older `backfill-report-lifecycle.js` had a fabricated fallback year
(`Number(student.year || 4)`); that was removed.

Run: `npm run db:migrate:student-passout-fields` (dry run) → review → `-- --apply`.
**🕓 needs runtime verification:** the actual combination counts and the apply run against a real
database — no live environment was available here, and no production migration was attempted.

**Evidence:** `student-status-migration.service.test.js`.

---

## 9. Exports, PDFs, background jobs, saved views

- Generated report jobs persist `studentScope` + `reportWorkspace`; the worker cannot rebuild a
  mixed-status filter from stale params.
- `resolveReportDownloadBasePath` now recognises the passout mounts, so a Library job's download
  URL stays on the Library mount.
- CSV/XLSX exports run under the same workspace-bound filters (`applyWorkspaceScope` +
  `loadScopedAttempts` / `loadTestAttemptData` / `buildReportTestsPayload`).
- Saved views are namespaced per workspace (see §4).

---

## 10. Test evidence

All commands were executed. Environment: `NODE_ENV=test REDIS_ENABLED= REDIS_QUEUE_ENABLED=`,
node v22.22.2.

| Area | Command | Result |
| --- | --- | --- |
| Backend (full) | `cd Backend && NODE_ENV=test REDIS_ENABLED= REDIS_QUEUE_ENABLED= npx jest --runInBand` | **95 suites / 558 tests passed** |
| Backend scope binding | `npx jest --runInBand report-workspace.binding` | 13 passed |
| Backend migration service | `npx jest --runInBand student-status-migration` | 12 passed |
| Backend promotion | `npx jest --runInBand student-lifecycle passout student-year-promotion` | passed |
| Backend defect-closure suites | `npx jest --runInBand passout.approval-recovery password-reset.student-status admin-student.reset-password student-lifecycle.promote-student admin-reports.passout-and-dates` | 20 passed |
| Backend lint (changed files) | `npx eslint <changed files>` | clean (0 errors, 0 warnings) |
| Frontend (full) | `cd Frontend && npx vitest run` | **18 files / 72 tests passed** |
| Frontend lint (changed files) | `npx eslint src/pages/Admin/ReportsPage.jsx src/pages/SuperAdmin/ReportsPage.jsx src/pages/Admin/PassoutReportsLibraryPage.jsx src/services/api.js` | clean |
| Frontend build | `npm run build` | success |

New tests added:
- `Backend/src/tests/unit/report-workspace.binding.test.js`
- `Backend/src/tests/unit/student-status-migration.service.test.js`
- `Backend/src/tests/unit/student-lifecycle.promote-student.test.js` (incl. D-14 transaction cases)
- `Backend/src/tests/unit/passout.approval-recovery.test.js` (D-10, D-12, D-13)
- `Backend/src/tests/unit/password-reset.student-status.test.js` (D-19)
- `Backend/src/tests/unit/admin-student.reset-password.test.js` (D-15)
- `Backend/src/tests/unit/admin-reports.passout-and-dates.test.js` (D-09, D-16)
- (existing, extended) `student-lifecycle.passout.test.js`, `student-year-promotion.controller.test.js`,
  `SuperAdmin/ReportsPage.test.jsx`

No test was skipped, hidden, or marked passing without being run.

---

## 11. Deferred / needs runtime verification / not done in this phase

Nothing below is claimed complete.

- **🕓 Live-environment checks:** actual legacy status combination counts; migration apply;
  live 403→200 for scoped super-admin passout; multi-batch fixture behavior; cache-invalidation
  timing. Requires DB/Redis/server credentials.
- **🕓 `batchId`/`batchIds` over-restriction (D-17):** behavior inventory needs real data.
- **Working tree:** all changes remain **uncommitted** (consistent with the pre-existing
  consolidated-XLSX WIP also present). No commit/branch/push was made.

### Defects closed in this pass (D-09 … D-22)

| ID | Fix | Where |
| --- | --- | --- |
| D-09 | Passout years are now derived from both `studentPassoutCohort` **and** PASSOUT `student.passoutYear`; responses carry a `passoutYears` union the filter bar merges. | `Admin/reports.controller.js`, `SuperAdmin/reports.controller.js`, `SuperAdmin/ReportsPage.jsx`, `Admin/PassoutReportsLibraryPage.jsx` |
| D-10 | Added an approval flow: `POST …/passout/jobs/:jobId/approve` (queues + dispatches, clears `approvalRequired`) and `…/reject` (terminal `REJECTED`). `AWAITING_APPROVAL` is no longer a dead end. | `passout.service.js`, `Admin/passout.controller.js`, both `passout.routes.js`, `admin-core.schema.js` |
| D-12 | `archiveBatchIfSafe` no longer swallows the `testBatch` sync error; the batch + its test assignments archive in one transaction and per-batch failures are recorded on the job (`archiveErrors`) and force `COMPLETED_WITH_ERRORS`. Fire-and-forget dispatch logs instead of `.catch(() => null)`. | `passout.service.js` |
| D-13 | `recoverStuckPassoutJobs` re-queues jobs left in `PROCESSING` past a 30-minute threshold; the scheduler sweep runs it every tick. Resumption is safe because the processor skips already-successful/skipped students. | `passout.service.js`, `passout-scheduler.service.js` |
| D-14 | The promotion primitive runs the guarded status flip **and** submission tagging inside one transaction (`db.$transaction`, with a standalone-Mongo fallback). Best-effort snapshot/history/session-revocation run after commit. | `student-lifecycle.service.js` |
| D-15 | `resetStudentPassword` now revokes the full session (token-version bump + refresh-token revocation + cache drop) via `revokeStudentSessions(..., "PASSWORD_RESET")`. | `admin-student.service.js` |
| D-16 | Item-analysis/integrity loaders (Admin **and** SuperAdmin) now apply `dateFrom`/`dateTo` to the submission window, so their exports honour the date filter like every other dataset. | `Admin/reports.controller.js`, `SuperAdmin/advanced-reports.controller.js` |
| D-19 | Password-reset request **and** completion gate students on the authoritative lifecycle (`canStudentAuthenticate`) instead of `isActive` alone, so a PASSOUT student cannot reset back into the portal. | `password-reset.service.js` |
| D-20 | Deleted the stale, superseded `PHASE_1_AUDIT_REPORT.md`. | repo root |
| D-21 | Corrected the account-revocation ("backend lock") comment to state exactly what is enforced and that every path must bump the token version; added an accurate note at the `processPassoutJob` lock describing the real (idempotency-based) guarantee. | `access-token-revocation.service.js`, `passout.service.js` |
| D-22 | Removed the dead BullMQ `attempts`/`backoff` config (the job body absorbs its own errors, so a retry could never fire). | `admin-student.service.js`, `SuperAdmin/students.controller.js` |

---

## Defect matrix status (D-01 … D-22)

| ID | Status |
| --- | --- |
| D-01 promote-year didn't set `studentStatus` | ✅ Fixed (prefix + unified primitive) |
| D-02 aggregation leak on empty scope | ✅ Empty scope yields empty result, never unfiltered |
| D-03 super-admin 403 | ✅ Fixed (permissions bypass + scope middleware) |
| D-04 tests-tab scope mismatch | ✅ Fixed (submissions constrained to scoped student IDs) |
| D-05 item-analysis/integrity ignore lifecycle | ✅ Fixed (Admin + SuperAdmin loaders scoped) |
| D-06 legacy `all`/statuses → ACTIVE | ✅ Fixed (no ALL; collapse to current) |
| D-07 dashboards mix | 🕓 needs runtime verification |
| D-08 two divergent pipelines | ✅ Fixed (single `promoteStudentToPassout`) |
| D-09 cohort/year options only from `studentPassoutCohort` | ✅ Fixed (union with PASSOUT student years) |
| D-10 `AWAITING_APPROVAL` dead-end | ✅ Fixed (approve/reject endpoints) |
| D-11 saved views carry cross-scope | ✅ Fixed (workspace namespaces) |
| D-12 `archiveBatchIfSafe` swallows errors | ✅ Fixed (transactional + recorded `archiveErrors`) |
| D-13 no stuck-job recovery | ✅ Fixed (`recoverStuckPassoutJobs` in the sweep) |
| D-14 no transaction | ✅ Fixed (status flip + tagging atomic) |
| D-15 reset password no tokenVersion bump | ✅ Fixed (`revokeStudentSessions`) |
| D-16 exports omit date filters | ✅ Fixed (item-analysis/integrity now dated) |
| D-17 batchId/batchIds over-restrict | 🕓 needs runtime verification |
| D-18 no cache invalidation on promote | ✅ Fixed (`revokeStudentSessions`) |
| D-19 reset checks `isActive` only | ✅ Fixed (lifecycle-gated for students) |
| D-20 stale audit doc | ✅ Fixed (deleted) |
| D-21 inaccurate backend-lock comment | ✅ Fixed (comments corrected) |
| D-22 queue `attempts: 3` dead | ✅ Fixed (dead config removed) |
