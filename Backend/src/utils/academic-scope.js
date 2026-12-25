const { ApiError } = require("./http");
const { ROLES, normalizeRole } = require("../constants/roles");

const sameId = (a, b) => Boolean(a && b && String(a) === String(b));

const resolveAcademicScope = (req, { collegeId = null, departmentId = null } = {}) => {
  const isSuperAdmin = Boolean(req.superAdmin);
  const sourceCollegeId = collegeId || req.body?.collegeId || req.params?.collegeId || req.query?.collegeId || null;
  const sourceDepartmentId = departmentId || req.body?.departmentId || req.params?.departmentId || req.query?.departmentId || null;

  if (isSuperAdmin) {
    if (!sourceCollegeId) {
      throw new ApiError(422, "collegeId is required for platform administrators", null, "COLLEGE_SCOPE_REQUIRED");
    }
    return { collegeId: String(sourceCollegeId), departmentId: sourceDepartmentId ? String(sourceDepartmentId) : null, isSuperAdmin: true };
  }

  const adminCollegeId = req.collegeId || req.admin?.collegeId;
  if (!adminCollegeId) {
    throw new ApiError(403, "Admin must be assigned to a college", null, "COLLEGE_SCOPE_REQUIRED");
  }
  if (sourceCollegeId && !sameId(sourceCollegeId, adminCollegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }

  const role = normalizeRole(req.admin?.role);
  const adminDepartmentId = req.admin?.departmentId || null;
  const isDeptAdmin = role === ROLES.ADMIN;

  if (isDeptAdmin && sourceDepartmentId && !sameId(sourceDepartmentId, adminDepartmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }

  return {
    collegeId: String(adminCollegeId),
    departmentId: isDeptAdmin ? (adminDepartmentId ? String(adminDepartmentId) : null) : (sourceDepartmentId ? String(sourceDepartmentId) : null),
    isSuperAdmin: false,
    isDeptAdmin,
  };
};

const assertDepartmentScope = (req, departmentId, collegeId) => {
  if (!departmentId) return;
  if (collegeId && !sameId(collegeId, req.collegeId)) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }
  const scope = resolveAcademicScope(req, { collegeId, departmentId });
  if (!scope.isSuperAdmin && scope.isDeptAdmin && !sameId(scope.departmentId, departmentId)) {
    throw new ApiError(403, "Cross-department access denied", null, "CROSS_DEPARTMENT_ACCESS_DENIED");
  }
};

module.exports = {
  resolveAcademicScope,
  assertDepartmentScope,
  sameId,
};
