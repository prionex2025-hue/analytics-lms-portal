const models = require("../../models");
const { ApiError, asyncHandler } = require("../../utils/http");
const { getSubmissionScorePercent, getTestTotalMarks } = require("../../utils/score");
const { isQuestionCorrect } = require("../../services/test.service");
const { computeItemAnalysis } = require("../../services/item-analysis.service");
const { computeIntegrityAnalytics } = require("../../services/integrity-analysis.service");
const { computeAtRisk } = require("../../services/at-risk.service");
const { collectSubmissions } = require("../../services/submission-batch.service");
const { toCsv, buildFileName } = require("../../services/csv-export.service");
const { buildXlsxBuffer, buildXlsxFileName } = require("../../services/xlsx-export.service");
const {
  buildConsolidatedResultsXlsx,
  buildConsolidatedFileName,
} = require("../../services/consolidated-xlsx-export.service");
const {
  resolveExportDatasetConfig,
  buildAtRiskStudentInput,
  buildTestResultRows,
  buildConsolidatedStudentRows,
  parseExportTestIds,
} = require("../../services/report-export-datasets.service");
const { buildSuperReportTestsPayload } = require("./reports.controller");
const { attachStudentGroups, countViolationsBySubmission, sumQuestionMarksByTest, uniqueIds } = require("../../services/report-lookup.service");
const { buildAdminTestVisibilityWhere, getDepartmentBatchIds } = require("../../utils/admin-test-access");
const {
  REPORTABLE_SUBMISSION_STATUSES,
  buildStudentLifecycleWhere,
  normalizeStudentScope,
  normalizeAcademicStatus,
  normalizePassoutYear,
  normalizeOptionalId,
} = require("../../services/report-scope.service");

// These endpoints mirror the admin advanced-report endpoints but are scoped by
// the college selected in the query (super admins are not bound to one college
// by their token). All heavy statistics come from the same pure compute
// services the admin portal uses, so both portals stay in lockstep.

const SUBMITTED_STATUSES = REPORTABLE_SUBMISSION_STATUSES;

const normalizeId = (value) => {
  const normalized = String(value || "").trim();
  return normalized === "all" ? "" : normalized;
};

const normalizeStudentYear = (value) => {
  if (value == null || value === "") return null;
  const year = Number(value);
  return Number.isInteger(year) && year >= 1 && year <= 4 ? year : null;
};

const toValidDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

const getStudentNumber = (student = {}) => student.enrollNumber || student.enrollmentNumber || student.studentId || "-";
const resolveSubmissionStudentId = (submission = {}) => String(submission.userId || submission.user?.id || "");
const getScorePercent = getSubmissionScorePercent;

const assertActiveCollege = async (db, collegeId) => {
  if (!collegeId) {
    throw new ApiError(400, "Select a college before viewing report analytics");
  }
  const college = await db.college.findUnique({ where: { id: collegeId }, select: { id: true, isActive: true } });
  if (!college || !college.isActive) {
    throw new ApiError(404, "College not found or inactive");
  }
};

// College-scoped equivalent of buildAdminReportScope: resolve the visible tests
// for the selected college / department / batch / test filters.
const resolveSuperTestScope = async ({ db, collegeId, departmentId, batchId, testId, testSelect }) => {
  const batchIds = departmentId ? await getDepartmentBatchIds({ db, collegeId, departmentId }) : [];
  const where = buildAdminTestVisibilityWhere({
    collegeId,
    departmentId: departmentId || null,
    batchId: batchId || null,
    batchIds: batchId ? [batchId] : batchIds,
    testId: testId || null,
  });
  const tests = await db.test.findMany({ where, select: testSelect });
  return {
    tests,
    testIds: tests.map((test) => String(test.id)),
    departmentId: departmentId || null,
    batchId: batchId || null,
    batchIds: batchId ? [batchId] : batchIds,
  };
};

const loadSuperTestAttemptData = async ({ db, collegeId, testId, filters = {} }) => {
  const scope = await resolveSuperTestScope({
    db,
    collegeId,
    testId,
    testSelect: {
      id: true,
      title: true,
      durationMins: true,
      totalMarks: true,
      questions: {
        select: { id: true, order: true, prompt: true, type: true, options: true, correctOption: true, correctOptions: true, correctBoolean: true, correctText: true, marks: true },
      },
    },
  });

  if (!scope.testIds.includes(String(testId))) return { ok: false };
  const test = scope.tests.find((item) => String(item.id) === String(testId));
  if (!test) return { ok: false };

  // Constrain to the report workspace (ACTIVE vs PASSOUT) and other requested
  // student filters before loading submissions. A Current Reports item-analysis
  // must never include passout submissions, and the Library must never include
  // active ones. An empty scope yields an empty result — never an unfiltered one.
  const scopedStudents = await db.student.findMany({
    where: {
      collegeId,
      ...buildStudentLifecycleWhere(filters),
      ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
      ...(filters.year ? { year: filters.year } : {}),
      ...(filters.batchId ? { OR: [{ batchId: filters.batchId }, { batchIds: { in: [filters.batchId] } }] } : {}),
    },
    select: { id: true },
  });
  const scopedStudentIds = scopedStudents.map((student) => String(student.id));

  const { rows: submissions, truncated } = scopedStudentIds.length
    ? await collectSubmissions({
        db,
        where: {
          collegeId,
          testId,
          status: { in: SUBMITTED_STATUSES },
          userId: { in: scopedStudentIds },
          // Item analysis / integrity exports must honour the date window too.
          ...(filters.dateFrom || filters.dateTo
            ? {
                submittedAt: {
                  ...(filters.dateFrom ? { gte: new Date(filters.dateFrom) } : {}),
                  ...(filters.dateTo ? { lte: new Date(filters.dateTo) } : {}),
                },
              }
            : {}),
        },
      })
    : { rows: [], truncated: false };
  // One student lookup for all submissions (was one query per submission).
  const userIds = uniqueIds(submissions.map((submission) => submission.userId));
  const userRows = userIds.length
    ? await db.student.findMany({
        where: { id: { in: userIds } },
        select: { id: true, fullName: true, studentId: true, enrollNumber: true, enrollmentNumber: true },
      })
    : [];
  const users = new Map(userRows.map((user) => [String(user.id), user]));
  submissions.forEach((submission) => {
    submission.user = users.get(String(submission.userId)) || null;
  });

  const totalMarks = getTestTotalMarks(test);
  const attempts = submissions.map((submission) => ({
    id: submission.id,
    userId: resolveSubmissionStudentId(submission),
    studentName: submission.user?.fullName || "Student",
    startedAt: submission.startedAt,
    scorePercent: getScorePercent({ score: submission.score, accuracy: submission.accuracy, test: { totalMarks } }),
  }));

  return { ok: true, test, submissions, attempts, truncated };
};

// onlyTestIds narrows the scope to a selection (the multi-test "results" export).
const loadSuperScopedAttempts = async ({ db, collegeId, filters, onlyTestIds = null }) => {
  const scope = await resolveSuperTestScope({
    db,
    collegeId,
    departmentId: filters.departmentId,
    batchId: filters.batchId,
    testSelect: { id: true, title: true, subject: true, totalMarks: true, startsAt: true, endsAt: true },
  });

  if (Array.isArray(onlyTestIds) && onlyTestIds.length > 0) {
    const wanted = new Set(onlyTestIds.map(String));
    scope.tests = scope.tests.filter((test) => wanted.has(String(test.id)));
    scope.testIds = scope.testIds.filter((id) => wanted.has(String(id)));
  }
  if (scope.testIds.length === 0) return { ok: false };

  const studentWhere = {
    collegeId,
    ...buildStudentLifecycleWhere(filters),
    ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    ...(filters.year ? { year: filters.year } : {}),
    ...(scope.batchId ? { OR: [{ batchId: scope.batchId }, { batchIds: { in: [scope.batchId] } }] } : {}),
  };

  const [students, questionMarks] = await Promise.all([
    db.student
      .findMany({
        where: studentWhere,
        select: {
          id: true,
          fullName: true,
          studentId: true,
          enrollNumber: true,
          enrollmentNumber: true,
          departmentId: true,
          batchId: true,
          batchIds: true,
        },
      })
      .then((rows) => attachStudentGroups(db, rows)),
    sumQuestionMarksByTest(scope.testIds),
  ]);
  const studentIds = students.map((student) => String(student.id));

  const { rows: submissions, truncated } = studentIds.length
    ? await collectSubmissions({
        db,
        where: {
          collegeId,
          status: { in: SUBMITTED_STATUSES },
          testId: { in: scope.testIds },
          userId: { in: studentIds },
          ...(filters.dateFrom || filters.dateTo
            ? {
                submittedAt: {
                  ...(filters.dateFrom ? { gte: new Date(filters.dateFrom) } : {}),
                  ...(filters.dateTo ? { lte: new Date(filters.dateTo) } : {}),
                },
              }
            : {}),
        },
        select: {
          id: true,
          userId: true,
          testId: true,
          score: true,
          accuracy: true,
          status: true,
          timeSpentSeconds: true,
          submittedAt: true,
          createdAt: true,
        },
      })
    : { rows: [], truncated: false };
  const violationCounts = await countViolationsBySubmission(submissions.map((submission) => submission.id));

  const testTotals = new Map(scope.tests.map((test) => [
    String(test.id),
    getTestTotalMarks({ totalMarks: test.totalMarks, questions: [{ marks: questionMarks.get(String(test.id)) || 0 }] }),
  ]));
  const attempts = submissions.map((submission) => ({
    ...submission,
    scorePercent: getScorePercent({
      score: submission.score,
      accuracy: submission.accuracy,
      test: { totalMarks: testTotals.get(String(submission.testId)) },
    }),
    totalMarks: testTotals.get(String(submission.testId)) || 0,
    date: submission.submittedAt || submission.createdAt,
    violations: violationCounts.get(String(submission.id)) || 0,
  }));

  return { ok: true, scope, students, attempts, truncated };
};

const resolveSuperFilters = (query = {}, req = {}) => {
  const validDateFrom = toValidDate(query.dateFrom);
  const validDateTo = toValidDate(query.dateTo);
  return {
    departmentId: normalizeId(query.departmentId) || undefined,
    batchId: normalizeId(query.batchId) || undefined,
    year: normalizeStudentYear(query.year) || undefined,
    studentScope: req.reportWorkspace ? req.reportWorkspace : normalizeStudentScope(query.studentScope),
    academicStatus: req.reportWorkspace ? req.reportWorkspace : normalizeAcademicStatus(query.academicStatus) || undefined,
    passoutYear: normalizePassoutYear(query.passoutYear) || undefined,
    passoutCohortId: normalizeOptionalId(query.passoutCohortId) || undefined,
    dateFrom: validDateFrom ? validDateFrom.toISOString() : undefined,
    dateTo: validDateTo ? validDateTo.toISOString() : undefined,
  };
};

// Item analysis for one test in the selected college. Shared by the JSON
// endpoint and the item-analysis export so the two can never diverge.
const computeSuperItemAnalysis = async ({ db, collegeId, testId, filters = {} }) => {
  const data = await loadSuperTestAttemptData({ db, collegeId, testId, filters });
  if (!data.ok) return { ok: false };

  const { test, submissions, attempts } = data;
  const questions = Array.isArray(test.questions) ? test.questions : [];
  const questionById = new Map(questions.map((question) => [String(question.id), question]));

  const answerRows = submissions.length
    ? await db.answer.findMany({
        where: { submissionId: { in: submissions.map((submission) => submission.id) } },
        select: {
          submissionId: true,
          questionId: true,
          selectedOption: true,
          selectedOptions: true,
          selectedBoolean: true,
          selectedText: true,
          answerBoolean: true,
          answerText: true,
          isCorrect: true,
          markedForReview: true,
          timeSpentSeconds: true,
        },
      })
    : [];

  const answers = answerRows.map((answer) => {
    const question = questionById.get(String(answer.questionId));
    const resolved = typeof answer.isCorrect === "boolean"
      ? answer.isCorrect
      : question
        ? Boolean(isQuestionCorrect(question, answer))
        : false;
    return { ...answer, isCorrect: resolved };
  });

  const { items, summary } = computeItemAnalysis({ questions, submissions: attempts, answers });
  return { ok: true, test, items, summary, attempts, truncated: Boolean(data.truncated) };
};

const getSuperReportItemAnalysis = asyncHandler(async (req, res) => {
  const m = await models.init();
  const db = m.dbClient;
  const collegeId = normalizeId(req.query.collegeId);
  const testId = normalizeId(req.query.testId);
  await assertActiveCollege(db, collegeId);
  if (!testId) {
    throw new ApiError(400, "testId is required for item analysis", null, "TEST_ID_REQUIRED");
  }

  const result = await computeSuperItemAnalysis({ db, collegeId, testId, filters: resolveSuperFilters(req.query || {}, req) });
  if (!result.ok) {
    return res.status(200).json({ items: [], summary: { totalQuestions: 0, analysedQuestions: 0, flaggedQuestions: 0 }, test: null });
  }

  const { test, items, summary, attempts, truncated } = result;
  res.status(200).json({
    test: { id: test.id, title: test.title, totalMarks: getTestTotalMarks(test) },
    summary: { ...summary, attempts: attempts.length, truncated },
    items,
  });
});

const getSuperReportIntegrity = asyncHandler(async (req, res) => {
  const m = await models.init();
  const db = m.dbClient;
  const collegeId = normalizeId(req.query.collegeId);
  const testId = normalizeId(req.query.testId);
  await assertActiveCollege(db, collegeId);
  if (!testId) {
    throw new ApiError(400, "testId is required for integrity analytics", null, "TEST_ID_REQUIRED");
  }

  const data = await loadSuperTestAttemptData({ db, collegeId, testId, filters: resolveSuperFilters(req.query || {}, req) });
  if (!data.ok) {
    return res.status(200).json({
      summary: { totalViolations: 0, attempts: 0, flaggedAttempts: 0, cleanAttempts: 0, flaggedRate: 0, repeatOffenders: 0 },
      byType: [],
      timeline: [],
      repeatOffenders: [],
      scoreByViolationBand: [],
      test: null,
    });
  }

  const { test, submissions, attempts } = data;
  const violations = submissions.length
    ? await db.violation.findMany({
        where: { submissionId: { in: submissions.map((submission) => submission.id) } },
        select: { id: true, submissionId: true, userId: true, type: true, timestamp: true, createdAt: true },
      })
    : [];

  const analytics = computeIntegrityAnalytics({
    violations,
    submissions: attempts,
    durationMins: Number(test.durationMins || 60),
    bucketMinutes: 5,
  });

  res.status(200).json({
    test: { id: test.id, title: test.title, durationMins: Number(test.durationMins || 0) },
    ...analytics,
    truncated: Boolean(data.truncated),
  });
});

const getSuperReportAtRisk = asyncHandler(async (req, res) => {
  const m = await models.init();
  const db = m.dbClient;
  const collegeId = normalizeId(req.query.collegeId);
  await assertActiveCollege(db, collegeId);
  const filters = resolveSuperFilters(req.query || {}, req);

  const data = await loadSuperScopedAttempts({ db, collegeId, filters });
  if (!data.ok) {
    return res.status(200).json({ students: [], summary: { assessed: 0, atRisk: 0, critical: 0, high: 0, moderate: 0 } });
  }

  const { scope, students, attempts } = data;
  const assignedTests = scope.testIds.length;

  const attemptsByStudent = new Map();
  for (const attempt of attempts) {
    const key = String(attempt.userId);
    if (!attemptsByStudent.has(key)) attemptsByStudent.set(key, []);
    attemptsByStudent.get(key).push(attempt);
  }

  const payload = students.map((student) => {
    const studentAttempts = attemptsByStudent.get(String(student.id)) || [];
    return {
      id: student.id,
      name: student.fullName || "Student",
      rollNo: getStudentNumber(student),
      department: student.department?.name || "-",
      batch: student.batch?.name || "-",
      assignedTests,
      violations: studentAttempts.reduce((sum, attempt) => sum + attempt.violations, 0),
      attempts: studentAttempts.map((attempt) => ({ scorePercent: attempt.scorePercent, date: attempt.date })),
    };
  });

  res.status(200).json({ ...computeAtRisk({ students: payload }), truncated: Boolean(data.truncated) });
});

/**
 * Assembles super-admin export rows for a dataset, scoped by the selected college.
 * Reuses the same loaders as the JSON endpoints (so an export can never show data
 * the super admin cannot see in the UI) and the column definitions shared with the
 * admin export (so both portals produce identical spreadsheets).
 */
const buildSuperExportDataset = async (req, format = "csv") => {
  const m = await models.init();
  const db = m.dbClient;
  const collegeId = normalizeId(req.query.collegeId);
  await assertActiveCollege(db, collegeId);
  const { dataset, config } = resolveExportDatasetConfig(req.query.dataset);
  const filters = resolveSuperFilters(req.query || {}, req);
  let rows = [];

  if (dataset === "at-risk") {
    const data = await loadSuperScopedAttempts({ db, collegeId, filters });
    if (data.ok) {
      rows = computeAtRisk({ students: buildAtRiskStudentInput(data) }).students;
    }
  } else if (dataset === "item-analysis") {
    const testId = normalizeId(req.query.testId);
    if (!testId) {
      throw new ApiError(400, "testId is required to export item analysis", null, "TEST_ID_REQUIRED");
    }
    const result = await computeSuperItemAnalysis({ db, collegeId, testId, filters });
    rows = result.ok ? result.items : [];
  } else if (dataset === "results") {
    const testIds = parseExportTestIds(req.query.testIds);
    const data = await loadSuperScopedAttempts({ db, collegeId, filters, onlyTestIds: testIds });
    if (data.ok && data.scope?.testIds?.length > 1 && format !== "xlsx") {
      // A multi-test selection is a consolidated report: Excel only. A CSV of
      // one row per student per test stops being readable at this width.
      throw new ApiError(
        422,
        "Multiple tests can only be exported as a consolidated Excel (.xlsx) report.",
        { selectedTestCount: data.scope.testIds.length, allowedFormat: "xlsx" },
        "MULTI_TEST_CSV_UNSUPPORTED"
      );
    }
    if (data.ok && format === "xlsx") {
      // The Excel export always follows the consolidated reference layout:
      // identity columns once, one four-column group per selected test.
      const college = await db.college.findUnique({
        where: { id: collegeId },
        select: { name: true, code: true },
      });
      const scopeLabel = [college?.name, college?.code].filter(Boolean).join(" - ");
      return {
        config,
        rows: [],
        consolidated: {
          titleReportLine: scopeLabel ? `${scopeLabel} - Consolidated Test Report` : "Consolidated Test Report",
          students: buildConsolidatedStudentRows(data),
          tests: [...(data.scope.tests || [])].sort((a, b) => {
            const at = new Date(a.startsAt || a.endsAt || 0).getTime() || 0;
            const bt = new Date(b.startsAt || b.endsAt || 0).getTime() || 0;
            return at - bt || String(a.title || "").localeCompare(String(b.title || ""));
          }),
        },
      };
    }
    rows = data.ok ? buildTestResultRows(data) : [];
  } else if (dataset === "tests") {
    const payload = await buildSuperReportTestsPayload({ ...req, query: { ...req.query, page: 1 } }, { all: true });
    rows = Array.isArray(payload?.data) ? payload.data : [];
  }

  return { config, rows };
};

const exportSuperReportCsv = asyncHandler(async (req, res) => {
  const { config, rows } = await buildSuperExportDataset(req, "csv");
  const csv = toCsv(config.columns, rows);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${buildFileName(config.prefix)}"`);
  res.status(200).send(csv);
});

const exportSuperReportXlsx = asyncHandler(async (req, res) => {
  const { config, rows, consolidated } = await buildSuperExportDataset(req, "xlsx");
  if (consolidated) {
    const buffer = await buildConsolidatedResultsXlsx({
      titleReportLine: consolidated.titleReportLine || "Consolidated Test Report",
      tests: consolidated.tests,
      students: consolidated.students,
    });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${buildConsolidatedFileName("consolidated-test-results")}"`);
    res.status(200).send(Buffer.from(buffer));
    return;
  }
  const buffer = await buildXlsxBuffer({ sheetName: config.prefix, columns: config.columns, rows });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${buildXlsxFileName(config.prefix)}"`);
  res.status(200).send(Buffer.from(buffer));
});

module.exports = {
  exportSuperReportCsv,
  exportSuperReportXlsx,
  getSuperReportItemAnalysis,
  getSuperReportIntegrity,
  getSuperReportAtRisk,
};
