const models = require("../models");
const { asyncHandler, ApiError } = require("../utils/http");
const { ROLES } = require("../constants/roles");
const { resolveAdminPermissions } = require("../constants/admin-access-profiles");

/**
 * The passout controller is shared by the Admin, College Admin and Super Admin
 * portals and expects a tenant-scoped request context (`req.collegeId` and
 * `req.admin`). Super admin authentication only populates `req.superAdmin`, so
 * without this bridge a super admin request would run with `collegeId: undefined`
 * — a cross-tenant, unusable operation.
 *
 * This middleware makes the super admin select an explicit college, validates
 * that the college exists and is active, and then populates the shared request
 * context (collegeId + an admin-shaped actor for audit/scope helpers) while
 * preserving the authenticated super admin identity for audit history.
 */
const resolveSuperAdminPassoutScope = asyncHandler(async (req, _res, next) => {
  const superAdmin = req.superAdmin;
  if (!superAdmin) {
    throw new ApiError(401, "Super admin authentication required");
  }

  const candidate =
    req.body?.collegeId ||
    req.query?.collegeId ||
    req.params?.collegeId ||
    null;
  const collegeId = candidate == null ? "" : String(candidate).trim();

  if (!collegeId) {
    throw new ApiError(
      400,
      "Select a college before performing a passout operation",
      null,
      "COLLEGE_SCOPE_REQUIRED"
    );
  }

  const college = await (await models.init()).dbClient.college.findUnique({
    where: { id: collegeId },
    select: { id: true, isActive: true },
  });

  if (!college || college.isActive === false) {
    throw new ApiError(404, "College not found or inactive", { collegeId }, "COLLEGE_NOT_FOUND");
  }

  req.collegeId = collegeId;
  req.collegeFilter = { collegeId };
  // Admin-shaped actor for the shared passout controller/audit helpers. The
  // super admin identity is preserved via req.superAdmin for downstream audit.
  req.admin = {
    ...superAdmin,
    role: ROLES.SUPER_ADMIN,
    permissions: resolveAdminPermissions(superAdmin),
    superAdminId: superAdmin.id,
  };

  next();
});

module.exports = { resolveSuperAdminPassoutScope };
