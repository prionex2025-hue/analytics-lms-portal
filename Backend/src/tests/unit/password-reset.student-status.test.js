const crypto = require("crypto");

const hashToken = (token) => crypto.createHash("sha256").update(String(token || "")).digest("hex");

// D-19: password reset must gate a student on the authoritative lifecycle status
// (studentStatus/lifecycleStatus), not just `isActive`. Otherwise a PASSOUT
// student whose legacy `isActive` flag is still true could reset their way back
// into the portal.
describe("password reset service — student lifecycle gating", () => {
  const originalEnv = process.env;

  const loadService = (overrides = {}) => {
    jest.resetModules();
    process.env = {
      ...originalEnv,
      MONGODB_URI: "mongodb://localhost:27017/lms_test",
      JWT_ACCESS_SECRET: "a".repeat(48),
      JWT_REFRESH_SECRET: "b".repeat(48),
      PASSWORD_RESET_DELIVERY_MODE: "response",
      PASSWORD_RESET_RETURN_TOKEN: "true",
      PASSWORD_RESET_FRONTEND_URL: "http://localhost:5173/reset-password",
      RESEND_API_KEY: "",
      ...overrides,
    };
    jest.doMock("../../config/redis", () => ({ isRedisAvailable: () => false }));
    return require("../../services/password-reset.service");
  };

  afterEach(() => {
    jest.resetModules();
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  const createFakeDb = (studentOverrides = {}) => {
    const student = {
      id: "student-1",
      email: "student@example.edu",
      role: "STUDENT",
      isActive: true,
      studentStatus: "ACTIVE",
      lifecycleStatus: "ACTIVE",
      passwordHash: "old-hash",
      ...studentOverrides,
    };
    const resetTokens = [];
    const refreshTokens = [{ id: "refresh-1", userId: "student-1", tokenHash: "abc", revokedAt: null }];

    return {
      studentRecord: student,
      resetTokens,
      student: {
        findFirst: jest.fn(async () => student),
        findUnique: jest.fn(async () => student),
        update: jest.fn(async ({ data }) => Object.assign(student, data)),
      },
      passwordResetToken: {
        updateMany: jest.fn(async ({ where, data }) => {
          let count = 0;
          for (const token of resetTokens) {
            const matchesClaim = where.id !== undefined
              && token.id === where.id && !token.usedAt && !token.revokedAt;
            const matchesSupersede = where.id === undefined
              && token.scope === where.scope && token.principalId === where.principalId && token.usedAt === where.usedAt;
            if (matchesClaim || matchesSupersede) {
              Object.assign(token, data);
              count += 1;
            }
          }
          return { count };
        }),
        create: jest.fn(async ({ data }) => {
          const record = { id: `reset-${resetTokens.length + 1}`, ...data };
          resetTokens.push(record);
          return record;
        }),
        findFirst: jest.fn(async ({ where }) =>
          resetTokens.find((token) => token.scope === where.scope && token.tokenHash === where.tokenHash) || null
        ),
        update: jest.fn(async ({ where, data }) => {
          const record = resetTokens.find((token) => token.id === where.id);
          Object.assign(record, data);
          return record;
        }),
      },
      studentRefreshToken: {
        findMany: jest.fn(async () => refreshTokens),
        updateMany: jest.fn(async ({ data }) => {
          refreshTokens.forEach((token) => Object.assign(token, data));
          return { count: refreshTokens.length };
        }),
      },
    };
  };

  it("issues a reset token for an ACTIVE student", async () => {
    const db = createFakeDb();
    const { requestPasswordReset } = loadService();

    const result = await requestPasswordReset({
      scope: "student",
      identifier: "student@example.edu",
      db,
      req: { headers: {}, ip: "127.0.0.1" },
    });

    expect(result.resetToken).toBeTruthy();
    expect(db.resetTokens).toHaveLength(1);
    expect(db.resetTokens[0].tokenHash).toBe(hashToken(result.resetToken));
  });

  it("does not issue a reset token for a PASSOUT student even when isActive is still true", async () => {
    const db = createFakeDb({ studentStatus: "PASSOUT", isActive: true });
    const { GENERIC_RESET_MESSAGE, requestPasswordReset } = loadService();

    const result = await requestPasswordReset({
      scope: "student",
      identifier: "student@example.edu",
      db,
      req: { headers: {}, ip: "127.0.0.1" },
    });

    expect(result).toEqual({ message: GENERIC_RESET_MESSAGE });
    expect(result.resetToken).toBeUndefined();
    expect(db.resetTokens).toHaveLength(0);
  });

  it("refuses to complete a reset when the student was promoted to PASSOUT in the meantime", async () => {
    const db = createFakeDb();
    const { resetPasswordWithToken, requestPasswordReset } = loadService();

    const requested = await requestPasswordReset({
      scope: "student",
      identifier: "student@example.edu",
      db,
      req: { headers: {}, ip: "127.0.0.1" },
    });

    // Promotion happens after the reset link was requested.
    db.studentRecord.studentStatus = "PASSOUT";
    db.studentRecord.isActive = false;

    await expect(resetPasswordWithToken({
      scope: "student",
      token: requested.resetToken,
      password: "new-secure-password",
      db,
    })).rejects.toMatchObject({ code: "INVALID_PASSWORD_RESET_TOKEN" });

    expect(db.student.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ passwordHash: expect.any(String) }) })
    );
  });
});
