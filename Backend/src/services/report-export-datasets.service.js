const { ApiError } = require("../utils/http");
const { MAX_REPORT_TESTS } = require("../constants/report-limits");
const { PASS_THRESHOLD_PERCENT } = require("../utils/stats");
const { dedupeByEvaluationRule } = require("./attempt-evaluation.service");

// Spreadsheet export datasets shared by the admin/college-admin and super-admin
// report exports. Both portals build their rows with their own scoping, then
// render them through these column definitions, so a CSV/XLSX export has the
// same columns no matter which portal produced it.
const REPORT_EXPORT_DATASETS = {
  "at-risk": {
    prefix: "at-risk-students",
    columns: [
      { key: "name", label: "Student" },
      { key: "rollNo", label: "Roll No" },
      { key: "department", label: "Department" },
      { key: "batch", label: "Batch" },
      { key: "riskLevel", label: "Risk level" },
      { key: "riskScore", label: "Risk score" },
      { key: "averageScore", label: "Average %" },
      { key: "attempts", label: "Attempts" },
      { key: "assignedTests", label: "Assigned tests" },
      { key: "participation", label: "Participation %" },
      { key: "violations", label: "Violations" },
      { key: "reasons", label: "Reasons", format: (_value, row) => (row.reasons || []).map((reason) => reason.label).join("; ") },
    ],
  },
  tests: {
    prefix: "test-performance",
    columns: [
      { key: "title", label: "Test" },
      { key: "status", label: "Status" },
      { key: "department", label: "Department" },
      { key: "batch", label: "Batch" },
      { key: "submissionCount", label: "Submissions" },
      { key: "attemptedStudents", label: "Students attempted" },
      { key: "avgScore", label: "Avg %" },
      { key: "passRate", label: "Pass rate %" },
      { key: "participation", label: "Participation %" },
      { key: "violations", label: "Violations" },
    ],
  },
  // Selected tests only: one row per student per test (best attempt).
  results: {
    prefix: "test-results",
    columns: [
      { key: "test", label: "Test" },
      { key: "name", label: "Student" },
      { key: "rollNo", label: "Roll No" },
      { key: "department", label: "Department" },
      { key: "batch", label: "Batch" },
      { key: "scorePercent", label: "Score %" },
      { key: "marks", label: "Marks" },
      { key: "result", label: "Result" },
      { key: "violations", label: "Violations" },
      { key: "submittedAt", label: "Submitted", format: (value) => (value ? new Date(value).toISOString().slice(0, 10) : "") },
    ],
  },
  "item-analysis": {
    prefix: "item-analysis",
    columns: [
      { key: "order", label: "Q" },
      { key: "prompt", label: "Prompt" },
      { key: "attempts", label: "Attempts" },
      { key: "correct", label: "Correct" },
      { key: "difficulty", label: "Difficulty", format: (value) => Number(value || 0).toFixed(4) },
      { key: "difficultyLabel", label: "Difficulty band" },
      { key: "discrimination", label: "Discrimination", format: (value) => Number(value || 0).toFixed(4) },
      { key: "discriminationLabel", label: "Discrimination band" },
      { key: "medianTimeSeconds", label: "Median time (s)" },
      { key: "markedForReviewRate", label: "Marked for review %" },
      { key: "topDistractor", label: "Top distractor" },
      { key: "flagReasons", label: "Flags", format: (value) => (value || []).join("; ") },
    ],
  },
};

// Shown as a final row / sheet note when a loader hit its memory-safety ceiling,
// so a capped export is never silently short.
const EXPORT_TRUNCATION_NOTICE =
  "NOTICE: export truncated — the source exceeded the safe export ceiling, so later rows are not included.";

// Appends a visible notice row to a flat row set (CSV/XLSX). The notice lands in
// the first column; the remaining cells stay empty.
const appendTruncationNotice = (config, rows, truncated) =>
  truncated ? [...rows, { [config.columns[0].key]: EXPORT_TRUNCATION_NOTICE }] : rows;

const resolveExportDatasetConfig = (rawDataset) => {
  const dataset = String(rawDataset || "").trim();
  const config = REPORT_EXPORT_DATASETS[dataset];
  if (!config) {
    throw new ApiError(422, `Unsupported export dataset: ${dataset || "(none)"}`, { supported: Object.keys(REPORT_EXPORT_DATASETS) }, "UNSUPPORTED_DATASET");
  }
  return { dataset, config };
};

const getStudentNumber = (student = {}) => student.enrollNumber || student.enrollmentNumber || student.studentId || "-";

/**
 * Collapses each student's attempts at a test to the ONE attempt that test's
 * evaluationRule selects (BEST_ATTEMPT by default, LAST_ATTEMPT when
 * configured) via the shared attempt-evaluation helper — the same rule the
 * on-screen deep-dive and leaderboard use. The old ad-hoc "highest
 * scorePercent" comparisons here made every export a BEST_ATTEMPT report no
 * matter what the admin configured. Loader attempts don't carry the rule, so
 * it is resolved from the scoped test docs.
 */
const selectOfficialAttempts = ({ scope, attempts }) => {
  const evaluationRuleByTestId = new Map(
    (scope?.tests || []).map((test) => [String(test.id), test.evaluationRule])
  );
  return dedupeByEvaluationRule(
    (Array.isArray(attempts) ? attempts : []).map((attempt) => ({
      source: attempt,
      userId: attempt.userId,
      testId: attempt.testId,
      // Score-percent is monotonic in the raw score within one test, so it is
      // a valid BEST_ATTEMPT comparison key.
      score: Number(attempt.scorePercent),
      submittedAt: attempt.submittedAt || attempt.date || null,
      attemptNumber: attempt.attemptNumber,
      evaluationRule: evaluationRuleByTestId.get(String(attempt.testId)),
    })),
    (row) => row.evaluationRule
  ).map((row) => row.source);
};

// Shapes scoped students + attempts into the input computeAtRisk expects. The
// admin and super loaders return the same { scope, students, attempts } shape.
const buildAtRiskStudentInput = ({ scope, students = [], attempts = [] }) => {
  const attemptsByStudent = new Map();
  for (const attempt of attempts) {
    const key = String(attempt.userId);
    if (!attemptsByStudent.has(key)) attemptsByStudent.set(key, []);
    attemptsByStudent.get(key).push(attempt);
  }

  // Resolve each attempt's test evaluationRule so computeAtRisk can collapse
  // retakes to the official attempt (BEST_ATTEMPT / LAST_ATTEMPT).
  const evaluationRuleByTestId = new Map(
    (scope?.tests || []).map((test) => [String(test.id), test.evaluationRule])
  );

  return students.map((student) => {
    const studentAttempts = attemptsByStudent.get(String(student.id)) || [];
    return {
      id: student.id,
      name: student.fullName || "Student",
      rollNo: getStudentNumber(student),
      department: student.department?.name || "-",
      batch: student.batch?.name || "-",
      assignedTests: scope?.testIds?.length || 0,
      violations: studentAttempts.reduce((sum, attempt) => sum + attempt.violations, 0),
      attempts: studentAttempts.map((attempt) => ({
        scorePercent: attempt.scorePercent,
        date: attempt.date,
        testId: attempt.testId,
        evaluationRule: evaluationRuleByTestId.get(String(attempt.testId)),
      })),
    };
  });
};

/** Parses the comma-separated testIds query param of the "results" export. */
const parseExportTestIds = (raw) => {
  const ids = [...new Set(String(raw || "").split(",").map((value) => value.trim()).filter(Boolean))];
  if (ids.length === 0) {
    throw new ApiError(400, "Select at least one test to export results", null, "TEST_IDS_REQUIRED");
  }
  if (ids.length > MAX_REPORT_TESTS) {
    throw new ApiError(422, `Select at most ${MAX_REPORT_TESTS} tests`, null, "TOO_MANY_TESTS");
  }
  return ids;
};

/**
 * Rows for the "results" export from the scoped loaders' { scope, students,
 * attempts } shape: the best attempt per student per test, ordered by test then
 * score (highest first).
 */
const buildTestResultRows = ({ scope, students = [], attempts = [] }) => {
  const testById = new Map((scope?.tests || []).map((test) => [String(test.id), test]));
  const studentById = new Map(students.map((student) => [String(student.id), student]));
  // One official attempt per student per test, chosen by the test's rule.
  const officialAttempts = selectOfficialAttempts({ scope, attempts });

  const testOrder = [...testById.keys()];
  return officialAttempts
    .map((attempt) => {
      const test = testById.get(String(attempt.testId)) || {};
      const student = studentById.get(String(attempt.userId)) || {};
      const scorePercent = Math.round(Number(attempt.scorePercent || 0) * 10) / 10;
      const totalMarks = Number(attempt.totalMarks || 0);
      return {
        testId: String(attempt.testId),
        test: test.title || "Untitled test",
        name: student.fullName || "Student",
        rollNo: getStudentNumber(student),
        department: student.department?.name || "-",
        batch: student.batch?.name || "-",
        scorePercent,
        marks: totalMarks > 0 ? `${Number(attempt.score || 0)}/${totalMarks}` : "",
        result: scorePercent >= PASS_THRESHOLD_PERCENT ? "PASS" : "FAIL",
        violations: attempt.violations || 0,
        submittedAt: attempt.date || null,
      };
    })
    .sort((a, b) => testOrder.indexOf(a.testId) - testOrder.indexOf(b.testId) || b.scorePercent - a.scorePercent);
};

/**
 * One row per eligible student across the selected tests, shaped for the
 * consolidated Excel layout: identity once, then one cell group per test
 * (ordered by test date, then title). Eligible students with no attempt are
 * retained and marked absent so they still appear in the sheet.
 */
const buildConsolidatedStudentRows = ({ scope, students = [], attempts = [] }) => {
  const ordered = [...(scope?.tests || [])].sort((a, b) => {
    const at = new Date(a.startsAt || a.endsAt || 0).getTime() || 0;
    const bt = new Date(b.startsAt || b.endsAt || 0).getTime() || 0;
    return at - bt || String(a.title || "").localeCompare(String(b.title || ""));
  });

  const testById = new Map(ordered.map((test) => [String(test.id), test]));
  // Collapse to official attempt per (student,test) per that test's rule, so
  // the consolidated Excel honours LAST_ATTEMPT/BEST_ATTEMPT as configured.
  const officialByKey = new Map(
    selectOfficialAttempts({ scope, attempts }).map((attempt) => [
      `${String(attempt.userId)}:${String(attempt.testId)}`,
      attempt,
    ])
  );

  return (Array.isArray(students) ? students : []).map((student) => {
    const cells = ordered.map((test) => {
      const attempt = officialByKey.get(`${String(student.id)}:${String(test.id)}`);
      return {
        testId: String(test.id),
        title: test.title || "Untitled test",
        status: attempt ? "scored" : "absent",
        score: attempt ? Number(attempt.score || 0) : null,
        maxMarks: Number(attempt?.totalMarks || test.totalMarks || 0),
        scorePercent: attempt ? Math.round(Number(attempt.scorePercent || 0) * 10) / 10 : null,
        timeTakenSeconds: attempt ? Number(attempt.timeTakenSeconds || attempt.timeSpentSeconds || 0) : null,
        submitStatus: attempt ? String(attempt.status || "SUBMITTED").toUpperCase() : null,
        violations: attempt ? Number(attempt.violations || 0) : 0,
        submittedAt: attempt ? attempt.date || attempt.submittedAt || null : null,
      };
    });

    return {
      studentId: String(student.id),
      name: student.fullName || "Student",
      rollNo: getStudentNumber(student),
      department: student.department?.name || "-",
      batch: student.batch?.name || "-",
      cells,
    };
  });
};

module.exports = {
  parseExportTestIds,
  buildTestResultRows,
  buildConsolidatedStudentRows,
  REPORT_EXPORT_DATASETS,
  resolveExportDatasetConfig,
  buildAtRiskStudentInput,
  EXPORT_TRUNCATION_NOTICE,
  appendTruncationNotice,
};
