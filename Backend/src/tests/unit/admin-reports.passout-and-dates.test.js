const models = require("../../models");

jest.mock("../../models", () => ({ init: jest.fn() }));
jest.mock("../../services/report-pdf.service", () => ({ renderHtmlToPdfBuffer: jest.fn() }));
jest.mock("../../utils/admin-test-access", () => ({
  resolveAdminTestScope: jest.fn(async () => ({ collegeId: "college-1", departmentId: null, batchId: null, batchIds: [] })),
  buildAdminTestVisibilityWhere: jest.fn(() => ({ collegeId: "college-1" })),
}));
jest.mock("../../services/submission-batch.service", () => ({
  collectSubmissions: jest.fn(async () => ({ rows: [], truncated: false })),
}));

const { collectSubmissions } = require("../../services/submission-batch.service");
const {
  getPassoutCohorts,
  getReportItemAnalysis,
} = require("../../controllers/Admin/reports.controller");

const invoke = async (handler, req) => {
  let resolveResponse;
  let rejectResponse;
  const responsePromise = new Promise((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      resolveResponse({ statusCode: this.statusCode, payload });
      return this;
    },
  };
  handler(req, res, (error) => {
    if (error) rejectResponse(error);
  });
  return responsePromise;
};

describe("passout report options (D-09)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("derives passout years from PASSOUT students, not only from cohort records", async () => {
    const db = {
      studentPassoutCohort: {
        findMany: jest.fn(async () => [{ id: "cohort-1", passoutYear: 2027 }]),
      },
      student: {
        findMany: jest.fn(async () => [
          { passoutYear: 2025 },
          { passoutYear: 2027 },
          { passoutYear: "2026" },
          { passoutYear: null },
        ]),
      },
    };
    models.init.mockResolvedValue({ dbClient: db });

    const response = await invoke(getPassoutCohorts, { collegeId: "college-1" });

    expect(response.statusCode).toBe(200);
    expect(response.payload.data).toHaveLength(1);
    // Union of cohort years and student years, newest first, no duplicates.
    expect(response.payload.passoutYears).toEqual([2027, 2026, 2025]);
    // The student lookup must constrain to the PASSOUT workspace.
    expect(db.student.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ collegeId: "college-1", studentStatus: "PASSOUT" }),
      })
    );
  });
});

describe("item-analysis date filters (D-16)", () => {
  beforeEach(() => jest.clearAllMocks());

  const buildDb = () => ({
    test: {
      findMany: jest.fn(async () => [{
        id: "test-1",
        title: "Aptitude",
        totalMarks: 10,
        questions: [],
      }]),
    },
    student: { findMany: jest.fn(async () => [{ id: "student-1" }]) },
    answer: { findMany: jest.fn(async () => []) },
  });

  it("applies dateFrom/dateTo to the submission window", async () => {
    models.init.mockResolvedValue({ dbClient: buildDb() });

    await invoke(getReportItemAnalysis, {
      query: { testId: "test-1", dateFrom: "2026-01-01T00:00:00.000Z", dateTo: "2026-02-01T00:00:00.000Z" },
      collegeId: "college-1",
      admin: { id: "admin-1", role: "ADMIN" },
    });

    expect(collectSubmissions).toHaveBeenCalledTimes(1);
    const { where } = collectSubmissions.mock.calls[0][0];
    expect(where.submittedAt).toEqual({
      gte: new Date("2026-01-01T00:00:00.000Z"),
      lte: new Date("2026-02-01T00:00:00.000Z"),
    });
  });

  it("leaves the submission window open when no dates are supplied", async () => {
    models.init.mockResolvedValue({ dbClient: buildDb() });

    await invoke(getReportItemAnalysis, {
      query: { testId: "test-1" },
      collegeId: "college-1",
      admin: { id: "admin-1", role: "ADMIN" },
    });

    const { where } = collectSubmissions.mock.calls[0][0];
    expect(where.submittedAt).toBeUndefined();
  });
});
