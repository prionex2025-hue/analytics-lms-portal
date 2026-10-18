jest.mock("../../models", () => ({ init: jest.fn() }));

const models = require("../../models");
const { requirePermission, requireAnyPermission } = require("../../middleware/permissions");
const { resolveSuperAdminPassoutScope } = require("../../middleware/super-admin-passout-scope");

const invoke = async (middleware, req) =>
  new Promise((resolve, reject) => {
    middleware(req, {}, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(req);
    });
  });

describe("super-admin permission context", () => {
  it("grants permission when the principal is authenticated as a super admin", () => {
    const req = { superAdmin: { id: "sa1", role: "SUPER_ADMIN" } };
    const next = jest.fn();
    requirePermission("manage_students")(req, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("grants any-permission when the principal is authenticated as a super admin", () => {
    const req = { superAdmin: { id: "sa1", role: "SUPER_ADMIN" } };
    const next = jest.fn();
    requireAnyPermission("manage_students", "view_students")(req, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("still enforces permissions for a normal admin lacking them", () => {
    const req = { admin: { id: "a1", role: "ADMIN", permissions: ["view_reports"] } };
    expect(() => requirePermission("manage_students")(req, {}, () => {})).toThrow(
      expect.objectContaining({ statusCode: 403 })
    );
  });
});

describe("super-admin passout scope binding", () => {
  it("rejects a request without an explicit college", async () => {
    models.init.mockResolvedValue({ dbClient: { college: { findUnique: jest.fn() } } });
    const req = { superAdmin: { id: "sa1", role: "SUPER_ADMIN" }, body: {}, query: {}, params: {} };
    await expect(invoke(resolveSuperAdminPassoutScope, req)).rejects.toMatchObject({
      statusCode: 400,
      code: "COLLEGE_SCOPE_REQUIRED",
    });
  });

  it("rejects an unknown or inactive college", async () => {
    models.init.mockResolvedValue({ dbClient: { college: { findUnique: jest.fn().mockResolvedValue(null) } } });
    const req = { superAdmin: { id: "sa1", role: "SUPER_ADMIN" }, body: { collegeId: "missing" }, query: {}, params: {} };
    await expect(invoke(resolveSuperAdminPassoutScope, req)).rejects.toMatchObject({
      statusCode: 404,
      code: "COLLEGE_NOT_FOUND",
    });
  });

  it("binds a validated college and preserves the super admin actor", async () => {
    models.init.mockResolvedValue({
      dbClient: { college: { findUnique: jest.fn().mockResolvedValue({ id: "c1", isActive: true }) } },
    });
    const req = { superAdmin: { id: "sa1", role: "SUPER_ADMIN" }, body: { collegeId: "c1" }, query: {}, params: {} };
    await invoke(resolveSuperAdminPassoutScope, req);
    expect(req.collegeId).toBe("c1");
    expect(req.admin.id).toBe("sa1");
    expect(req.admin.superAdminId).toBe("sa1");
  });
});
