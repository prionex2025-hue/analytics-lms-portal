// D-15: an admin-triggered password reset must fully revoke the student's live
// sessions (token version bump + refresh-token revocation), not merely drop the
// cache. Otherwise the student keeps a usable refresh token and can mint a new
// access token after the reset.
describe("admin student password reset revocation", () => {
  let db;
  let bumpPrincipalTokenVersion;
  let invalidateRefreshTokenRecord;

  beforeEach(() => {
    jest.resetModules();
    db = {
      student: {
        findFirst: jest.fn(async () => ({
          id: "student-1",
          collegeId: "college-1",
          fullName: "Ada Lovelace",
          studentId: "S-001",
          email: "ada@example.edu",
        })),
        update: jest.fn(async ({ data }) => ({
          id: "student-1",
          collegeId: "college-1",
          fullName: "Ada Lovelace",
          studentId: "S-001",
          email: "ada@example.edu",
          ...data,
        })),
      },
      studentRefreshToken: {
        findMany: jest.fn(async () => [{ id: "rt-1", userId: "student-1" }]),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };

    jest.doMock("../../models", () => ({ init: jest.fn(async () => ({ dbClient: db })) }));
    jest.doMock("../../config/redis", () => ({
      redisClient: null,
      getRedisQueueConnection: jest.fn(() => null),
    }));
    jest.doMock("../../services/audit.service", () => ({ createAuditLog: jest.fn() }));
    bumpPrincipalTokenVersion = jest.fn();
    jest.doMock("../../services/auth-revocation.service", () => ({
      bumpPrincipalTokenVersion,
      invalidatePrincipalAuthCache: jest.fn(),
    }));
    invalidateRefreshTokenRecord = jest.fn();
    jest.doMock("../../services/refresh-token-cache.service", () => ({
      invalidateRefreshTokenRecord,
    }));
  });

  afterEach(() => {
    jest.resetModules();
    jest.restoreAllMocks();
  });

  it("bumps the token version and revokes refresh tokens", async () => {
    const { resetStudentPassword } = require("../../services/admin-student.service");

    const result = await resetStudentPassword("college-1", "admin-1", "student-1");

    expect(result.credentials.studentId).toBe("S-001");
    expect(bumpPrincipalTokenVersion).toHaveBeenCalledWith(db, "student", "student-1");
    expect(db.studentRefreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "student-1", revokedAt: null },
        data: expect.objectContaining({ revokedReason: "PASSWORD_RESET" }),
      })
    );
    expect(invalidateRefreshTokenRecord).toHaveBeenCalledWith("student", expect.objectContaining({ id: "rt-1" }));
  });
});
