const mongoose = require("mongoose");
const models = require("../../models");
const { getLeaderboard } = require("../../controllers/Students/leaderboard.controller");

jest.mock("../../models", () => ({
  init: jest.fn(),
}));

jest.mock("../../config/redis", () => ({
  isRedisAvailable: jest.fn(() => false),
  redisClient: {
    get: jest.fn(),
    set: jest.fn(),
  },
}));

const invoke = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      status: jest.fn(function status() {
        return this;
      }),
      json: jest.fn((payload) => resolve({ res, payload })),
    };

    handler(req, res, (error) => {
      if (error) {
        reject(error);
      }
    });
  });

const buildRequest = (query = {}) => ({
  query,
  user: {
    id: "student-high",
    collegeId: "college-1",
    departmentId: "dept-1",
    batchIds: ["batch-1"],
  },
});

describe("student leaderboard controller", () => {
  let originalDb;

  beforeEach(() => {
    jest.clearAllMocks();
    originalDb = mongoose.connection.db;
  });

  afterEach(() => {
    mongoose.connection.db = originalDb;
  });

  it("ranks and paginates database-side instead of hydrating every submission", async () => {
    // The aggregation returns the already-ranked, already-sliced page the
    // pipeline produces: rank 1 is the older-but-higher-scoring attempt.
    const row = {
      _id: "submission-high",
      userId: "student-high",
      testId: "test-2",
      score: 45,
      accuracy: 90,
      timeSpentSeconds: 120,
      scorePercent: 90,
      userDoc: { _id: "student-high", fullName: "Older High", studentId: "S-HIGH" },
      testDoc: { _id: "test-2", title: "Coding", subject: "CS", totalMarks: 50, evaluationRule: null },
    };
    const aggregate = jest.fn(() => ({
      toArray: async () => [{ stats: [{ total: 2 }], rows: [row] }],
    }));
    mongoose.connection.db = {
      collection: jest.fn(() => ({ aggregate })),
    };
    models.init.mockResolvedValue({ dbClient: {} });

    const { res, payload } = await invoke(getLeaderboard, buildRequest({ page: "1", limit: "1" }));

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mongoose.connection.db.collection).toHaveBeenCalledWith("submission");
    expect(aggregate).toHaveBeenCalledTimes(1);

    // Pagination must be pushed into Mongo ($skip/$limit inside $facet) — the
    // old path called findMany with no take and sorted/paginated in memory.
    const [[pipeline]] = aggregate.mock.calls;
    expect(pipeline).toEqual(expect.arrayContaining([
      expect.objectContaining({
        $facet: expect.objectContaining({
          rows: [{ $skip: 0 }, { $limit: 1 }],
        }),
      }),
    ]));
    // Attempts are collapsed per (student, test) by the evaluation rule in the
    // DB, not in Node.
    expect(pipeline).toEqual(expect.arrayContaining([
      expect.objectContaining({
        $group: expect.objectContaining({
          attempts: { $push: "$$ROOT" },
        }),
      }),
    ]));

    expect(payload.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
    });
    expect(payload.data).toEqual([
      expect.objectContaining({
        rank: 1,
        id: "submission-high",
        userId: "student-high",
        studentName: "Older High",
        studentId: "S-HIGH",
        testId: "test-2",
        testName: "Coding",
        subject: "CS",
        score: 90,
        rawScore: 45,
        totalMarks: 50,
        percentage: 90,
        accuracy: 90,
        timeTakenSeconds: 120,
      }),
    ]);
  });

  it("returns an empty page when the aggregation yields no facet", async () => {
    const aggregate = jest.fn(() => ({ toArray: async () => [] }));
    mongoose.connection.db = {
      collection: jest.fn(() => ({ aggregate })),
    };
    models.init.mockResolvedValue({ dbClient: {} });

    const { res, payload } = await invoke(getLeaderboard, buildRequest());

    expect(res.status).toHaveBeenCalledWith(200);
    expect(payload).toEqual({
      data: [],
      pagination: {
        page: 1,
        limit: 50,
        total: 0,
        totalPages: 0,
      },
    });
  });
});
