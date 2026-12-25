const models = require("../../models");
const { deleteTest } = require("../../controllers/Admin/tests.controller");
const { createAuditLog } = require("../../services/audit.service");

jest.mock("../../models", () => ({
  init: jest.fn(),
}));

jest.mock("../../services/audit.service", () => ({
  createAuditLog: jest.fn(async () => {}),
}));

jest.mock("../../services/test-cache.service", () => ({
  invalidateTestCache: jest.fn(async () => {}),
}));

jest.mock("../../realtime/socket", () => ({
  emitToCollege: jest.fn(),
  emitToTestRoom: jest.fn(),
}));

const collegeId = "507f1f77bcf86cd799439031";
const testId = "507f1f77bcf86cd799439033";

const draftTest = {
  id: testId,
  collegeId,
  title: "Draft physics",
  status: "DRAFT",
  isPublished: false,
  createdByAdmin: { id: "admin-1", role: "ADMIN" },
};

const createDb = () => {
  const tx = {
    submission: {
      findMany: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    answer: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    violation: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    testSession: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    testInstructionAgreement: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    question: { deleteMany: jest.fn(async () => ({ count: 3 })) },
    testBatch: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    test: { delete: jest.fn(async () => draftTest) },
  };

  return {
    tx,
    db: {
      test: {
        findFirst: jest.fn(async () => draftTest),
        delete: jest.fn(),
      },
      submission: { count: jest.fn(async () => 0) },
      $transaction: jest.fn(async (callback) => callback(tx)),
    },
  };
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

describe("Admin deleteTest cascade", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("deletes dependent question/testBatch/session/agreement rows in the same transaction as the test", async () => {
    const { db, tx } = createDb();
    models.init.mockResolvedValue({ dbClient: db });

    const res = await invoke(deleteTest, {
      params: { testId },
      collegeId,
      admin: { id: "admin-1", role: "ADMIN" },
    });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.question.deleteMany).toHaveBeenCalledWith({ where: { testId } });
    expect(tx.testBatch.deleteMany).toHaveBeenCalledWith({ where: { testId } });
    expect(tx.testSession.deleteMany).toHaveBeenCalledWith({ where: { testId } });
    expect(tx.testInstructionAgreement.deleteMany).toHaveBeenCalledWith({ where: { testId } });
    expect(tx.test.delete).toHaveBeenCalledWith({ where: { id: testId } });
    // The raw test delete must no longer bypass the cascade.
    expect(db.test.delete).not.toHaveBeenCalled();
    expect(createAuditLog).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ message: "Test deleted" });
  });
});
