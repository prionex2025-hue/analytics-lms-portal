const { ApiError } = require("../utils/http");
const { normalizeRole, ROLES } = require("../constants/roles");

// A super admin is the platform-level principal and is intentionally granted
// every capability. `authenticateSuperAdmin` populates `req.superAdmin` (not
// `req.admin`), so permission middleware must recognise that context explicitly
// instead of reading an empty permission list and returning a spurious 403.
const isSuperAdminContext = (req) =>
  Boolean(req?.superAdmin) || normalizeRole(req?.admin?.role) === ROLES.SUPER_ADMIN;

const requirePermission = (...permissions) => (req, _res, next) => {
  if (isSuperAdminContext(req)) {
    next();
    return;
  }

  const effectivePermissions = Array.isArray(req.admin?.permissions) ? req.admin.permissions : [];
  const missing = permissions.filter((permission) => !effectivePermissions.includes(permission));

  if (missing.length > 0) {
    throw new ApiError(
      403,
      "Insufficient permissions for this action",
      { required: permissions, missing },
      "INSUFFICIENT_PERMISSIONS"
    );
  }

  next();
};

const requireAnyPermission = (...permissions) => (req, _res, next) => {
  if (isSuperAdminContext(req)) {
    next();
    return;
  }

  const effectivePermissions = Array.isArray(req.admin?.permissions) ? req.admin.permissions : [];
  const hasAny = permissions.some((permission) => effectivePermissions.includes(permission));

  if (!hasAny) {
    throw new ApiError(
      403,
      "Insufficient permissions for this action",
      { requiredAny: permissions },
      "INSUFFICIENT_PERMISSIONS"
    );
  }

  next();
};

module.exports = {
  requirePermission,
  requireAnyPermission,
};
