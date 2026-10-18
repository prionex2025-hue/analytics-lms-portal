jest.mock("../../models", () => ({ init: jest.fn() }));
jest.mock("../../services/redis-lock.service", () => ({ withRedisLock: jest.fn(({ task }) => task({ lockAcquired: false })) }));
jest.mock("../../services/audit.service", () => ({ createAuditLog: jest.fn() }));

const {
  approvePassoutJob,
  rejectPassoutJob,
  recoverStuckPassoutJobs,
  archiveBatchIfSafe,
  JOB_STATUS,
} = require("../../services/passout.service");

// `schedulePassoutJob` fires the processor on the next tick. In these tests we
// capture the scheduled callback instead of running it, so the assertions stay
// deterministic and nothing leaks past the test.
const captureSetImmediate = () => {
  const scheduled = [];
  jest.spyOn(global, "setImmediate").mockImplementation((fn) => {
    scheduled.push(fn);
    return scheduled.length;
  });
  return scheduled;
};

describe("passout job approval (D-10)", () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it("approves an AWAITING_APPROVAL job, queues it and dispatches processing", async () => {
    const scheduled = captureSetImmediate();
    const job = {
      id: "job-1",
      collegeId: "c1",
      status: JOB_STATUS.AWAITING_APPROVAL,
      passoutYear: 2027,
      policy: { approvalRequired: true, inProgressAttemptPolicy: "SKIP" },
    };
    const db = {
      passoutJob: {
        findFirst: jest.fn().mockResolvedValue(job),
        update: jest.fn().mockImplementation(({ data }) => ({ ...job, ...data })),
      },
    };

    const result = await approvePassoutJob({ db, jobId: "job-1", collegeId: "c1", actorId: "admin-1", reason: "verified by HOD" });

    expect(result.status).toBe(JOB_STATUS.QUEUED);
    expect(db.passoutJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "job-1" },
        data: expect.objectContaining({
          status: JOB_STATUS.QUEUED,
          approvedBy: "admin-1",
          policy: expect.objectContaining({ approvalRequired: false }),
        }),
      })
    );
    expect(scheduled).toHaveLength(1);
  });

  it("refuses to approve a job that is not awaiting approval", async () => {
    captureSetImmediate();
    const db = {
      passoutJob: {
        findFirst: jest.fn().mockResolvedValue({ id: "job-1", collegeId: "c1", status: JOB_STATUS.PROCESSING }),
        update: jest.fn(),
      },
    };

    await expect(
      approvePassoutJob({ db, jobId: "job-1", collegeId: "c1", actorId: "admin-1" })
    ).rejects.toThrow(/awaiting approval/i);
    expect(db.passoutJob.update).not.toHaveBeenCalled();
  });

  it("rejects an AWAITING_APPROVAL job into a terminal state without processing", async () => {
    const scheduled = captureSetImmediate();
    const job = { id: "job-2", collegeId: "c1", status: JOB_STATUS.AWAITING_APPROVAL, passoutYear: 2027 };
    const db = {
      passoutJob: {
        findFirst: jest.fn().mockResolvedValue(job),
        update: jest.fn().mockImplementation(({ data }) => ({ ...job, ...data })),
      },
    };

    const result = await rejectPassoutJob({ db, jobId: "job-2", collegeId: "c1", actorId: "admin-1", reason: "wrong cohort" });

    expect(result.status).toBe(JOB_STATUS.REJECTED);
    expect(scheduled).toHaveLength(0);
  });
});

describe("stuck passout job recovery (D-13)", () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it("re-queues jobs left in PROCESSING past the stale threshold", async () => {
    const scheduled = captureSetImmediate();
    const staleJob = { id: "job-9", collegeId: "c1", status: JOB_STATUS.PROCESSING, startedAt: new Date("2026-01-01T00:00:00Z") };
    const db = {
      passoutJob: {
        findMany: jest.fn().mockResolvedValue([staleJob]),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const result = await recoverStuckPassoutJobs({ db, now: new Date("2026-01-01T01:00:00Z") });

    expect(result.recovered).toEqual(["job-9"]);
    expect(db.passoutJob.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: JOB_STATUS.PROCESSING,
          startedAt: { lt: expect.any(Date) },
        }),
      })
    );
    expect(db.passoutJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "job-9" },
        data: expect.objectContaining({ status: JOB_STATUS.QUEUED, startedAt: null }),
      })
    );
    expect(scheduled).toHaveLength(1);
  });

  it("does nothing when no job is stuck", async () => {
    captureSetImmediate();
    const db = { passoutJob: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() } };
    const result = await recoverStuckPassoutJobs({ db });
    expect(result).toEqual({ scanned: 0, recovered: [] });
    expect(db.passoutJob.update).not.toHaveBeenCalled();
  });
});

describe("archiveBatchIfSafe error surfacing (D-12)", () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it("propagates a failed test-batch sync instead of swallowing it", async () => {
    const db = {
      batch: {
        findFirst: jest.fn().mockResolvedValue({ id: "b1", collegeId: "c1", status: "ACTIVE" }),
        update: jest.fn().mockResolvedValue({}),
      },
      student: { count: jest.fn().mockResolvedValue(0) },
      testBatch: { updateMany: jest.fn().mockRejectedValue(new Error("mongo boom")) },
    };

    await expect(
      archiveBatchIfSafe({ db, batchId: "b1", collegeId: "c1", actorId: "admin-1", now: new Date() })
    ).rejects.toThrow(/mongo boom/);
  });

  it("archives the batch and its test assignments atomically when supported", async () => {
    const bound = {
      batch: { update: jest.fn().mockResolvedValue({}) },
      testBatch: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const db = {
      batch: { findFirst: jest.fn().mockResolvedValue({ id: "b1", collegeId: "c1", status: "ACTIVE" }) },
      student: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn(async (task) => task(bound)),
    };

    const result = await archiveBatchIfSafe({ db, batchId: "b1", collegeId: "c1", actorId: "admin-1", now: new Date() });

    expect(result.archived).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(bound.batch.update).toHaveBeenCalled();
    expect(bound.testBatch.updateMany).toHaveBeenCalled();
  });

  it("leaves a batch alone while active students remain", async () => {
    const db = {
      batch: { findFirst: jest.fn().mockResolvedValue({ id: "b1", collegeId: "c1", status: "ACTIVE" }), update: jest.fn() },
      student: { count: jest.fn().mockResolvedValue(3) },
      testBatch: { updateMany: jest.fn() },
    };

    const result = await archiveBatchIfSafe({ db, batchId: "b1", collegeId: "c1", actorId: "admin-1", now: new Date() });
    expect(result).toEqual({ archived: false, reason: "active_students_remain", activeStudents: 3 });
    expect(db.batch.update).not.toHaveBeenCalled();
  });
});
