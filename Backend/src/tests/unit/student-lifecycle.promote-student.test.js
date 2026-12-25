jest.mock("../../services/student-status-history.service", () => ({
  recordStudentStatusChange: jest.fn(),
}));
jest.mock("../../services/auth-revocation.service", () => ({
  bumpPrincipalTokenVersion: jest.fn(),
  invalidatePrincipalAuthCache: jest.fn(),
}));
jest.mock("../../services/refresh-token-cache.service", () => ({
  invalidateRefreshTokenRecord: jest.fn(),
}));

const { promoteStudentToPassout, reverseStudentFromPassout } = require("../../services/student-lifecycle.service");
const { recordStudentStatusChange } = require("../../services/student-status-history.service");
const {
  bumpPrincipalTokenVersion,
  invalidatePrincipalAuthCache,
} = require("../../services/auth-revocation.service");
const { invalidateRefreshTokenRecord } = require("../../services/refresh-token-cache.service");

const buildDb = ({ updated = { id: "s1", collegeId: "c1", year: 4 } } = {}) => ({
  student: { update: jest.fn().mockResolvedValue(updated) },
  submission: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
  studentRefreshToken: {
    findMany: jest.fn().mockResolvedValue([{ id: "rt1", userId: "s1" }]),
    updateMany: jest.fn().mockResolvedValue({}),
  },
});

describe("promoteStudentToPassout (single authoritative promotion primitive)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets the canonical status, cohort metadata and revokes sessions", async () => {
    const db = buildDb();
    const result = await promoteStudentToPassout({
      db,
      studentId: "s1",
      collegeId: "c1",
      passoutYear: 2027,
      passoutCohortId: "cohort-2027",
      actorId: "admin-1",
      actorType: "ADMIN",
    });

    expect(result.ok).toBe(true);

    const flip = db.student.update.mock.calls.find(
      (call) => call[0]?.data?.studentStatus === "PASSOUT"
    );
    expect(flip[0].where).toEqual({ id: "s1", collegeId: "c1", studentStatus: "ACTIVE" });
    expect(flip[0].data).toMatchObject({
      studentStatus: "PASSOUT",
      isActive: false,
      disabledReason: "PASSOUT",
      passoutYear: 2027,
      passoutCohortId: "cohort-2027",
    });

    expect(db.submission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passoutYear: 2027, passoutCohortId: "cohort-2027" }),
      })
    );

    expect(bumpPrincipalTokenVersion).toHaveBeenCalledWith(db, "student", "s1");
    expect(db.studentRefreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "s1", revokedAt: null } })
    );
    expect(invalidateRefreshTokenRecord).toHaveBeenCalledWith("student", expect.objectContaining({ id: "rt1" }));
    expect(invalidatePrincipalAuthCache).toHaveBeenCalledWith("student", "s1");

    expect(recordStudentStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        student: expect.objectContaining({ id: "s1" }),
        metadata: expect.objectContaining({ studentStatus: "PASSOUT", passoutYear: 2027 }),
      })
    );
  });

  it("is idempotent: an already-promoted student is not promoted again", async () => {
    const db = buildDb({ updated: null });
    const result = await promoteStudentToPassout({
      db,
      studentId: "s1",
      collegeId: "c1",
      passoutYear: 2027,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("ALREADY_PROCESSED_OR_CHANGED");
    expect(db.submission.updateMany).not.toHaveBeenCalled();
    expect(bumpPrincipalTokenVersion).not.toHaveBeenCalled();
    expect(recordStudentStatusChange).not.toHaveBeenCalled();
  });

  it("rejects an invalid passout year instead of inventing one", async () => {
    const db = buildDb();
    await expect(
      promoteStudentToPassout({ db, studentId: "s1", collegeId: "c1", passoutYear: 1900 })
    ).rejects.toThrow(/passoutYear/);
    expect(db.student.update).not.toHaveBeenCalled();
  });

  it("runs the status flip and submission tagging inside one transaction when supported", async () => {
    const bound = {
      student: { update: jest.fn().mockResolvedValue({ id: "s1", collegeId: "c1" }) },
      submission: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const db = {
      ...buildDb(),
      $transaction: jest.fn(async (task) => task(bound)),
    };

    const result = await promoteStudentToPassout({
      db,
      studentId: "s1",
      collegeId: "c1",
      passoutYear: 2027,
    });

    expect(result.ok).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);

    // The guarded status flip goes through the transaction-bound client.
    const flip = bound.student.update.mock.calls.find(
      (call) => call[0]?.data?.studentStatus === "PASSOUT"
    );
    expect(flip[0].where).toEqual({ id: "s1", collegeId: "c1", studentStatus: "ACTIVE" });

    // Submission tagging also uses the transaction-bound client.
    expect(bound.submission.updateMany).toHaveBeenCalledTimes(1);
    expect(db.submission.updateMany).not.toHaveBeenCalled();

    // Session revocation is a post-commit side effect on the top-level client.
    expect(bumpPrincipalTokenVersion).toHaveBeenCalledWith(db, "student", "s1");
  });

  it("degrades to a plain call when the client has no transaction support", async () => {
    const db = buildDb();
    expect(db.$transaction).toBeUndefined();
    const result = await promoteStudentToPassout({
      db,
      studentId: "s1",
      collegeId: "c1",
      passoutYear: 2027,
    });
    expect(result.ok).toBe(true);
    expect(db.submission.updateMany).toHaveBeenCalledTimes(1);
  });

  it("reverses a passout without deleting the lifecycle history", async () => {
    const existing = {
      id: "s1",
      collegeId: "c1",
      studentStatus: "PASSOUT",
      lifecycleStatus: "ALUMNI",
      passoutYear: 2027,
      passoutAt: new Date("2027-03-01T00:00:00Z"),
    };
    const db = {
      student: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ ...existing, studentStatus: "ACTIVE", isActive: true }),
      },
      studentRefreshToken: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({}),
      },
    };

    const result = await reverseStudentFromPassout({
      db,
      studentId: "s1",
      collegeId: "c1",
      actorId: "sa1",
      actorType: "SUPER_ADMIN",
      reason: "Incorrect promotion",
    });

    expect(result.ok).toBe(true);
    expect(db.student.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "s1", collegeId: "c1", studentStatus: "PASSOUT" },
      data: expect.objectContaining({
        studentStatus: "ACTIVE",
        isActive: true,
        passoutYear: null,
        lastPassoutYear: 2027,
      }),
    }));
    expect(recordStudentStatusChange).toHaveBeenCalledWith(expect.objectContaining({
      actorType: "SUPER_ADMIN",
      metadata: expect.objectContaining({ previousStudentStatus: "PASSOUT", newStudentStatus: "ACTIVE" }),
    }));
    expect(bumpPrincipalTokenVersion).toHaveBeenCalledWith(db, "student", "s1");
  });
});
