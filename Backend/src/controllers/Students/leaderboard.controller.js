const mongoose = require("mongoose");
const models = require("../../models");
const { redisClient, isRedisAvailable } = require("../../config/redis");
const { asyncHandler } = require("../../utils/http");
const { getPagination } = require("../../utils/pagination");
const { toObjectIdIfValid } = require("../../utils/analytics-aggregation");
const { REPORTABLE_SUBMISSION_STATUSES } = require("../../services/report-scope.service");
const { evaluationDedupeStages } = require("../../services/attempt-evaluation.service");

const normalizeIdList = (values = []) =>
  [...new Set(values.filter(Boolean).map((value) => String(value)))];
const getStudentNumber = (student = {}) => student.enrollNumber || student.enrollmentNumber || student.studentId || "-";

// Ids are stored as ObjectIds in Mongo but the API layer passes them around as
// strings; match both encodings so the pipeline is agnostic of either.
const idEquals = (value) => {
  const objectId = toObjectIdIfValid(value);
  return objectId instanceof mongoose.Types.ObjectId ? { $in: [objectId, value] } : objectId;
};
const idIn = (values = []) => {
  const expanded = [];
  for (const value of values) {
    const objectId = toObjectIdIfValid(value);
    expanded.push(objectId);
    if (String(objectId) !== String(value)) expanded.push(value);
  }
  return { $in: expanded };
};

// DB-side twin of utils/score.js getSubmissionScorePercent() over the joined
// `testDoc`: score / test.totalMarks when the test declares one, else accuracy,
// else the raw score — clamped to [0, 100] and rounded to 2 decimals.
const scorePercentExpression = {
  $round: [
    {
      $min: [
        100,
        {
          $max: [
            0,
            {
              $let: {
                vars: {
                  score: { $convert: { input: "$score", to: "double", onError: 0, onNull: 0 } },
                  totalMarks: { $convert: { input: "$testDoc.totalMarks", to: "double", onError: 0, onNull: 0 } },
                  accuracy: { $convert: { input: "$accuracy", to: "double", onError: false, onNull: false } },
                },
                in: {
                  $cond: [
                    { $gt: ["$$totalMarks", 0] },
                    { $multiply: [{ $divide: ["$$score", "$$totalMarks"] }, 100] },
                    { $cond: [{ $eq: ["$$accuracy", false] }, "$$score", "$$accuracy"] },
                  ],
                },
              },
            },
          ],
        },
      ],
    },
    2,
  ],
};

const getLeaderboard = asyncHandler(async (req, res) => {
  const m = await models.init();
  const db = m.dbClient;
  const view = String(req.query.view || "overall").trim().toLowerCase();
  const testId = String(req.query.testId || req.query.test_id || "").trim();
  const collegeId = req.user.collegeId;
  const departmentId = req.user.departmentId;
  const userBatchIds = normalizeIdList(req.user.batchIds || []);
  const requestedBatchId = req.query.batchId ? String(req.query.batchId).trim() : "";
  const batchId = requestedBatchId && userBatchIds.includes(requestedBatchId)
    ? requestedBatchId
    : (userBatchIds.length > 0 ? userBatchIds[0] : req.user.batchId);
  const { page, limit, skip } = getPagination(req.query, { defaultLimit: 50, maxLimit: 100 });

  if (view === "per_test" && !testId) {
    return res.status(200).json({
      data: [],
      pagination: {
        page,
        limit,
        total: 0,
        totalPages: 0,
      },
    });
  }

  let scopedView = view;
  let scopedDepartmentId = departmentId || null;
  let scopedBatchIds = normalizeIdList(batchId ? [batchId] : []);

  if (testId) {
    const test = await db.test.findUnique({
      where: { id: testId },
      include: {
        batchAssignments: {
          select: { batchId: true },
        },
      },
    });

    if (!test || String(test.collegeId || "") !== String(collegeId || "")) {
      return res.status(200).json({
        data: [],
        pagination: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      });
    }

    const assignmentMethod = String(test.assignmentMethod || "").trim().toLowerCase();
    const testBatchIds = normalizeIdList([
      test.batchId,
      ...(Array.isArray(test.batchAssignments)
        ? test.batchAssignments.map((item) => item?.batchId)
        : []),
    ]);
    const testDepartmentIds = normalizeIdList([
      test.departmentId,
      ...(Array.isArray(test.assignedTo) ? test.assignedTo : []),
    ]);

    const shouldScopeByBatch = assignmentMethod === "batch_wise"
      || (!assignmentMethod && testBatchIds.length > 0);
    const shouldScopeByDepartment = assignmentMethod === "department_wise"
      || (!assignmentMethod && testDepartmentIds.length > 0);

    if (shouldScopeByBatch) {
      scopedView = "batch_wise";
      scopedBatchIds = testBatchIds.length > 0
        ? userBatchIds.filter((id) => testBatchIds.includes(id))
        : userBatchIds;
      if (scopedBatchIds.length === 0) {
        return res.status(200).json({
          data: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 0,
          },
        });
      }
    } else if (shouldScopeByDepartment) {
      scopedView = "department_wise";
      scopedDepartmentId = req.user?.departmentId || departmentId || null;
      if (!scopedDepartmentId || (testDepartmentIds.length > 0 && !testDepartmentIds.includes(String(scopedDepartmentId)))) {
        return res.status(200).json({
          data: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 0,
          },
        });
      }
    } else {
      scopedView = "overall";
      scopedDepartmentId = departmentId || null;
      scopedBatchIds = normalizeIdList(batchId ? [batchId] : []);
    }
  }

  const cacheKey = `leaderboard:${scopedView}:${collegeId}:${scopedDepartmentId || "all"}:${(scopedBatchIds.join("-") || "all")}:${testId || "all"}:${page}:${limit}`;
  if (isRedisAvailable()) {
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      return res.status(200).json(JSON.parse(cached));
    }
  }

  const userWhere = { collegeId };
  if (scopedView === "department_wise") {
    if (!scopedDepartmentId) {
      return res.status(200).json({
        data: [],
        pagination: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      });
    }
    userWhere.departmentId = scopedDepartmentId;
  }
  if (scopedView === "batch_wise") {
    if (!scopedBatchIds.length) {
      return res.status(200).json({
        data: [],
        pagination: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      });
    }
    userWhere.batchIds = { in: scopedBatchIds };
  }

  // Ranking, attempt-collapse and pagination are pushed into MongoDB (same
  // house style as report-analytics-aggregation.service.js): the previous code
  // hydrated EVERY reportable submission for the scope into Node and sorted it
  // in memory. The pipeline only materialises the requested page plus the
  // deduplicated count.
  const match = { status: { $in: REPORTABLE_SUBMISSION_STATUSES } };
  if (testId) match.testId = idEquals(testId);

  const userMatch = { "userDoc.collegeId": idEquals(userWhere.collegeId) };
  if (userWhere.departmentId) {
    userMatch["userDoc.departmentId"] = idEquals(userWhere.departmentId);
  }
  if (userWhere.batchIds?.in) {
    userMatch["userDoc.batchIds"] = idIn(userWhere.batchIds.in);
  }

  const mongoDb = mongoose.connection.db;
  const pipeline = [
    { $match: match },
    { $lookup: { from: "student", localField: "userId", foreignField: "_id", as: "userDocs" } },
    { $lookup: { from: "test", localField: "testId", foreignField: "_id", as: "testDocs" } },
    // A submission counts only when both joins resolve — the previous
    // in-memory path dropped rows with a missing user/test the same way.
    { $match: { "userDocs.0": { $exists: true }, "testDocs.0": { $exists: true } } },
    { $addFields: { userDoc: { $first: "$userDocs" }, testDoc: { $first: "$testDocs" } } },
    { $project: { userDocs: 0, testDocs: 0 } },
    { $match: { ...userMatch, "testDoc.collegeId": idEquals(collegeId) } },
    { $addFields: { timeSpentSeconds: { $ifNull: ["$timeSpentSeconds", 0] }, scorePercent: scorePercentExpression } },
    // Collapse multiple attempts to one official row per (student, test) using
    // the test's recorded evaluationRule (BEST_ATTEMPT / LAST_ATTEMPT), the DB
    // side twin of dedupeByEvaluationRule(). Without this a student who is
    // allowed several attempts appears once per attempt.
    ...evaluationDedupeStages({ ruleField: "$testDoc.evaluationRule" }),
    { $sort: { scorePercent: -1, timeSpentSeconds: 1, submittedAt: -1, _id: -1 } },
    {
      $facet: {
        stats: [{ $count: "total" }],
        rows: [{ $skip: skip }, { $limit: limit }],
      },
    },
  ];

  const [facet] = await mongoDb.collection("submission").aggregate(pipeline, { allowDiskUse: true }).toArray();
  const pagedRows = (facet && Array.isArray(facet.rows) ? facet.rows : []);
  const total = Number((facet && facet.stats && facet.stats[0]?.total) || 0);

  const payload = {
    data: pagedRows.map((row, index) => ({
      rank: (page - 1) * limit + index + 1,
      id: String(row._id),
      userId: String(row.userId),
      studentName: row.userDoc?.fullName,
      studentId: getStudentNumber(row.userDoc || {}),
      testId: String(row.testDoc?._id),
      testName: row.testDoc?.title,
      subject: row.testDoc?.subject,
      score: row.scorePercent,
      rawScore: Number(row.score || 0),
      totalMarks: Number(row.testDoc?.totalMarks || 0),
      percentage: row.scorePercent,
      accuracy: row.scorePercent,
      timeTakenSeconds: row.timeSpentSeconds,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };

  if (isRedisAvailable()) {
    await redisClient.set(cacheKey, JSON.stringify(payload), "EX", 120);
  }

  res.status(200).json(payload);
});

module.exports = { getLeaderboard };
