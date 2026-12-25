const { ApiError, asyncHandler } = require("../utils/http");
const models = require("../models");
const { normalizeRole, ROLES } = require("../constants/roles");

const ACCESS_MODE = Object.freeze({
  FULL: "FULL",
  READ_ONLY: "READ_ONLY",
  BLOCKED: "BLOCKED",
});

const ACTIONS = Object.freeze({
  LOGIN: "LOGIN",
  READ: "READ",
  WRITE: "WRITE",
  EXAM_START: "EXAM_START",
  EXAM_SUBMIT: "EXAM_SUBMIT",
  REPORT_DOWNLOAD: "REPORT_DOWNLOAD",
  RESOURCE_DOWNLOAD: "RESOURCE_DOWNLOAD",
  IMPORT: "IMPORT",
  SUBSCRIPTION_MANAGE: "SUBSCRIPTION_MANAGE",
  PLATFORM_ADMIN: "PLATFORM_ADMIN",
});

const READ_ONLY_ACTIONS = new Set([ACTIONS.READ, ACTIONS.PLATFORM_ADMIN, ACTIONS.SUBSCRIPTION_MANAGE]);

const getDb = async () => (await models.init()).dbClient;

const { redisClient, isRedisAvailable } = require("../config/redis");
const SUBSCRIPTION_CACHE_TTL_SECONDS = 30;
const isProduction = () => process.env.NODE_ENV === "production";
const memorySubscriptionCache = new Map();
const subscriptionCacheKey = (collegeId, departmentId = null) =>
  `academic:subscription:${collegeId}:${departmentId || "college"}`;

const invalidateTenantAccessCache = async (collegeId, departmentId = null) => {
  const key = subscriptionCacheKey(collegeId, departmentId);
  memorySubscriptionCache.delete(key);
  if (isRedisAvailable() && redisClient) {
    await redisClient.del(key).catch(() => null);
  }
};

const resolveSubscription = async (db, collegeId, departmentId = null, now = new Date()) => {
  // Only serve the short-lived cache for wall-clock evaluations; explicit
  // historical/simulated `now` values (e.g. in tests) must query fresh state.
  const useCache = Math.abs(now.getTime() - Date.now()) < 1000;
  const cacheKey = subscriptionCacheKey(collegeId, departmentId);
  if (useCache) {
    const cached = memorySubscriptionCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    if (isProduction() && isRedisAvailable() && redisClient) {
      const raw = await redisClient.get(cacheKey).catch(() => null);
      if (raw) {
        try {
          return JSON.parse(raw);
        } catch (_error) {
          // Ignore corrupt cache entries.
        }
      }
    }
  }

  const candidates = await db.subscription.findMany({
    where: {
      collegeId,
      OR: [{ departmentId: null }, ...(departmentId ? [{ departmentId }] : [])],
      startAt: { lte: now },
    },
    orderBy: [{ startAt: "desc" }, { createdAt: "desc" }],
    take: 50,
  });

  // Department-specific subscriptions override the college-wide plan when both
  // exist; explicit SUSPENDED/CANCELLED/EXPIRED states are never upgraded to FULL.
  const ranked = [...candidates].sort((a, b) => {
    const aSpecific = a.departmentId ? 1 : 0;
    const bSpecific = b.departmentId ? 1 : 0;
    if (aSpecific !== bSpecific) return bSpecific - aSpecific;
    return new Date(b.startAt).getTime() - new Date(a.startAt).getTime();
  });
  const latest = ranked[0] || null;
  const latestStatus = latest ? String(latest.status || "ACTIVE").toUpperCase() : null;

  let active = null;
  let status = "UNSUBSCRIBED";
  if (latest) {
    if (["SUSPENDED", "CANCELLED", "EXPIRED"].includes(latestStatus)) {
      status = latestStatus;
    } else {
      const end = latest.graceUntil || latest.endAt;
      if (end && new Date(end).getTime() >= now.getTime()) {
        active = latest;
        status = now > new Date(latest.endAt).getTime() ? "GRACE" : latestStatus;
      } else {
        status = "EXPIRED";
      }
    }
  }

  const result = { subscription: latest, status };
  if (useCache) {
    const cacheValue = {
      ...result,
      subscription: result.subscription ? { ...result.subscription } : null,
    };
    memorySubscriptionCache.set(cacheKey, { value: cacheValue, expiresAt: Date.now() + SUBSCRIPTION_CACHE_TTL_SECONDS * 1000 });
    if (isProduction() && isRedisAvailable() && redisClient) {
      await redisClient.set(cacheKey, JSON.stringify(cacheValue), "EX", SUBSCRIPTION_CACHE_TTL_SECONDS).catch(() => null);
    }
  }
  return result;
};

const evaluateTenantAccess = async ({
  db,
  collegeId,
  departmentId = null,
  principalType = "STUDENT",
  principalRole = ROLES.STUDENT,
  action = ACTIONS.READ,
  feature = null,
  now = new Date(),
}) => {
  if (!collegeId) {
    return { allowed: true, mode: ACCESS_MODE.FULL, status: "PLATFORM", reason: "NO_TENANT" };
  }

  const college = await db.college.findUnique({ where: { id: collegeId } });
  if (!college) {
    throw new ApiError(404, "College not found");
  }

  const role = normalizeRole(principalRole);
  const isSuperAdmin = principalType === "SUPER_ADMIN" || role === ROLES.SUPER_ADMIN;
  const collegeStatus = String(college.status || (college.isActive === false ? "INACTIVE" : "ACTIVE")).toUpperCase();
  const department = departmentId ? await db.department.findUnique({ where: { id: departmentId } }) : null;
  if (departmentId && (!department || String(department.collegeId) !== String(collegeId))) {
    throw new ApiError(403, "Cross-college access denied", null, "CROSS_TENANT_ACCESS_DENIED");
  }

  const deptStatus = department
    ? String(department.status || (department.isActive === false ? "INACTIVE" : "ACTIVE")).toUpperCase()
    : "ACTIVE";

  if (isSuperAdmin && action === ACTIONS.PLATFORM_ADMIN) {
    return { allowed: true, mode: ACCESS_MODE.FULL, status: collegeStatus, college, department, reason: "PLATFORM_ADMIN" };
  }

  if (["SUSPENDED", "ARCHIVED"].includes(collegeStatus) || ["SUSPENDED", "ARCHIVED"].includes(deptStatus)) {
    if (action === ACTIONS.SUBSCRIPTION_MANAGE && principalType === "ADMIN") {
      return { allowed: true, mode: ACCESS_MODE.FULL, status: collegeStatus, college, department, reason: "RENEWAL_ALLOWED" };
    }
    return { allowed: false, mode: ACCESS_MODE.BLOCKED, status: collegeStatus, college, department, reason: "INSTITUTION_UNAVAILABLE" };
  }

  if (department && (department.accessStartAt || department.accessEndAt)) {
    const start = department.accessStartAt ? new Date(department.accessStartAt).getTime() : null;
    const end = department.accessEndAt ? new Date(department.accessEndAt).getTime() : null;
    const nowMs = now.getTime();
    if ((start && nowMs < start) || (end && nowMs > end)) {
      return { allowed: false, mode: ACCESS_MODE.BLOCKED, status: "DEPARTMENT_OUTSIDE_ACCESS_WINDOW", college, department, reason: "DEPARTMENT_ACCESS_WINDOW" };
    }
  }

  const { subscription, status } = await resolveSubscription(db, collegeId, departmentId, now);

  // Legacy colleges without a subscription record remain fully accessible;
  // subscription restrictions begin when a subscription is configured.
  if (status === "UNSUBSCRIBED") {
    return { allowed: true, mode: ACCESS_MODE.FULL, status: "ACTIVE", subscription: null, college, department, reason: "NO_SUBSCRIPTION_RESTRICTION" };
  }

  const features = {
    ...(college.featurePermissions || {}),
    ...(subscription?.features || {}),
  };
  if (feature && features[feature] === false) {
    return { allowed: false, mode: ACCESS_MODE.BLOCKED, status, subscription, college, department, reason: "FEATURE_DISABLED" };
  }

  if (action === ACTIONS.SUBSCRIPTION_MANAGE && principalType === "ADMIN") {
    return { allowed: true, mode: ACCESS_MODE.FULL, status, subscription, college, department, reason: "RENEWAL_ALLOWED" };
  }

  if (status === "ACTIVE" || status === "TRIAL") {
    if (subscription?.maxStudents != null && principalType === "STUDENT") {
      const activeStudents = await db.enrollment.count({
        where: { collegeId, isCurrent: true, status: { in: ["ACTIVE", "READMITTED", "DETAINED", "ON_BREAK"] } },
      });
      if (Number(activeStudents) > Number(subscription.maxStudents)) {
        return { allowed: false, mode: ACCESS_MODE.BLOCKED, status, subscription, college, department, reason: "STUDENT_CAPACITY_EXCEEDED" };
      }
    }
    if (college.maxStudentCapacity != null && principalType === "STUDENT") {
      const latestCount = await db.student.count({ where: { collegeId, isActive: true } });
      if (Number(latestCount) > Number(college.maxStudentCapacity)) {
        return { allowed: false, mode: ACCESS_MODE.BLOCKED, status, subscription, college, department, reason: "COLLEGE_CAPACITY_EXCEEDED" };
      }
    }
    return { allowed: true, mode: ACCESS_MODE.FULL, status, subscription, college, department, features, reason: "ACTIVE" };
  }

  if (status === "GRACE") {
    const graceAllowed = READ_ONLY_ACTIONS.has(action) || action === ACTIONS.EXAM_SUBMIT || action === ACTIONS.REPORT_DOWNLOAD;
    return {
      allowed: graceAllowed,
      mode: graceAllowed ? ACCESS_MODE.READ_ONLY : ACCESS_MODE.BLOCKED,
      status,
      subscription,
      college,
      department,
      features,
      reason: graceAllowed ? "GRACE_READ_ONLY" : "GRACE_MUTATIONS_BLOCKED",
    };
  }

  // EXPIRED / SUSPENDED / CANCELLED: never delete academic data. Allow only
  // administrative read and renewal flows; block exam start AND exam submit.
  const readOnly = READ_ONLY_ACTIONS.has(action) || action === ACTIONS.REPORT_DOWNLOAD ||
    (principalType === "ADMIN" && action === ACTIONS.READ);
  return {
    allowed: readOnly,
    mode: readOnly ? ACCESS_MODE.READ_ONLY : ACCESS_MODE.BLOCKED,
    status,
    subscription,
    college,
    department,
    features,
    reason: readOnly ? "EXPIRED_READ_ONLY" : "SUBSCRIPTION_EXPIRED",
  };
};

const assertTenantAccess = async (options) => {
  const result = await evaluateTenantAccess(options);
  if (!result.allowed) {
    throw new ApiError(403, `Access denied: ${result.reason}`, { accessStatus: result.status }, "TENANT_ACCESS_DENIED");
  }
  return result;
};

const enforceAcademicAccess = ({ action = ACTIONS.READ, feature = null, allowReadOnly = false, principalType = null } = {}) =>
  asyncHandler(async (req, _res, next) => {
    const db = await getDb();
    const isSuperAdmin = Boolean(req.superAdmin);
    const resolvedPrincipalType = principalType || (isSuperAdmin ? "SUPER_ADMIN" : req.admin ? "ADMIN" : "STUDENT");
    const collegeId = isSuperAdmin
      ? (req.body?.collegeId || req.params?.collegeId || req.query?.collegeId || null)
      : (req.collegeId || req.admin?.collegeId || req.user?.collegeId || null);
    const departmentId = req.admin?.departmentId || req.body?.departmentId || req.params?.departmentId || req.query?.departmentId || null;

    const result = await evaluateTenantAccess({
      db,
      collegeId,
      departmentId: isSuperAdmin ? null : departmentId,
      principalType: resolvedPrincipalType,
      principalRole: req.admin?.role || req.user?.role || req.superAdmin?.role,
      action: isSuperAdmin ? ACTIONS.PLATFORM_ADMIN : action,
      feature,
      now: req.accessNow,
    });

    if (!result.allowed) {
      throw new ApiError(403, `Access denied: ${result.reason}`, { accessStatus: result.status }, "TENANT_ACCESS_DENIED");
    }
    if (!allowReadOnly && result.mode === ACCESS_MODE.READ_ONLY && !isSuperAdmin) {
      throw new ApiError(403, "Institution is in read-only mode", { accessStatus: result.status }, "READ_ONLY_MODE");
    }
    req.accessContext = result;
    next();
  });

// Method-aware guard for mixed read/write routers: reads remain available in
// read-only/grace periods while all mutations are blocked.
const enforceAcademicMutationAccess = (options = {}) => {
  const readGuard = enforceAcademicAccess({ ...options, action: ACTIONS.READ, allowReadOnly: true });
  const writeGuard = enforceAcademicAccess({ ...options, action: options.action || ACTIONS.WRITE });
  return asyncHandler(async (req, res, next) => {
    const isRead = ["GET", "HEAD", "OPTIONS"].includes(String(req.method || "").toUpperCase());
    return isRead ? readGuard(req, res, next) : writeGuard(req, res, next);
  });
};

module.exports = {
  ACCESS_MODE,
  ACTIONS,
  getDb,
  resolveSubscription,
  invalidateTenantAccessCache,
  evaluateTenantAccess,
  assertTenantAccess,
  enforceAcademicAccess,
  enforceAcademicMutationAccess,
};
