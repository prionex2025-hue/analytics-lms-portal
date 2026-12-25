const models = require("../../models");
const { deleteBatch } = require("../../controllers/Admin/batches.controller");
const { createAuditLog } = require("../../services/audit.service");
const { invalidatePrincipalAuthCache } = require("../../services/auth-revocation.service");

jest.mock("../../models", () => ({
  init: jest.fn(),
}));

jest.mock("../../services/audit.service", () => ({
  createAuditLog: jest.fn(async () => {}),
}));

jest.mock("../../services/auth-revocation.service", () => ({
  invalidatePrincipalAuthCache: jest.fn(async () => {}),
  bumpPrincipalTokenVersion: jest.fn(async () => {}),
}));

const collegeId = "507f1f77bcf86cd799439031";
const batchId = "507f1f77bcf86cd799439061";
const otherBatchId = "507f1f77bcf86cd799439062";

const createDb = () => {
  const tx = {
    testBatch: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    test: { updateMany: jest.fn(async () => ({ count: 0 })) },
    student: {
      updateMany: jest.fn(async () => ({ count: 1 })),
      findMany: jest.fn(async () => [
        { id: "stu-1", batchId, batchIds: [batchId, otherBatchId] },
        { id: "stu-2", batchId: otherBatchId, batchIds: [batchId] },
      ]),
      update: jest.fn(async ({ data }) => data),
    },
    batch: { delete: jest.fn(async () => ({ id: batchId })) },
  };

  const db = {
    batch: {
      findFirst: jest.fn(async () => ({
        id: batchId,
        collegeId,
        departmentId: "dept-1",
        _count: { testAssignments: 1, tests: 0, students: 2 },
      })),
    },
    $transaction: jest.fn(async (callback) => callback(tx)),
  };

  return { db, tx };
};

const invoke = async (handler, req) => {
  let resolveResponse;
  let rejectResponse;
  const responsePromise = new Promise((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });
  const res = {
    status: jest.fn(function status() {
      return this;
    }),
    json: jest.fn((payload) => {
      resolveResponse(payload);
    }),
  };

  handler(req, res, (error) => {
    if (error) {
      rejectResponse(error);
    }
  });
  await responsePromise;

  return res;
};

describe("Admin deleteBatch dual-membership purge", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("pulls the deleted batch out of every student's batchIds array", async () => {
    const { db, tx } = createDb();
    models.init.mockResolvedValue({ dbClient: db });

    const res = await invoke(deleteBatch, {
      params: { batchId },
      collegeId,
      admin: { id: "admin-1", role: "COLLEGE_ADMIN" },
    });

    expect(tx.student.findMany).toHaveBeenCalledWith({
      where: { collegeId, batchIds: { in: [batchId] } },
      select: { id: true, batchId: true, batchIds: true },
    });

    // stu-1's scalar batchId was the deleted batch -> falls back to the
    // remaining array membership.
    expect(tx.student.update).toHaveBeenCalledWith({
      where: { id: "stu-1" },
      data: { batchIds: [otherBatchId], batchId: otherBatchId },
    });
    // stu-2's scalar batchId points elsewhere -> only the array is cleaned.
    expect(tx.student.update).toHaveBeenCalledWith({
      where: { id: "stu-2" },
      data: { batchIds: [], batchId: otherBatchId },
    });

    expect(tx.batch.delete).toHaveBeenCalledWith({ where: { id: batchId } });
    expect(invalidatePrincipalAuthCache).toHaveBeenCalledWith("student", "stu-1");
    expect(invalidatePrincipalAuthCache).toHaveBeenCalledWith("student", "stu-2");

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: "Batch deleted",
      detachedBatchArrayMembers: 2,
    }));
    expect(createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      afterState: expect.objectContaining({ detachedBatchArrayMembers: 2 }),
    }));
  });
});
