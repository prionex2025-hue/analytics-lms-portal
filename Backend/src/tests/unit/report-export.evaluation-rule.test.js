const {
  buildTestResultRows,
  buildConsolidatedStudentRows,
  appendTruncationNotice,
  EXPORT_TRUNCATION_NOTICE,
} = require("../../services/report-export-datasets.service");
const { aggregateInstitutionReport } = require("../../services/admin-department-report.service");

/**
 * Audit item 3: exports and the PDF used an ad-hoc "highest scorePercent"
 * comparison, so they always behaved like BEST_ATTEMPT even when the admin
 * configured LAST_ATTEMPT. They now route through the shared
 * dedupeByEvaluationRule helper (the same rule the deep-dive and leaderboard
 * use).
 */
describe("report exports honour the test evaluationRule", () => {
  const lastAttemptTest = { id: "t1", title: "Aptitude A", evaluationRule: "LAST_ATTEMPT", totalMarks: 100 };
  const twoAttempts = [
    { userId: "s1", testId: "t1", scorePercent: 90, score: 90, totalMarks: 100, date: "2026-01-01T00:00:00Z" },
    { userId: "s1", testId: "t1", scorePercent: 40, score: 40, totalMarks: 100, date: "2026-02-01T00:00:00Z" },
  ];

  it("buildTestResultRows picks the LAST_ATTEMPT for a LAST_ATTEMPT test", () => {
    const rows = buildTestResultRows({
      scope: { tests: [lastAttemptTest] },
      students: [{ id: "s1", fullName: "Asha" }],
      attempts: twoAttempts,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].scorePercent).toBe(40);
  });

  it("buildConsolidatedStudentRows picks the LAST_ATTEMPT for a LAST_ATTEMPT test", () => {
    const [student] = buildConsolidatedStudentRows({
      scope: { tests: [lastAttemptTest] },
      students: [{ id: "s1", fullName: "Asha" }],
      attempts: twoAttempts,
    });

    expect(student.cells[0]).toMatchObject({ status: "scored", scorePercent: 40 });
  });

  it("buildTestResultRows still defaults to BEST_ATTEMPT", () => {
    const rows = buildTestResultRows({
      scope: { tests: [{ id: "t1", title: "Aptitude A" }] },
      students: [{ id: "s1", fullName: "Asha" }],
      attempts: twoAttempts,
    });

    expect(rows[0].scorePercent).toBe(90);
  });

  it("aggregateInstitutionReport (PDF) picks the LAST_ATTEMPT for a LAST_ATTEMPT test", () => {
    const submission = (attemptNumber, score, submittedAt) => ({
      id: `sub-${attemptNumber}`,
      testId: "t1",
      userId: "s1",
      attemptNumber,
      score,
      submittedAt,
      status: "SUBMITTED",
      timeSpentSeconds: 600,
      answers: [],
      violations: [],
      user: { id: "s1", fullName: "Asha", departmentId: "d1" },
      test: { ...lastAttemptTest, questions: [], subject: "Aptitude" },
    });

    const report = aggregateInstitutionReport({
      meta: {},
      students: [{ id: "s1", fullName: "Asha", departmentId: "d1" }],
      submissions: [
        submission(1, 90, "2026-01-01T00:00:00Z"),
        submission(2, 25, "2026-02-01T00:00:00Z"),
      ],
      departmentNameById: new Map([["d1", "CSE"]]),
    });

    expect(report.kpis.studentsAppeared).toBe(1);
    expect(report.kpis.averageScore).toBe(25);
    expect(report.kpis.passedCount).toBe(0);
  });
});

describe("export truncation notice", () => {
  const config = { columns: [{ key: "test", label: "Test" }, { key: "score", label: "Score" }] };

  it("appends a visible notice row only when truncated", () => {
    expect(appendTruncationNotice(config, [{ test: "A" }], false)).toEqual([{ test: "A" }]);
    expect(appendTruncationNotice(config, [{ test: "A" }], true)).toEqual([
      { test: "A" },
      { test: EXPORT_TRUNCATION_NOTICE },
    ]);
  });
});
