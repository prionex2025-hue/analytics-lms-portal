const { ApiError } = require("../utils/http");
const { REPORTABLE_SUBMISSION_STATUSES } = require("./report-scope.service");
const { recordStudentStatusChange } = require("./student-status-history.service");

const DEFAULT_DEGREE_YEARS = 4;
const STUDENT_LIFECYCLE_STATUS = {
  ACTIVE: "ACTIVE",
  ALUMNI: "ALUMNI",
  SUSPENDED: "SUSPENDED",
  DROPPED: "DROPPED",
};
const LEGACY_LIFECYCLE_STATUS = {
  GRADUATED: "GRADUATED",
  BLOCKED: "BLOCKED",
};
const TERMINAL_STUDENT_STATUSES = [
  STUDENT_LIFECYCLE_STATUS.ALUMNI,
  LEGACY_LIFECYCLE_STATUS.GRADUATED,
  STUDENT_LIFECYCLE_STATUS.DROPPED,
];
const COHORT_STATUS = {
  PROCESSING: "PROCESSING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
};

const STUDENT_STATUS = Object.freeze({ ACTIVE: "ACTIVE", PASSOUT: "PASSOUT" });
const EXPECTED_PASSOUT_MONTH = 3;

const normalizeStudentStatus = (status) => {
  const normalized = String(status || STUDENT_STATUS.ACTIVE).trim().toUpperCase();
  return Object.values(STUDENT_STATUS).includes(normalized) ? normalized : STUDENT_STATUS.ACTIVE;
};

const validateExpectedPassoutYear = (value) => {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new ApiError(422, "expectedPassoutYear must be a valid integer between 2000 and 2100", null, "INVALID_EXPECTED_PASSOUT_YEAR");
  }
  return year;
};

const getEligibilityDate = (year, day = 1, calendarConfig = {}) => {
  const normalizedYear = validateExpectedPassoutYear(year);
  const normalizedDay = Math.max(1, Math.min(31, Number(day) || 1));
  const month = Math.max(1, Math.min(12, Number(calendarConfig?.expectedPassoutMonth || EXPECTED_PASSOUT_MONTH)));
  return new Date(Date.UTC(normalizedYear, month - 1, normalizedDay, 0, 0, 0, 0));
};

const normalizeStudentLifecycleStatus = (status) => {
  const normalized = String(status || STUDENT_LIFECYCLE_STATUS.ACTIVE).trim().toUpperCase();
  if (normalized === LEGACY_LIFECYCLE_STATUS.GRADUATED) return STUDENT_LIFECYCLE_STATUS.ALUMNI;
  if (normalized === LEGACY_LIFECYCLE_STATUS.BLOCKED) return STUDENT_LIFECYCLE_STATUS.SUSPENDED;
  if (Object.values(STUDENT_LIFECYCLE_STATUS).includes(normalized)) return normalized;
  return STUDENT_LIFECYCLE_STATUS.ACTIVE;
};

const isAlumniStatus = (status) =>
  [STUDENT_LIFECYCLE_STATUS.ALUMNI, LEGACY_LIFECYCLE_STATUS.GRADUATED].includes(String(status || "").trim().toUpperCase());

/**
 * Both lifecycle fields can coexist on a student document (the schema defaults
 * `studentStatus` to ACTIVE and `lifecycleStatus` to ACTIVE). A terminal value
 * in EITHER field must block authentication and active-student eligibility;
 * otherwise a suspended/alumni student with a stale `studentStatus: ACTIVE`
 * mirror would still pass authorization checks.
 */
const hasActiveLifecycle = (student = {}) => {
  if (student.isActive === false) return false;
  if (Object.prototype.hasOwnProperty.call(student, "studentStatus")
    && normalizeStudentStatus(student.studentStatus) !== STUDENT_STATUS.ACTIVE) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(student, "lifecycleStatus")
    && normalizeStudentLifecycleStatus(student.lifecycleStatus) !== STUDENT_LIFECYCLE_STATUS.ACTIVE) {
    return false;
  }
  return true;
};

const canStudentAuthenticate = hasActiveLifecycle;
const isCurrentStudent = hasActiveLifecycle;

const normalizePassoutYear = (value) => {
  if (value == null || value === "") return new Date().getFullYear();
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new ApiError(422, "passoutYear must be a valid year between 2000 and 2100", null, "INVALID_PASSOUT_YEAR");
  }
  return year;
};

const buildAcademicLabel = (passoutYear, label, calendarConfig = {}) => {
  const normalized = String(label || "").trim();
  if (normalized) return normalized;
  const degreeYears = Math.max(1, Math.min(12, Number(calendarConfig?.degreeYears || DEFAULT_DEGREE_YEARS)));
  return `${passoutYear - degreeYears}-${passoutYear}`;
};

const getStudentNumber = (student = {}) => student.enrollNumber || student.enrollmentNumber || student.studentId || "-";

const buildStudentPassoutSnapshot = (student = {}) => ({
  id: student.id,
  fullName: student.fullName || "",
  email: student.email || "",
  studentId: student.studentId || "",
  enrollNumber: student.enrollNumber || "",
  enrollmentNumber: student.enrollmentNumber || "",
  registerNumber: getStudentNumber(student),
  collegeId: student.collegeId || null,
  departmentId: student.departmentId || null,
  departmentName: student.department?.name || "",
  batchId: student.batchId || null,
  batchIds: Array.isArray(student.batchIds) ? student.batchIds : [],
  batchName: student.batch?.name || "",
  // Never fabricate a year: use the recorded academic year when present.
  yearAtPassout: student.year == null ? null : Number(student.year),
});

const incrementStat = (map, key, label) => {
  const safeKey = key || "unassigned";
  const current = map.get(safeKey) || { id: key || null, name: label || "Unassigned", count: 0 };
  current.count += 1;
  map.set(safeKey, current);
};

const buildCohortStats = (students = []) => {
  const departments = new Map();
  const batches = new Map();

  students.forEach((student) => {
    incrementStat(departments, student.departmentId, student.department?.name);
    incrementStat(batches, student.batchId, student.batch?.name);
  });

  return {
    departmentStats: Array.from(departments.values()),
    batchStats: Array.from(batches.values()),
  };
};

const tagPassoutSubmissions = async ({ db, students, passoutYear, passoutCohortId }) => {
  let updatedSubmissions = 0;

  for (const student of students) {
    const snapshot = buildStudentPassoutSnapshot(student);
    const result = await db.submission.updateMany({
      where: {
        collegeId: student.collegeId,
        userId: student.id,
        status: { in: REPORTABLE_SUBMISSION_STATUSES },
      },
      data: {
        passoutYear,
        passoutCohortId,
        studentSnapshot: snapshot,
      },
    });
    updatedSubmissions += Number(result.count || 0);
  }

  return updatedSubmissions;
};

/**
 * Revoke every session a student currently holds: bump the token version (so
 * existing access tokens fail their DB principal check), revoke refresh tokens
 * and drop the cached auth state. Best-effort, but the authoritative
 * studentStatus change blocks re-authentication on the next request regardless.
 */
const revokeStudentSessions = async (db, studentId, now = new Date(), reason = "PASSOUT") => {
  const { bumpPrincipalTokenVersion, invalidatePrincipalAuthCache } = require("./auth-revocation.service");
  const { invalidateRefreshTokenRecord } = require("./refresh-token-cache.service");

  // Bumping the token version invalidates every access token already issued to
  // this student (the per-request principal check compares tokenVersion against
  // the stored value). Revoking the refresh tokens stops the client from minting
  // a fresh access token carrying the new version.
  await bumpPrincipalTokenVersion(db, "student", studentId);

  const activeTokens = await db.studentRefreshToken
    .findMany({ where: { userId: studentId, revokedAt: null } })
    .catch(() => []);

  if (activeTokens.length) {
    await db.studentRefreshToken.updateMany({
      where: { userId: studentId, revokedAt: null },
      data: { revokedAt: now, revokedReason: reason },
    });
    await Promise.all(activeTokens.map((record) => invalidateRefreshTokenRecord("student", record)));
  }

  await invalidatePrincipalAuthCache("student", studentId);
};

/**
 * Runs `task` with a session-bound client when the data layer supports
 * transactions (replica set), and degrades to a plain call on standalone
 * MongoDB — matching `dbClient.$transaction`'s own behavior. Kept here so the
 * promotion primitive is transactional in production and unit-test mocks (which
 * have no `$transaction`) keep working.
 */
const runInTransaction = async (db, task) =>
  typeof db?.$transaction === "function" ? db.$transaction(task) : task(db);

/**
 * The single authoritative way to move one student into the PASSOUT state.
 *
 * Both promotion pipelines (the annual college-wide promotion and the scoped
 * passout job) call this, so they can never diverge. It is idempotent: the status
 * flip is guarded on the student still being ACTIVE in the given college, so a
 * replayed job or a double-click cannot double-promote or corrupt history.
 *
 * The status flip and the submission tagging run inside one transaction, so a
 * partially-promoted student cannot exist. The snapshot, status-history event and
 * session revocation are best-effort and run after the commit: they must never
 * abort the committed promotion, and a failed write inside a MongoDB transaction
 * would abort it.
 */
const promoteStudentToPassout = async ({
  db,
  studentId,
  collegeId,
  passoutYear: rawPassoutYear,
  passoutCohortId = null,
  actorId = null,
  actorType = "SYSTEM",
  now = new Date(),
  tagSubmissions = true,
  reason = "PASSOUT",
  manageTransaction = true,
}) => {
  const passoutYear = normalizePassoutYear(rawPassoutYear);

  // Load the full source record before the guarded update. The update result
  // is intentionally not relied on for relations, because the custom Mongo
  // client may return only the changed document fields. The source record is
  // therefore the stable input for the immutable passout snapshot.
  const sourceStudent = typeof db.student.findFirst === "function"
    ? await db.student.findFirst({
      where: { id: studentId, collegeId, studentStatus: STUDENT_STATUS.ACTIVE },
      include: { department: true, batches: true },
    })
    : null;

  const applyCore = async (tx) => {
    const updated = await tx.student.update({
      where: { id: studentId, collegeId, studentStatus: STUDENT_STATUS.ACTIVE },
      data: {
        studentStatus: STUDENT_STATUS.PASSOUT,
        isActive: false,
        // Compatibility mirror only; `studentStatus` is the authoritative scope.
        lifecycleStatus: STUDENT_LIFECYCLE_STATUS.ALUMNI,
        disabledReason: "PASSOUT",
        disabledAt: now,
        archivedAt: now,
        archivedBy: actorId,
        archivedByAdminId: actorId,
        passoutYear,
        passoutAt: now,
        passoutReason: String(reason || "PASSOUT").trim().slice(0, 500),
        ...(passoutCohortId ? { passoutCohortId } : {}),
      },
    });

    if (!updated) {
      return { ok: false, reason: "ALREADY_PROCESSED_OR_CHANGED" };
    }

    // Normalize the promoted record so downstream side effects have the identity
    // fields even if the data layer returns a partial object.
    const promoted = { ...sourceStudent, ...updated, id: studentId, collegeId };

    const updatedSubmissions = tagSubmissions
      ? await tagPassoutSubmissions({ db: tx, students: [promoted], passoutYear, passoutCohortId })
      : 0;

    return { ok: true, student: promoted, updatedSubmissions };
  };

  const result = manageTransaction ? await runInTransaction(db, applyCore) : await applyCore(db);
  if (!result.ok) {
    return result;
  }

  const promoted = result.student;

  try {
    await db.student.update({
      where: { id: studentId },
      data: { passoutSnapshot: buildStudentPassoutSnapshot(promoted) },
    });
  } catch (_error) {
    // A missing snapshot must never block the status change.
  }

  try {
    await recordStudentStatusChange({
      db,
      student: promoted,
      previousStatus: STUDENT_STATUS.ACTIVE,
      newStatus: STUDENT_LIFECYCLE_STATUS.ALUMNI,
      reason: String(reason || "PASSOUT").trim().slice(0, 500),
      effectiveDate: now,
      actorId,
      actorType,
      metadata: {
        passoutYear,
        passoutCohortId,
        studentStatus: STUDENT_STATUS.PASSOUT,
        previousStudentStatus: STUDENT_STATUS.ACTIVE,
        newStudentStatus: STUDENT_STATUS.PASSOUT,
      },
    });
  } catch (_error) {
    // Status history is best-effort; the authoritative status is already set.
  }

  try {
    await revokeStudentSessions(db, studentId, now, "PASSOUT");
  } catch (_error) {
    // See revokeStudentSessions: the status change is the real lockout.
  }

  return result;
};

/**
 * Reverse one passout transition without deleting history. The current
 * student record is restored to ACTIVE, while the status event, audit log and
 * immutable submission snapshots remain available for later review.
 */
const reverseStudentFromPassout = async ({
  db,
  studentId,
  collegeId,
  actorId = null,
  actorType = "SYSTEM",
  reason = "PASSOUT_REVERSED",
  now = new Date(),
}) => {
  const existing = await db.student.findFirst({
    where: { id: studentId, collegeId, studentStatus: STUDENT_STATUS.PASSOUT },
  });

  if (!existing) {
    return { ok: false, reason: "NOT_CURRENTLY_PASSOUT" };
  }

  const applyCore = async (tx) => tx.student.update({
    where: { id: studentId, collegeId, studentStatus: STUDENT_STATUS.PASSOUT },
    data: {
      studentStatus: STUDENT_STATUS.ACTIVE,
      isActive: true,
      lifecycleStatus: STUDENT_LIFECYCLE_STATUS.ACTIVE,
      disabledReason: null,
      disabledAt: null,
      archivedAt: null,
      archivedBy: null,
      archivedByAdminId: null,
      passoutYear: null,
      passoutCohortId: null,
      passoutAt: null,
      passoutReason: null,
      lastPassoutYear: existing.passoutYear || null,
      lastPassoutAt: existing.passoutAt || existing.archivedAt || null,
    },
  });

  const updated = await runInTransaction(db, applyCore);
  if (!updated) {
    return { ok: false, reason: "ALREADY_REVERSED_OR_CHANGED" };
  }

  try {
    await recordStudentStatusChange({
      db,
      student: { ...existing, ...updated, id: studentId, collegeId },
      previousStatus: existing.lifecycleStatus || STUDENT_LIFECYCLE_STATUS.ALUMNI,
      newStatus: STUDENT_LIFECYCLE_STATUS.ACTIVE,
      reason: String(reason || "PASSOUT_REVERSED").trim().slice(0, 500),
      effectiveDate: now,
      actorId,
      actorType,
      metadata: {
        previousStudentStatus: STUDENT_STATUS.PASSOUT,
        newStudentStatus: STUDENT_STATUS.ACTIVE,
        originalPassoutYear: existing.passoutYear || null,
        originalPassoutAt: existing.passoutAt || existing.archivedAt || null,
      },
    });
  } catch (_error) {
    // The status transition is authoritative. History failures are surfaced by
    // operational monitoring and must not leave the student half-reversed.
  }

  try {
    await revokeStudentSessions(db, studentId, now, "PASSOUT_REVERSED");
  } catch (_error) {
    // Reversal remains committed; the next authenticated request still checks
    // the principal token version and active status.
  }

  return { ok: true, student: { ...existing, ...updated, id: studentId, collegeId } };
};

const promoteStudentsForPassout = async ({
  db,
  collegeId,
  actorId,
  actorType,
  passoutYear: rawPassoutYear,
  academicLabel: rawAcademicLabel,
}) => {
  const passoutYear = normalizePassoutYear(rawPassoutYear);
  const college = db.college?.findUnique
    ? await db.college.findUnique({ where: { id: collegeId }, select: { academicCalendarConfig: true } }).catch(() => null)
    : null;
  const calendarConfig = college?.academicCalendarConfig || {};
  const degreeYears = Math.max(1, Math.min(12, Number(calendarConfig.degreeYears || DEFAULT_DEGREE_YEARS)));
  const academicLabel = buildAcademicLabel(passoutYear, rawAcademicLabel, calendarConfig);
  const now = new Date();

  const existingCohort = await db.studentPassoutCohort.findFirst({
    where: {
      collegeId,
      passoutYear,
      status: { in: [COHORT_STATUS.PROCESSING, COHORT_STATUS.COMPLETED] },
    },
    select: { id: true, status: true, passoutYear: true },
  });

  if (existingCohort) {
    throw new ApiError(
      409,
      `Passout promotion for ${passoutYear} has already been ${String(existingCohort.status || "created").toLowerCase()}`,
      { cohortId: existingCohort.id, passoutYear },
      "PASSOUT_COHORT_ALREADY_EXISTS"
    );
  }

  const prior4Students = await db.student.findMany({
    where: {
      collegeId,
      year: degreeYears,
      lifecycleStatus: { not: { in: TERMINAL_STUDENT_STATUSES } },
    },
    include: {
      department: { select: { id: true, name: true } },
      batch: { select: { id: true, name: true } },
    },
  });

  const prior4Ids = prior4Students.map((student) => student.id);
  const { departmentStats, batchStats } = buildCohortStats(prior4Students);

  const cohort = await db.studentPassoutCohort.create({
    data: {
      collegeId,
      passoutYear,
      academicLabel,
      status: COHORT_STATUS.PROCESSING,
      promotedAt: now,
      promotedByType: actorType,
      promotedById: actorId,
      totalStudents: prior4Ids.length,
      studentIds: prior4Ids,
      departmentStats,
      batchStats,
    },
  });

  try {
    const step3 = await db.student.updateMany({
      where: { collegeId, year: Math.max(1, degreeYears - 1), lifecycleStatus: { not: { in: TERMINAL_STUDENT_STATUSES } } },
      data: { year: degreeYears },
    });
    const step2 = await db.student.updateMany({
      where: { collegeId, year: Math.max(1, degreeYears - 2), lifecycleStatus: { not: { in: TERMINAL_STUDENT_STATUSES } } },
      data: { year: Math.max(1, degreeYears - 1) },
    });
    const step1 = await db.student.updateMany({
      where: { collegeId, year: 1, lifecycleStatus: { not: { in: TERMINAL_STUDENT_STATUSES } } },
      data: { year: Math.min(2, degreeYears - 1) },
    });

    let transitionedToAlumni = { count: 0 };
    if (prior4Ids.length > 0) {
      // One authoritative promotion primitive shared with the scoped passout job,
      // so the two pipelines can never diverge. The cohort's submissions are
      // tagged in bulk below, so per-student tagging is skipped here.
      let promotedCount = 0;
      for (const student of prior4Students) {
        const promotion = await promoteStudentToPassout({
          db,
          studentId: student.id,
          collegeId,
          passoutYear,
          passoutCohortId: cohort.id,
          actorId,
          actorType,
          now,
          tagSubmissions: false,
        });
        if (promotion.ok) promotedCount += 1;
      }
      transitionedToAlumni = { count: promotedCount };
    }

    const updatedSubmissions = await tagPassoutSubmissions({
      db,
      students: prior4Students,
      passoutYear,
      passoutCohortId: cohort.id,
    });

    const completed = await db.studentPassoutCohort.update({
      where: { id: cohort.id },
      data: {
        status: COHORT_STATUS.COMPLETED,
        completedAt: new Date(),
        updatedSubmissions,
      },
    });

    const summary = {
      year1To2: resultCount(step1),
      year2To3: resultCount(step2),
      year3To4: resultCount(step3),
      alumniPrior4: resultCount(transitionedToAlumni),
      deactivatedPrior4: resultCount(transitionedToAlumni),
      passoutYear,
      passoutCohortId: cohort.id,
      passoutStudents: prior4Ids.length,
      updatedSubmissions,
    };

    return {
      cohort: completed || cohort,
      prior4Ids,
      summary,
    };
  } catch (error) {
    await db.studentPassoutCohort.update({
      where: { id: cohort.id },
      data: {
        status: COHORT_STATUS.FAILED,
        failedAt: new Date(),
        errorMessage: error?.message || "Promotion failed",
      },
    });
    throw error;
  }
};

const resultCount = (value) => Number(value?.count || 0);

module.exports = {
  COHORT_STATUS,
  STUDENT_LIFECYCLE_STATUS,
  LEGACY_LIFECYCLE_STATUS,
  normalizePassoutYear,
  normalizeStudentLifecycleStatus,
  canStudentAuthenticate,
  isAlumniStatus,
  isCurrentStudent,
  STUDENT_STATUS,
  EXPECTED_PASSOUT_MONTH,
  normalizeStudentStatus,
  validateExpectedPassoutYear,
  getEligibilityDate,
  buildAcademicLabel,
  buildStudentPassoutSnapshot,
  promoteStudentsForPassout,
  promoteStudentToPassout,
  reverseStudentFromPassout,
  revokeStudentSessions,
  tagPassoutSubmissions,
  runInTransaction,
};
