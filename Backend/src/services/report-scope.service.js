const STUDENT_STATUS = Object.freeze({
  ACTIVE: "ACTIVE",
  PASSOUT: "PASSOUT",
});

const ACADEMIC_STATUS = Object.freeze({
  CURRENT: "current",
  PASSOUT: "passout",
});

const STUDENT_SCOPE = ACADEMIC_STATUS;

const REPORT_STATUS_MAP = Object.freeze({
  [ACADEMIC_STATUS.CURRENT]: STUDENT_STATUS.ACTIVE,
  [ACADEMIC_STATUS.PASSOUT]: STUDENT_STATUS.PASSOUT,
});

const REPORTABLE_SUBMISSION_STATUSES = ["SUBMITTED", "AUTO_SUBMITTED", "GRADED"];

// Legacy lifecycle constants preserved for compatibility during migration
const ALUMNI_STATUSES = ["ALUMNI", "GRADUATED"];
const ON_HOLD_STATUSES = ["SUSPENDED", "BLOCKED"];
const WITHDRAWN_STATUSES = ["DROPPED"];
const TRANSFERRED_STATUSES = ["TRANSFERRED"];
const ARCHIVED_STATUSES = ["ARCHIVED"];
const CURRENT_EXCLUDED_STATUSES = [
  ...ALUMNI_STATUSES,
  ...ON_HOLD_STATUSES,
  ...WITHDRAWN_STATUSES,
  ...TRANSFERRED_STATUSES,
  ...ARCHIVED_STATUSES,
];

const VALID_ACADEMIC_STATUSES = new Set(Object.values(ACADEMIC_STATUS));

const normalizeStudentScope = (value) => {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === ACADEMIC_STATUS.PASSOUT || ["graduated", "alumni", "passed_out"].includes(normalized)) {
    return ACADEMIC_STATUS.PASSOUT;
  }
  return ACADEMIC_STATUS.CURRENT;
};

const normalizeAcademicStatus = (value) => {
  if (value == null || value === "") return null;
  const normalized = String(value).trim().toLowerCase().replace(/[\s-]+/g, "_");

  if (VALID_ACADEMIC_STATUSES.has(normalized)) return normalized;
  if (["graduated", "alumni", "passout", "passed_out"].includes(normalized)) return ACADEMIC_STATUS.PASSOUT;
  if (["active", "current"].includes(normalized)) return ACADEMIC_STATUS.CURRENT;
  return null;
};

const academicStatusToStudentScope = (academicStatus) => {
  if (academicStatus === ACADEMIC_STATUS.PASSOUT) return ACADEMIC_STATUS.PASSOUT;
  return ACADEMIC_STATUS.CURRENT;
};

const studentScopeToAcademicStatus = (studentScope) => {
  if (studentScope === ACADEMIC_STATUS.PASSOUT) return ACADEMIC_STATUS.PASSOUT;
  return ACADEMIC_STATUS.CURRENT;
};

const normalizePassoutYear = (value) => {
  if (value == null || value === "") return null;
  const year = Number(value);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
};

const normalizeOptionalId = (value) => {
  const normalized = String(value || "").trim();
  return normalized && normalized !== "all" ? normalized : null;
};

const buildAcademicStatusWhere = (academicStatus) => {
  if (academicStatus === ACADEMIC_STATUS.PASSOUT) {
    return {
      studentStatus: STUDENT_STATUS.PASSOUT,
    };
  }
  return {
    studentStatus: STUDENT_STATUS.ACTIVE,
  };
};

/**
 * Batch membership predicate (D-17).
 *
 * A student can belong to a batch through the scalar `batchId` (primary /
 * legacy field) *or* through the `batchIds` array (a student may be in several
 * batches). Filtering on `batchId` alone silently over-restricts every student
 * whose membership is only recorded in the array, so every batch filter must
 * match BOTH representations.
 */
const buildBatchMembershipWhere = (batchId) => {
  const bId = normalizeOptionalId(batchId);
  if (!bId) return {};
  return {
    OR: [
      { batchId: bId },
      { batchIds: { in: [bId] } },
    ],
  };
};

// Nest the membership predicate under `AND` so a caller's own top-level `OR`
// (used by many report handlers to add the trusted batch scope) can never
// clobber it.
const applyBatchMembership = (where, filters = {}) => {
  const membership = buildBatchMembershipWhere(filters.batchId);
  if (membership.OR) {
    where.AND = [membership];
  }
  return where;
};

const buildCurrentReportWhere = (filters = {}) => {
  const where = {
    studentStatus: STUDENT_STATUS.ACTIVE,
    // Aligned with the dashboards (Admin/SuperAdmin dashboard controllers add
    // `isActive: true`): suspend flips `isActive` to false but leaves
    // `studentStatus` ACTIVE, so without this a report counted suspended
    // students its own dashboard excluded. Passout cohorts set studentStatus
    // to PASSOUT (and isActive false) and are handled by
    // buildPassoutReportWhere, which intentionally does NOT filter isActive.
    isActive: true,
  };
  if (filters.collegeId) where.collegeId = filters.collegeId;
  const deptId = normalizeOptionalId(filters.departmentId);
  if (deptId) where.departmentId = deptId;
  return applyBatchMembership(where, filters);
};

const buildPassoutReportWhere = (filters = {}) => {
  const where = {
    studentStatus: STUDENT_STATUS.PASSOUT,
  };
  const passoutYear = normalizePassoutYear(filters.passoutYear);
  const passoutCohortId = normalizeOptionalId(filters.passoutCohortId);
  if (passoutYear) where.passoutYear = passoutYear;
  if (passoutCohortId) where.passoutCohortId = passoutCohortId;
  if (filters.collegeId) where.collegeId = filters.collegeId;
  const deptId = normalizeOptionalId(filters.departmentId);
  if (deptId) where.departmentId = deptId;
  return applyBatchMembership(where, filters);
};

const buildStudentLifecycleWhere = (filters = {}) => {
  // If an explicit studentStatus is given, prioritize it
  const explicitStatus = String(filters.studentStatus || "").trim().toUpperCase();
  if (explicitStatus === STUDENT_STATUS.PASSOUT) {
    return buildPassoutReportWhere(filters);
  }
  if (explicitStatus === STUDENT_STATUS.ACTIVE) {
    return buildCurrentReportWhere(filters);
  }

  const explicitAcademicStatus = normalizeAcademicStatus(filters.academicStatus);
  const scopeStatus = normalizeStudentScope(filters.studentScope);
  const academicStatus = explicitAcademicStatus || (filters.studentScope ? scopeStatus : null);

  if (academicStatus === ACADEMIC_STATUS.PASSOUT) {
    return buildPassoutReportWhere(filters);
  }

  // Current report scope by default (NO "ALL" combination permitted)
  return buildCurrentReportWhere(filters);
};

const appendLifecycleFilters = (where = {}, filters = {}) => {
  const lifecycle = buildStudentLifecycleWhere(filters);
  const merged = { ...where, ...lifecycle };
  // The lifecycle builder expresses batch membership as an `AND` clause; merge
  // it with any `AND` the base where already carries (e.g. a student-search
  // filter) instead of letting the spread overwrite it.
  if (where.AND) {
    const baseAnd = Array.isArray(where.AND) ? where.AND : [where.AND];
    const lifecycleAnd = lifecycle.AND
      ? (Array.isArray(lifecycle.AND) ? lifecycle.AND : [lifecycle.AND])
      : [];
    merged.AND = [...baseAnd, ...lifecycleAnd];
  }
  return merged;
};

/**
 * Resolve the effective report scope from the request.
 *
 * The trusted workspace is set server-side by the report-workspace route
 * middleware (never from a client-supplied query param). When present it wins,
 * so a Current Reports request can never be turned into a passout request via
 * `?studentScope=passout` / `?academicStatus=all`. Only when no trusted
 * workspace is bound (legacy/unmounted paths) do we fall back to the query.
 */
const resolveRequestReportScope = (req = {}) => {
  const workspace = String(req?.reportWorkspace || "").trim().toLowerCase();
  if (workspace === ACADEMIC_STATUS.PASSOUT) return ACADEMIC_STATUS.PASSOUT;
  if (workspace === ACADEMIC_STATUS.CURRENT) return ACADEMIC_STATUS.CURRENT;
  return normalizeStudentScope(req?.query?.studentScope);
};

const resolveRequestAcademicStatus = (req = {}) => {
  const workspace = String(req?.reportWorkspace || "").trim().toLowerCase();
  if (workspace === ACADEMIC_STATUS.PASSOUT) return ACADEMIC_STATUS.PASSOUT;
  if (workspace === ACADEMIC_STATUS.CURRENT) return ACADEMIC_STATUS.CURRENT;
  return normalizeAcademicStatus(req?.query?.academicStatus);
};

const applyWorkspaceScope = (filters = {}, req = {}) => ({
  ...filters,
  studentScope: resolveRequestReportScope(req),
});

const buildReportScopeMetadata = (filters = {}) => {
  const academicStatus = normalizeAcademicStatus(filters.academicStatus) || normalizeStudentScope(filters.studentScope);
  const studentScope = academicStatus;
  const studentStatus = REPORT_STATUS_MAP[academicStatus] || STUDENT_STATUS.ACTIVE;

  return {
    studentScope,
    academicStatus,
    studentStatus,
    passoutYear: normalizePassoutYear(filters.passoutYear),
    passoutCohortId: normalizeOptionalId(filters.passoutCohortId),
  };
};

/**
 * Resolve canonical academic status from a student record.
 */
const resolveStudentAcademicStatus = (student = {}) => {
  const status = String(student.studentStatus || "").trim().toUpperCase();
  if (status === STUDENT_STATUS.PASSOUT) return ACADEMIC_STATUS.PASSOUT;
  if (status === STUDENT_STATUS.ACTIVE) return ACADEMIC_STATUS.CURRENT;

  // Fallback for un-migrated legacy records
  const lifecycle = String(student.lifecycleStatus || "").trim().toUpperCase();
  if (ALUMNI_STATUSES.includes(lifecycle) || student.disabledReason === "PASSOUT") {
    return ACADEMIC_STATUS.PASSOUT;
  }
  return ACADEMIC_STATUS.CURRENT;
};

module.exports = {
  STUDENT_STATUS,
  ACADEMIC_STATUS,
  STUDENT_SCOPE,
  REPORT_STATUS_MAP,
  ALUMNI_STATUSES,
  ON_HOLD_STATUSES,
  WITHDRAWN_STATUSES,
  TRANSFERRED_STATUSES,
  ARCHIVED_STATUSES,
  CURRENT_EXCLUDED_STATUSES,
  REPORTABLE_SUBMISSION_STATUSES,
  normalizeStudentScope,
  normalizeAcademicStatus,
  academicStatusToStudentScope,
  studentScopeToAcademicStatus,
  normalizePassoutYear,
  normalizeOptionalId,
  buildCurrentReportWhere,
  buildPassoutReportWhere,
  buildAcademicStatusWhere,
  buildBatchMembershipWhere,
  buildStudentLifecycleWhere,
  appendLifecycleFilters,
  buildReportScopeMetadata,
  resolveStudentAcademicStatus,
  resolveRequestReportScope,
  resolveRequestAcademicStatus,
  applyWorkspaceScope,
};