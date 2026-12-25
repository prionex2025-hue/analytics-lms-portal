const dotenv = require("dotenv");

dotenv.config();

const nodeEnv = (process.env.NODE_ENV || "development").trim().toLowerCase();

if (!process.env.MONGODB_URI) {
  throw new Error("MONGODB_URI is required");
}

// JWT secrets are required in ALL environments to prevent accidental use of
// weak defaults. Generate strong secrets with: node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
const jwtAccessSecret = process.env.JWT_ACCESS_SECRET;
const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET;

if (!jwtAccessSecret || jwtAccessSecret.length < 32) {
  throw new Error(
    "JWT_ACCESS_SECRET must be set and at least 32 characters. " +
    "Generate one with: node -e \"console.log(require('crypto').randomBytes(48).toString('base64'))\""
  );
}

if (!jwtRefreshSecret || jwtRefreshSecret.length < 32) {
  throw new Error(
    "JWT_REFRESH_SECRET must be set and at least 32 characters. " +
    "Generate one with: node -e \"console.log(require('crypto').randomBytes(48).toString('base64'))\""
  );
}

// Identical secrets would make access and refresh tokens interchangeable: any
// stolen refresh token would verify as an access token, defeating the rotation
// and revocation model. Fail fast rather than run in that state.
if (jwtAccessSecret === jwtRefreshSecret) {
  throw new Error(
    "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different values. " +
    "Reusing one secret makes access and refresh tokens interchangeable."
  );
}

const parseOrigins = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const frontendOrigins = parseOrigins(process.env.FRONTEND_ORIGIN || "http://localhost:5173");

const toPositiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const toBoolean = (value, fallback) => {
  if (typeof value === "undefined") {
    return fallback;
  }

  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
};

const isWeakProductionSecret = (value, minimumLength = 32) => {
  const text = String(value || "");
  const normalized = text.toLowerCase();
  const placeholders = ["change-this", "changeme", "replace-me", "example", "default", "password", "your-secret"];
  return text.length < minimumLength || new Set(text).size < 12 || placeholders.some((marker) => normalized.includes(marker));
};

// Express `trust proxy` setting. Must equal the number of reverse proxies in
// front of the API (or a trusted address list) so that `req.ip` is the real
// client and not a spoofable X-Forwarded-For entry. Docker deployment runs
// host nginx -> frontend nginx -> api, so it sets TRUST_PROXY=2.
const parseTrustProxy = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return 1;
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw.toLowerCase() === "false") return false;
  return raw;
};

const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);

const legacyExamWriteWindowMs = toPositiveInt(process.env.RATE_LIMIT_EXAM_WRITE_WINDOW_MS, 60 * 1000);
const legacyExamWriteMax = toPositiveInt(process.env.RATE_LIMIT_EXAM_WRITE_MAX, 100);

const rateLimit = {
  // Login (student/admin portals), per client IP per window. Campus labs put
  // hundreds of students behind one NAT IP, so ALL attempts get a generous
  // flood ceiling while FAILED attempts (password spraying) get a low one.
  authLoginWindowMs: toPositiveInt(process.env.RATE_LIMIT_AUTH_LOGIN_WINDOW_MS, 15 * 60 * 1000),
  authLoginMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_LOGIN_MAX, 600),
  authLoginFailedMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_LOGIN_FAILED_MAX, 60),
  // Refresh: per refresh token (session), plus a per-IP flood ceiling.
  authRefreshWindowMs: toPositiveInt(process.env.RATE_LIMIT_AUTH_REFRESH_WINDOW_MS, 5 * 60 * 1000),
  authRefreshMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_REFRESH_MAX, 20),
  authRefreshIpMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_REFRESH_IP_MAX, 1500),
  authForgotPasswordWindowMs: toPositiveInt(process.env.RATE_LIMIT_AUTH_FORGOT_PASSWORD_WINDOW_MS, 15 * 60 * 1000),
  authForgotPasswordMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_FORGOT_PASSWORD_MAX, 20),
  // Reset emails per target account (all IPs). Excess requests still get the
  // generic response but send nothing, so this cannot reveal account existence.
  authForgotPasswordAccountWindowMs: toPositiveInt(process.env.RATE_LIMIT_AUTH_FORGOT_PASSWORD_ACCOUNT_WINDOW_MS, 60 * 60 * 1000),
  authForgotPasswordAccountMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_FORGOT_PASSWORD_ACCOUNT_MAX, 3),
  authResetPasswordWindowMs: toPositiveInt(process.env.RATE_LIMIT_AUTH_RESET_PASSWORD_WINDOW_MS, 15 * 60 * 1000),
  authResetPasswordMax: toPositiveInt(process.env.RATE_LIMIT_AUTH_RESET_PASSWORD_MAX, 10),
  superAdminAuthLoginWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_AUTH_LOGIN_WINDOW_MS, 15 * 60 * 1000),
  // Super admin: failed attempts per IP, and all attempts per IP.
  superAdminAuthLoginMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_AUTH_LOGIN_MAX, 5),
  superAdminAuthLoginAttemptMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_AUTH_LOGIN_ATTEMPT_MAX, 20),
  // Known campus/lab egress IPs or CIDRs (comma separated). Exempt ONLY from the
  // per-IP student/admin login and refresh ceilings, so one bad actor behind a
  // shared NAT cannot lock a whole exam hall out. Per-account lockout still
  // applies. Never applied to super admin login.
  authTrustedNetworks: parseOrigins(process.env.RATE_LIMIT_AUTH_TRUSTED_NETWORKS),
  superAdminPasswordResetWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_PASSWORD_RESET_WINDOW_MS, 60 * 60 * 1000),
  superAdminPasswordResetMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_PASSWORD_RESET_MAX, 3),
  examWriteWindowMs: legacyExamWriteWindowMs,
  examWriteMax: legacyExamWriteMax,
  examAnswerWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_ANSWER_WINDOW_MS, legacyExamWriteWindowMs),
  examAnswerMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_ANSWER_MAX, legacyExamWriteMax),
  examHeartbeatWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_HEARTBEAT_WINDOW_MS, 60 * 1000),
  examHeartbeatMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_HEARTBEAT_MAX, 30),
  examViolationWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_VIOLATION_WINDOW_MS, 60 * 1000),
  examViolationMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_VIOLATION_MAX, 12),
  examSubmitWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_SUBMIT_WINDOW_MS, 15 * 1000),
  examSubmitMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_SUBMIT_MAX, 3),
  examStartWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_START_WINDOW_MS, 60 * 1000),
  examStartMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_START_MAX, 20),
  examListWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_LIST_WINDOW_MS, 30 * 1000),
  examListMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_LIST_MAX, 20),
  examSessionWindowMs: toPositiveInt(process.env.RATE_LIMIT_EXAM_SESSION_WINDOW_MS, 30 * 1000),
  examSessionMax: toPositiveInt(process.env.RATE_LIMIT_EXAM_SESSION_MAX, 30),
  eventRegisterWindowMs: toPositiveInt(process.env.RATE_LIMIT_EVENT_REGISTER_WINDOW_MS, 60 * 1000),
  eventRegisterMax: toPositiveInt(process.env.RATE_LIMIT_EVENT_REGISTER_MAX, 6),
  studentReportWindowMs: toPositiveInt(process.env.RATE_LIMIT_STUDENT_REPORT_WINDOW_MS, 60 * 1000),
  studentReportMax: toPositiveInt(process.env.RATE_LIMIT_STUDENT_REPORT_MAX, 10),
  generalApiWindowMs: toPositiveInt(process.env.RATE_LIMIT_GENERAL_API_WINDOW_MS, 60 * 1000),
  generalApiMax: toPositiveInt(process.env.RATE_LIMIT_GENERAL_API_MAX, 240),
  superAdminApiWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_API_WINDOW_MS, 60 * 1000),
  superAdminApiMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_API_MAX, 600),

  reportGenerationWindowMs: toPositiveInt(process.env.RATE_LIMIT_REPORT_GENERATION_WINDOW_MS, 60 * 1000),
  reportGenerationMax: toPositiveInt(process.env.RATE_LIMIT_REPORT_GENERATION_MAX, 10),
  adminReportReadWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_REPORT_READ_WINDOW_MS, 30 * 1000),
  adminReportReadMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_REPORT_READ_MAX, 20),
  // Anomaly review mutates integrity state and is audit-logged, so it gets its
  // own ceiling rather than riding the (much looser) read limiter.
  adminAnomalyReviewWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ANOMALY_REVIEW_WINDOW_MS, 60 * 1000),
  adminAnomalyReviewMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ANOMALY_REVIEW_MAX, 20),
  superAdminMonitoringWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_MONITORING_WINDOW_MS, 60 * 1000),
  superAdminMonitoringMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_ADMIN_MONITORING_MAX, 60),
  adminTestListWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_LIST_WINDOW_MS, 30 * 1000),
  adminTestListMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_LIST_MAX, 30),
  adminTestCreateWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_CREATE_WINDOW_MS, 60 * 1000),
  adminTestCreateMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_CREATE_MAX, 8),
  adminTestUpdateWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_UPDATE_WINDOW_MS, 60 * 1000),
  adminTestUpdateMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_UPDATE_MAX, 20),
  adminTestPublishWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_PUBLISH_WINDOW_MS, 60 * 1000),
  adminTestPublishMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_PUBLISH_MAX, 6),
  adminTestCloneWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_CLONE_WINDOW_MS, 60 * 1000),
  adminTestCloneMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_CLONE_MAX, 5),
  adminTestMonitoringWriteWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_MONITORING_WRITE_WINDOW_MS, 60 * 1000),
  adminTestMonitoringWriteMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_TEST_MONITORING_WRITE_MAX, 20),
  adminQuestionBankBulkImportWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_QUESTION_BANK_BULK_IMPORT_WINDOW_MS, 5 * 60 * 1000),
  adminQuestionBankBulkImportMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_QUESTION_BANK_BULK_IMPORT_MAX, 5),
  adminBatchGuardWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_BATCH_GUARD_WINDOW_MS, 60 * 1000),
  adminBatchGuardMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_BATCH_GUARD_MAX, 12),
  superReportWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_REPORT_WINDOW_MS, 60 * 1000),
  superReportMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_REPORT_MAX, 20),
  superReportReadWindowMs: toPositiveInt(process.env.RATE_LIMIT_SUPER_REPORT_READ_WINDOW_MS, 60 * 1000),
  superReportReadMax: toPositiveInt(process.env.RATE_LIMIT_SUPER_REPORT_READ_MAX, 180),
  leaderboardWindowMs: toPositiveInt(process.env.RATE_LIMIT_LEADERBOARD_WINDOW_MS, 30 * 1000),
  leaderboardMax: toPositiveInt(process.env.RATE_LIMIT_LEADERBOARD_MAX, 20),
  searchWindowMs: toPositiveInt(process.env.RATE_LIMIT_SEARCH_WINDOW_MS, 30 * 1000),
  searchMax: toPositiveInt(process.env.RATE_LIMIT_SEARCH_MAX, 30),
  collegeAdminApiWindowMs: toPositiveInt(process.env.RATE_LIMIT_COLLEGE_ADMIN_API_WINDOW_MS, 60 * 1000),
  collegeAdminApiMax: toPositiveInt(process.env.RATE_LIMIT_COLLEGE_ADMIN_API_MAX, 180),
  adminEntityReadWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ENTITY_READ_WINDOW_MS, 30 * 1000),
  adminEntityReadMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ENTITY_READ_MAX, 40),
  adminEntityWriteWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ENTITY_WRITE_WINDOW_MS, 60 * 1000),
  adminEntityWriteMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ENTITY_WRITE_MAX, 20),
  adminAnalyticsReadWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ANALYTICS_READ_WINDOW_MS, 30 * 1000),
  adminAnalyticsReadMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_ANALYTICS_READ_MAX, 20),
  adminSettingsWindowMs: toPositiveInt(process.env.RATE_LIMIT_ADMIN_SETTINGS_WINDOW_MS, 60 * 1000),
  adminSettingsMax: toPositiveInt(process.env.RATE_LIMIT_ADMIN_SETTINGS_MAX, 12),
  resourceDownloadWindowMs: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_DOWNLOAD_WINDOW_MS, 60 * 1000),
  resourceDownloadMax: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_DOWNLOAD_MAX, 20),
  resourceSearchWindowMs: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_SEARCH_WINDOW_MS, 60 * 1000),
  resourceSearchMax: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_SEARCH_MAX, 60),
  resourceUploadWindowMs: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_UPLOAD_WINDOW_MS, 60 * 1000),
  resourceUploadMax: toPositiveInt(process.env.RATE_LIMIT_RESOURCE_UPLOAD_MAX, 10),
  // Socket.IO handshakes: failed (unauthenticated) handshakes per client IP,
  // and successful connections per user (reconnect-loop / token-replay guard).
  socketAuthFailureWindowMs: toPositiveInt(process.env.RATE_LIMIT_SOCKET_AUTH_FAILURE_WINDOW_MS, 5 * 60 * 1000),
  socketAuthFailureMax: toPositiveInt(process.env.RATE_LIMIT_SOCKET_AUTH_FAILURE_MAX, 60),
  socketConnectWindowMs: toPositiveInt(process.env.RATE_LIMIT_SOCKET_CONNECT_WINDOW_MS, 60 * 1000),
  socketConnectMax: toPositiveInt(process.env.RATE_LIMIT_SOCKET_CONNECT_MAX, 30),
  metricsTopNDefault: toPositiveInt(process.env.RATE_LIMIT_METRICS_TOP_N_DEFAULT, 10),
};

const responseCache = {
  enabled: toBoolean(process.env.RESPONSE_CACHE_ENABLED, true),
  adminReportsTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_ADMIN_REPORTS_TTL_SECONDS, 30),
  adminSearchTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_ADMIN_SEARCH_TTL_SECONDS, 10),
  adminCollectionsTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_ADMIN_COLLECTIONS_TTL_SECONDS, 20),
  adminAnalyticsTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_ADMIN_ANALYTICS_TTL_SECONDS, 30),
  superAnalyticsTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_SUPER_ANALYTICS_TTL_SECONDS, 30),
  studentDashboardTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_STUDENT_DASHBOARD_TTL_SECONDS, 15),
  studentTestsTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_STUDENT_TESTS_TTL_SECONDS, 20),
  adminDashboardTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_ADMIN_DASHBOARD_TTL_SECONDS, 20),
  superDashboardTtlSeconds: toPositiveInt(process.env.RESPONSE_CACHE_SUPER_DASHBOARD_TTL_SECONDS, 20),
};

const database = {
  maxPoolSize: toPositiveInt(process.env.MONGODB_MAX_POOL_SIZE, 20),
  minPoolSize: toPositiveInt(process.env.MONGODB_MIN_POOL_SIZE, 2),
  // Fail fast (503) instead of hanging requests for the driver default of 30s
  // when MongoDB is unreachable.
  serverSelectionTimeoutMs: toPositiveInt(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS, 5_000),
  readinessTimeoutMs: toPositiveInt(process.env.READINESS_CHECK_TIMEOUT_MS, 2_000),
  relationFilterMaxCandidates: toPositiveInt(
    process.env.DB_RELATION_FILTER_MAX_CANDIDATES,
    nodeEnv === "production" ? 5000 : 50000
  ),
  relationFilterBatchSize: toPositiveInt(process.env.DB_RELATION_FILTER_BATCH_SIZE, 500),
};

const redis = {
  enabled: toBoolean(process.env.REDIS_ENABLED, nodeEnv !== "development" && nodeEnv !== "test"),
  // REDIS_ENABLED=false turns Redis off even when REDIS_URL is set.
  explicitlyDisabled: toBoolean(process.env.REDIS_ENABLED, true) === false,
  connectTimeoutMs: toPositiveInt(process.env.REDIS_CONNECT_TIMEOUT_MS, 10_000),
  // Upper bound for a single command on the shared client (rate limits, cache,
  // locks). A stalled Redis must not stall API requests.
  commandTimeoutMs: toPositiveInt(process.env.REDIS_COMMAND_TIMEOUT_MS, 1_000),
  // Production readiness requires Redis: rate limiting and access-token revocation use
  // Redis as shared security state, so the instance must not receive traffic
  // while Redis is unavailable.
  requiredForReadiness: nodeEnv === "production" || toBoolean(process.env.REDIS_REQUIRED_FOR_READINESS, false),
  keepAliveMs: toPositiveInt(process.env.REDIS_KEEP_ALIVE_MS, 30_000),
  maxRetryDelayMs: toPositiveInt(process.env.REDIS_MAX_RETRY_DELAY_MS, 2_000),
  maxMemory: process.env.REDIS_MAXMEMORY || "",
  maxMemoryPolicy: process.env.REDIS_MAXMEMORY_POLICY || "",
  queueEnabled: toBoolean(process.env.REDIS_QUEUE_ENABLED, nodeEnv !== "development" && nodeEnv !== "test"),
};

// HTTP server timeouts. keepAliveTimeout must exceed the upstream keepalive
// timeout of the NGINX in front (60s default) or NGINX reuses sockets Node has
// already closed and returns sporadic 502s under load.
// Report rendering budget. Compared against httpServer.shutdownTimeoutMs by
// prod-readiness-check.js so a deploy cannot force-exit a Puppeteer render.
const reportPdfTimeoutMs = toPositiveInt(process.env.REPORT_PDF_TIMEOUT_MS, 20_000);

const httpServer = {
  keepAliveTimeoutMs: toPositiveInt(process.env.HTTP_KEEP_ALIVE_TIMEOUT_MS, 65_000),
  headersTimeoutMs: toPositiveInt(process.env.HTTP_HEADERS_TIMEOUT_MS, 66_000),
  requestTimeoutMs: toPositiveInt(process.env.HTTP_REQUEST_TIMEOUT_MS, 120_000),
  shutdownTimeoutMs: toPositiveInt(process.env.SHUTDOWN_TIMEOUT_MS, 25_000),
};

const metrics = {
  enabled: toBoolean(process.env.METRICS_ENABLED, nodeEnv === "production"),
  token: process.env.METRICS_TOKEN || "",
};

const loginLockout = {
  maxAttempts: toPositiveInt(process.env.LOGIN_LOCKOUT_MAX_ATTEMPTS, 5),
  // Per-account ceiling across all IPs (distributed guessing guard).
  accountMaxAttempts: toPositiveInt(process.env.LOGIN_LOCKOUT_ACCOUNT_MAX_ATTEMPTS, 25),
  windowMs: toPositiveInt(process.env.LOGIN_LOCKOUT_WINDOW_MS, 15 * 60 * 1000),
  baseLockoutMs: toPositiveInt(process.env.LOGIN_LOCKOUT_BASE_LOCKOUT_MS, 5 * 60 * 1000),
  maxLockoutMs: toPositiveInt(process.env.LOGIN_LOCKOUT_MAX_LOCKOUT_MS, 30 * 60 * 1000),
};

const email = {
  resendApiKey: process.env.RESEND_API_KEY || "",
  resendFromEmail: process.env.RESEND_FROM_EMAIL || "noreply@analyticsedify.com",
  resendFromName: process.env.RESEND_FROM_NAME || "Analytics Edify",
};

const resourceUpload = {
  root: process.env.RESOURCE_UPLOAD_ROOT || "uploads/resources",
  maxFileSizeBytes: toPositiveInt(process.env.RESOURCE_MAX_FILE_SIZE_BYTES, 50 * 1024 * 1024),
};

const backupRoot = process.env.BACKUP_ROOT || "/var/backups/lms-portal";

const operations = {
  backupRoot,
  uploadsBackupRoot: process.env.UPLOADS_BACKUP_ROOT || `${backupRoot}/uploads`,
  backupMaxAgeHours: toPositiveInt(process.env.BACKUP_MAX_AGE_HOURS, 26),
  uploadDiskWarningPercent: toPositiveInt(process.env.UPLOAD_DISK_WARNING_PERCENT, 80),
  uploadDiskCriticalPercent: toPositiveInt(process.env.UPLOAD_DISK_CRITICAL_PERCENT, 90),
  uploadTmpMaxAgeHours: toPositiveInt(process.env.UPLOAD_TMP_MAX_AGE_HOURS, 24),
};

const uploadScan = {
  enabled: toBoolean(process.env.UPLOAD_AV_SCAN_ENABLED, false),
  required: toBoolean(process.env.UPLOAD_AV_SCAN_REQUIRED, nodeEnv === "production"),
  host: process.env.CLAMAV_HOST || "clamav",
  port: toPositiveInt(process.env.CLAMAV_PORT, 3310),
  timeoutMs: toPositiveInt(process.env.CLAMAV_TIMEOUT_MS, 15_000),
};

// Web/worker split: every replica still enqueues jobs (BullMQ producer), but
// only replicas with WORKER_ENABLED=true consume them and run queue recovery.
// Defaults to true so single-instance, PM2, dev, and test runs keep working.
const worker = {
  enabled: toBoolean(process.env.WORKER_ENABLED, true),
};

const passout = {
  eligibilityDay: Math.max(1, Math.min(31, toPositiveInt(process.env.PASSOUT_ELIGIBILITY_DAY, 1))),
  sweepIntervalMs: toPositiveInt(process.env.PASSOUT_SWEEP_INTERVAL_MS, 15 * 60 * 1000),
  approvalRequired: toBoolean(process.env.PASSOUT_APPROVAL_REQUIRED, true),
};

const normalizeUrlBase = (value) => String(value || "").trim().replace(/\/+$/, "");
const getUrlOrigin = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
};

// Smoke mode allows a loopback frontend only.
const allowLocalProductionSmoke = String(nodeEnv).trim().toLowerCase() === "production" &&
  toBoolean(process.env.ALLOW_LOCAL_PRODUCTION_SMOKE, false);
const isProductionEnv = String(nodeEnv).trim().toLowerCase() === "production";
const isLocalDevEnv = ["development", "test"].includes(String(process.env.NODE_ENV || "").trim());

const configuredPasswordResetMode = String(process.env.PASSWORD_RESET_DELIVERY_MODE || "").trim().toLowerCase();
const normalizedPasswordResetMode =
  configuredPasswordResetMode === "webhook" && email.resendApiKey
    ? "resend"
    : configuredPasswordResetMode;
const resolvedPasswordResetMode =
  normalizedPasswordResetMode || (email.resendApiKey ? "resend" : (isLocalDevEnv ? "response" : "resend"));

// "response" mode hands the raw reset token back in the HTTP response body, so
// anyone who can trigger a reset for a victim's address walks straight into a
// full account takeover. It exists purely so a developer without an email
// provider can test the flow.
if (resolvedPasswordResetMode === "response" && !isLocalDevEnv) {
  throw new Error(
    "PASSWORD_RESET_DELIVERY_MODE=response returns password-reset tokens in the " +
      `API response and is only allowed in development or test (current: "${nodeEnv}"). ` +
      "Configure PASSWORD_RESET_DELIVERY_MODE=resend (or webhook) and set RESEND_API_KEY."
  );
}

const legacyPasswordResetUrl = process.env.PASSWORD_RESET_FRONTEND_URL || "";
const passwordResetBaseUrl = normalizeUrlBase(
  process.env.PASSWORD_RESET_FRONTEND_BASE_URL ||
  getUrlOrigin(legacyPasswordResetUrl) ||
  frontendOrigins[0] ||
  "http://localhost:5173"
);

const passwordReset = {
  tokenTtlMinutes: toPositiveInt(process.env.PASSWORD_RESET_TOKEN_TTL_MINUTES, 30),
  deliveryMode: resolvedPasswordResetMode,
  frontendUrl: legacyPasswordResetUrl || `${passwordResetBaseUrl}/reset-password`,
  resetUrls: {
    student: process.env.PASSWORD_RESET_STUDENT_FRONTEND_URL || legacyPasswordResetUrl || `${passwordResetBaseUrl}/reset-password`,
    admin: process.env.PASSWORD_RESET_ADMIN_FRONTEND_URL || `${passwordResetBaseUrl}/admin/reset-password`,
    "college-admin": process.env.PASSWORD_RESET_COLLEGE_ADMIN_FRONTEND_URL || `${passwordResetBaseUrl}/college-admin/reset-password`,
    "super-admin": process.env.PASSWORD_RESET_SUPER_ADMIN_FRONTEND_URL || `${passwordResetBaseUrl}/super-admin/reset-password`,
  },
  // Never echo reset tokens from production APIs. Local dev may opt in.
  returnToken: !isProductionEnv && isLocalDevEnv && toBoolean(process.env.PASSWORD_RESET_RETURN_TOKEN, false),
};

// Production must not start with settings that disable shared security state or
// serve authentication cookies over an insecure origin. Keep errors generic;
// never echo configured URLs, usernames, or secrets into startup logs.
if (String(nodeEnv).trim().toLowerCase() === "production") {
  if (!redis.enabled || redis.explicitlyDisabled) throw new Error("REDIS_ENABLED must be true in production");
  let mongoUrl;
  try { mongoUrl = new URL(process.env.MONGODB_URI); } catch { mongoUrl = null; }
  if (!mongoUrl || !["mongodb:", "mongodb+srv:"].includes(mongoUrl.protocol) || !mongoUrl.username || !mongoUrl.password) {
    throw new Error("MONGODB_URI must be a valid authenticated MongoDB connection string in production");
  }
  if (isWeakProductionSecret(jwtAccessSecret) || isWeakProductionSecret(jwtRefreshSecret)) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be strong, unique production secrets");
  }
  if (isWeakProductionSecret(mongoUrl.password, 24)) throw new Error("MONGODB_URI must use a strong production password");
  if (!mongoUrl.searchParams.get("replicaSet")) throw new Error("MONGODB_URI must specify replicaSet in production");
  let redisUrl;
  try { redisUrl = new URL(process.env.REDIS_URL || ""); } catch { redisUrl = null; }
  if (!redisUrl || !["redis:", "rediss:"].includes(redisUrl.protocol) || !redisUrl.password) {
    throw new Error("REDIS_URL must be authenticated and use redis:// or rediss:// in production");
  }
  if (isWeakProductionSecret(redisUrl.password, 24)) throw new Error("REDIS_URL must use a strong production password");
  if (metrics.enabled && isWeakProductionSecret(metrics.token)) {
    throw new Error("METRICS_TOKEN must be set and at least 32 characters when metrics are enabled in production");
  }
  if (frontendOrigins.length === 0 || frontendOrigins.some((origin) => {
    try {
      const parsed = new URL(origin);
      const localHost = ["localhost", "127.0.0.1", "0.0.0.0"].includes(parsed.hostname);
      return allowLocalProductionSmoke
        ? (!localHost && parsed.protocol !== "https:")
        : (parsed.protocol !== "https:" || localHost);
    } catch { return true; }
  })) throw new Error("FRONTEND_ORIGIN must contain valid HTTPS origins in production");
  if (process.env.AUTH_COOKIE_SECURE !== "true") throw new Error("AUTH_COOKIE_SECURE=true is required in production");
  const sameSite = String(process.env.AUTH_COOKIE_SAMESITE || "strict").trim().toLowerCase();
  if (!["strict", "lax", "none"].includes(sameSite)) throw new Error("AUTH_COOKIE_SAMESITE must be strict, lax, or none in production");
  if (passwordReset.deliveryMode !== "resend") {
    throw new Error("PASSWORD_RESET_DELIVERY_MODE must be resend in production; webhook delivery is not implemented");
  }
  if (toBoolean(process.env.PASSWORD_RESET_RETURN_TOKEN, false)) {
    throw new Error("PASSWORD_RESET_RETURN_TOKEN must be false in production");
  }
  if (!allowLocalProductionSmoke && Object.values(passwordReset.resetUrls).some((url) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol !== "https:" || !frontendOrigins.includes(parsed.origin) || !!parsed.username || !!parsed.password;
    } catch { return true; }
  })) throw new Error("Reset links must target a configured HTTPS frontend origin");
  if (process.env.TRUST_PROXY === undefined || String(process.env.TRUST_PROXY).trim() === "") {
    throw new Error("TRUST_PROXY must be explicitly set in production");
  }
  if (passwordReset.deliveryMode === "resend" && !email.resendApiKey) {
    throw new Error("RESEND_API_KEY is required when production password reset delivery uses resend");
  }
}

module.exports = {
  port: Number(process.env.PORT || 5000),
  nodeEnv,
  mongoUri: process.env.MONGODB_URI,
  mongoDbName: process.env.MONGODB_DB_NAME || "lms_portal",
  requestBodyLimit: process.env.REQUEST_BODY_LIMIT || "5mb",
  trustProxy,
  jwtAccessSecret,
  jwtRefreshSecret,
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
  frontendOrigin: frontendOrigins[0] || "http://localhost:5173",
  frontendOrigins,
  redisUrl: process.env.REDIS_URL || "",
  redis,
  metrics,
  loginLockout,
  email,
  resourceUpload,
  operations,
  uploadScan,
  passwordReset,
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || "",
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || "",
  cloudinaryFolder: process.env.CLOUDINARY_FOLDER || "lms-portal",
  rateLimit,
  responseCache,
  database,
  httpServer,
  reportPdfTimeoutMs,
  worker,
  passout,
};
