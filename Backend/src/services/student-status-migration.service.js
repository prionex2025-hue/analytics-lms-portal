/**
 * Pure helpers for the legacy student-status migration.
 *
 * The reporting contract has exactly two authoritative student statuses:
 *   studentStatus: "ACTIVE" | "PASSOUT"
 *
 * Historical databases can hold an assortment of legacy values (ALUMNI,
 * GRADUATED, BLOCKED, SUSPENDED, DROPPED, ...). This module classifies those
 * records into the canonical pair, refuses to fabricate a passout year, and
 * surfaces contradictory records so a human can review them before any write.
 *
 * It is deliberately free of database access so it can be unit tested and reused
 * by the CLI migration script.
 */

const STUDENT_STATUS = Object.freeze({
  ACTIVE: "ACTIVE",
  PASSOUT: "PASSOUT",
});

const CANONICAL_STUDENT_STATUSES = Object.freeze(Object.values(STUDENT_STATUS));
const CANONICAL_STUDENT_STATUS_SET = new Set(CANONICAL_STUDENT_STATUSES);

// Legacy lifecycle values that mean the student has already left the college.
const LEGACY_PASSOUT_LIFECYCLE = new Set([
  "ALUMNI",
  "GRADUATED",
  "PASSOUT",
  "PASSED_OUT",
  "PASSEDOUT",
]);

// Legacy lifecycle values that mean the student is still enrolled.
const LEGACY_ACTIVE_LIFECYCLE = new Set(["ACTIVE", "CURRENT", "ENROLLED", ""]);

const MIN_PASSOUT_YEAR = 2000;
const MAX_PASSOUT_YEAR = 2100;

const normalizeLegacyLifecycle = (value) =>
  String(value == null ? "" : value)
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

const normalizeCanonical = (value) => String(value == null ? "" : value).trim().toUpperCase();

/**
 * Classify a student record into the canonical two-status contract.
 *
 * Returns "ACTIVE", "PASSOUT", or null when the record cannot be classified
 * safely (e.g. deactivated for a non-passout reason). null records are never
 * auto-written; they are reported for manual review.
 */
const resolveCanonicalStudentStatus = (student = {}) => {
  const explicit = normalizeCanonical(student.studentStatus);
  if (CANONICAL_STUDENT_STATUS_SET.has(explicit)) return explicit;

  const lifecycle = normalizeLegacyLifecycle(student.lifecycleStatus);
  if (LEGACY_PASSOUT_LIFECYCLE.has(lifecycle)) return STUDENT_STATUS.PASSOUT;
  if (String(student.disabledReason || "").trim().toUpperCase() === "PASSOUT") {
    return STUDENT_STATUS.PASSOUT;
  }

  // A student deactivated for some other reason must be reviewed by a human; we
  // must not silently promote them to ACTIVE or to PASSOUT.
  if (student.isActive === false) return null;

  if (LEGACY_ACTIVE_LIFECYCLE.has(lifecycle)) return STUDENT_STATUS.ACTIVE;

  // Unknown legacy value: default to ACTIVE only when the record is clearly
  // active, otherwise leave it for review.
  return student.isActive === true ? STUDENT_STATUS.ACTIVE : null;
};

/**
 * Resolve an authoritative passout year. Never invents a value: only accepts a
 * real year already present on the record (or an alias of it).
 */
const resolveAuthoritativePassoutYear = (student = {}) => {
  const candidates = [student.passoutYear, student.graduationYear, student.passedOutYear];
  for (const candidate of candidates) {
    const year = Number(candidate);
    if (Number.isInteger(year) && year >= MIN_PASSOUT_YEAR && year <= MAX_PASSOUT_YEAR) {
      return year;
    }
  }
  return null;
};

/**
 * Report records whose current fields disagree with each other. These are
 * surfaced (never auto-fixed) so a human can decide the truth.
 */
const detectLifecycleContradictions = (student = {}) => {
  const issues = [];
  const canonical = normalizeCanonical(student.studentStatus);
  const lifecycle = normalizeLegacyLifecycle(student.lifecycleStatus);
  const isPassoutLifecycle =
    LEGACY_PASSOUT_LIFECYCLE.has(lifecycle) ||
    String(student.disabledReason || "").trim().toUpperCase() === "PASSOUT";
  const year = resolveAuthoritativePassoutYear(student);

  if (canonical === STUDENT_STATUS.PASSOUT && student.isActive === true) {
    issues.push("PASSOUT_BUT_IS_ACTIVE");
  }
  if (canonical === STUDENT_STATUS.ACTIVE && isPassoutLifecycle) {
    issues.push("ACTIVE_BUT_LEGACY_PASSOUT");
  }
  if (canonical === STUDENT_STATUS.PASSOUT && year == null) {
    issues.push("PASSOUT_WITHOUT_AUTHORITATIVE_YEAR");
  }
  if (canonical === STUDENT_STATUS.ACTIVE && year != null) {
    issues.push("ACTIVE_WITH_PASSOUT_YEAR");
  }

  return issues;
};

/**
 * True when the record's stored studentStatus disagrees with the canonical
 * status it should carry. These records are the normal migration backlog.
 */
const needsStatusMigration = (student = {}) => {
  const intended = resolveCanonicalStudentStatus(student);
  if (intended == null) return false;
  return normalizeCanonical(student.studentStatus) !== intended;
};

/**
 * Count every (studentStatus, lifecycleStatus, isActive) combination and
 * collect contradiction samples. Purely read-only.
 */
const summarizeLegacyStatusCombinations = (students = []) => {
  const combinations = new Map();
  let contradictions = 0;
  let needsMigration = 0;
  const contradictionSamples = [];

  for (const student of students) {
    const key = [
      `studentStatus=${normalizeCanonical(student.studentStatus) || "∅"}`,
      `lifecycleStatus=${normalizeLegacyLifecycle(student.lifecycleStatus) || "∅"}`,
      `isActive=${student.isActive === false ? "false" : student.isActive === true ? "true" : "∅"}`,
    ].join(" | ");

    combinations.set(key, (combinations.get(key) || 0) + 1);

    if (needsStatusMigration(student)) {
      needsMigration += 1;
    }

    const issues = detectLifecycleContradictions(student);
    if (issues.length > 0) {
      contradictions += 1;
      if (contradictionSamples.length < 20) {
        contradictionSamples.push({
          id: String(student.id || student._id || ""),
          issues,
        });
      }
    }
  }

  return {
    total: students.length,
    combinations: [...combinations.entries()]
      .map(([combination, count]) => ({ combination, count }))
      .sort((a, b) => b.count - a.count),
    needsMigration,
    contradictions,
    contradictionSamples,
  };
};

module.exports = {
  STUDENT_STATUS,
  CANONICAL_STUDENT_STATUSES,
  LEGACY_PASSOUT_LIFECYCLE,
  LEGACY_ACTIVE_LIFECYCLE,
  normalizeLegacyLifecycle,
  resolveCanonicalStudentStatus,
  resolveAuthoritativePassoutYear,
  detectLifecycleContradictions,
  needsStatusMigration,
  summarizeLegacyStatusCombinations,
};
