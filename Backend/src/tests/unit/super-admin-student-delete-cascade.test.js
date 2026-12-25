const createResponse = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const studentId = "507f1f77bcf86cd799439041";
const collegeId = "507f1f77bcf86cd799439031";

const createDb = () => {
  const tx = {
    submission: {
      findMany: jest.fn(async () => [{ id: "sub-1" }, { id: "sub-2" }]),
      deleteMany: jest.fn(async () => ({ count: 2 })),
    },
    answer: { deleteMany: jest.fn(async () => ({ count: 4 })) },
    violation: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    testSession: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    testInstructionAgreement: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    resourceView: { deleteMany: jest.fn(async () => ({ count: 2 })) },
    resourceDownload: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    student: { delete: jest.fn(async () => ({ id: studentId })) },
  };

  const db = {
    student: {
      findUnique: jest.fn(async () => ({
        id: studentId,
        collegeId,
        enrollNumber: "EN-001",
        fullName: "Asha Rao",
      })),
      delete: jest.fn(async () => ({ id: studentId })),
    },
    studentRefreshToken: {
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    $transaction: jest.fn(async (callback) => callback(tx)),
  };

  return { db, tx };
};

const invoke = async (handler, req) => {
  const res = createResponse();
  const next = jest.fn();

  handler(req, res, next);
  for (let attempt = 0; attempt < 20 && !res.json.mock.calls.length && !next.mock.calls.length; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  expect(next).not.toHaveBeenCalled();
  return res;
};

const mockDependencies = (db) => {
  jest.doMock("../../models", () => ({
    init: jest.fn(async () => ({ dbClient: db })),
  }));
  jest.doMock("../../services/audit.service", () => ({
    createAuditLog: jest.fn(async () => {}),
  }));
  jest.doMock("../../services/refresh-token-cache.service", () => ({
    invalidateRefreshTokenRecord: jest.fn(async () => {}),
  }));
  jest.doMock("../../services/auth-revocation.service", () => ({
    bumpPrincipalTokenVersion: jest.fn(async () => {}),
    invalidatePrincipalAuthCache: jest.fn(async () => {}),
  }));
  jest.doMock("../../config/redis", () => ({
    redisClient: null,
    getRedisQueueConnection: jest.fn(() => null),
  }));
};

describe("SuperAdmin deleteStudentGlobal cascade", () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it("cascades exam records keyed by userId before deleting the student", async () => {
    const { db, tx } = createDb();
    mockDependencies(db);

    const { deleteStudentGlobal } = require("../../controllers/SuperAdmin/students.controller");

    const res = await invoke(deleteStudentGlobal, {
      params: { studentId },
      body: { confirmationText: "DELETE EN-001" },
      superAdmin: { id: "super-admin-1" },
    });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.submission.findMany).toHaveBeenCalledWith({
      where: { userId: studentId },
      select: { id: true },
    });
    expect(tx.answer.deleteMany).toHaveBeenCalledWith({
      where: { submissionId: { in: ["sub-1", "sub-2"] } },
    });
    expect(tx.violation.deleteMany).toHaveBeenCalledWith({
      where: { submissionId: { in: ["sub-1", "sub-2"] } },
    });
    expect(tx.submission.deleteMany).toHaveBeenCalledWith({ where: { userId: studentId } });
    expect(tx.testSession.deleteMany).toHaveBeenCalledWith({ where: { userId: studentId } });
    expect(tx.testInstructionAgreement.deleteMany).toHaveBeenCalledWith({ where: { userId: studentId } });
    expect(tx.resourceView.deleteMany).toHaveBeenCalledWith({ where: { userId: studentId } });
    expect(tx.resourceDownload.deleteMany).toHaveBeenCalledWith({ where: { userId: studentId } });
    expect(tx.student.delete).toHaveBeenCalledWith({ where: { id: studentId } });
    // The raw student delete must no longer run outside the cascade.
    expect(db.student.delete).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ id: studentId });
  });
});
