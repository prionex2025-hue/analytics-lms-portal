const mongoose = require("mongoose");
const env = require("./env");
const { SYSTEM_DEFAULT_TEST_SETTINGS } = require("../services/test-config.service");

const uri = env.mongoUri;
if (!uri) {
  throw new Error("MONGODB_URI is required");
}

let db;
let connectPromise = null;

const MODEL_TO_COLLECTION = {
  college: "college",
  superAdmin: "superAdmin",
  superAdminRefreshToken: "superAdminRefreshToken",
  passwordResetToken: "passwordResetToken",
  department: "department",
  batch: "batch",
  admin: "admin",
  user: "user",
  student: "student",
  test: "test",
  question: "question",
  questionBank: "questionBank",
  subject: "subject",
  resource: "resource",
  resourceView: "resourceView",
  resourceDownload: "resourceDownload",
  cloneMapping: "cloneMapping",
  submission: "submission",
  attempt: "attempt",
  answer: "answer",
  violation: "violation",
  event: "event",
  studentRefreshToken: "studentRefreshToken",
  adminRefreshToken: "adminRefreshToken",
  testSession: "testSession",
  testInstructionAgreement: "testInstructionAgreement",
  testBatch: "testBatch",
  studentPassoutCohort: "studentPassoutCohort",
  passoutJob: "passoutJob",
  studentStatusEvent: "studentStatusEvent",
  reportJob: "reportJob",
  superReportJob: "superReportJob",
  platformSetting: "platformSetting",
  auditLog: "auditLog",
  degreeType: "degreeType",
  programme: "programme",
  curriculumVersion: "curriculumVersion",
  academicYear: "academicYear",
  academicTerm: "academicTerm",
  section: "section",
  enrollment: "enrollment",
  enrollmentStatusEvent: "enrollmentStatusEvent",
  subscription: "subscription",
  roleAssignment: "roleAssignment",
  academicMigrationReview: "academicMigrationReview",
};

const RELATIONS = {
  college: {
    departments: { model: "department", type: "many", sourceField: "id", targetField: "collegeId" },
    programmes: { model: "programme", type: "many", sourceField: "id", targetField: "collegeId" },
    curriculumVersions: { model: "curriculumVersion", type: "many", sourceField: "id", targetField: "collegeId" },
    academicYears: { model: "academicYear", type: "many", sourceField: "id", targetField: "collegeId" },
    academicTerms: { model: "academicTerm", type: "many", sourceField: "id", targetField: "collegeId" },
    sections: { model: "section", type: "many", sourceField: "id", targetField: "collegeId" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "collegeId" },
    subscriptions: { model: "subscription", type: "many", sourceField: "id", targetField: "collegeId" },
    roleAssignments: { model: "roleAssignment", type: "many", sourceField: "id", targetField: "collegeId" },
    migrationReviews: { model: "academicMigrationReview", type: "many", sourceField: "id", targetField: "collegeId" },
    admins: { model: "admin", type: "many", sourceField: "id", targetField: "collegeId" },
    students: { model: "student", type: "many", sourceField: "id", targetField: "collegeId" },
    passoutCohorts: { model: "studentPassoutCohort", type: "many", sourceField: "id", targetField: "collegeId" },
    studentStatusEvents: { model: "studentStatusEvent", type: "many", sourceField: "id", targetField: "collegeId" },
    reportJobs: { model: "reportJob", type: "many", sourceField: "id", targetField: "collegeId" },
    auditLogs: { model: "auditLog", type: "many", sourceField: "id", targetField: "collegeId" },
    events: { model: "event", type: "many", sourceField: "id", targetField: "collegeId" },
    tests: { model: "test", type: "many", sourceField: "id", targetField: "collegeId" },
    submissions: { model: "submission", type: "many", sourceField: "id", targetField: "collegeId" },
    questionBankItems: { model: "questionBank", type: "many", sourceField: "id", targetField: "collegeId" },
    subjects: { model: "subject", type: "many", sourceField: "id", targetField: "collegeId" },
    resources: { model: "resource", type: "many", sourceField: "id", targetField: "collegeId" },
    batches: { model: "batch", type: "many", sourceField: "id", targetField: "collegeId" },
  },
  superAdmin: {
    refreshTokens: { model: "superAdminRefreshToken", type: "many", sourceField: "id", targetField: "superAdminId" },
    reportJobs: { model: "superReportJob", type: "many", sourceField: "id", targetField: "initiatedById" },
    auditLogs: { model: "auditLog", type: "many", sourceField: "id", targetField: "superAdminId" },
    settings: { model: "platformSetting", type: "many", sourceField: "id", targetField: "updatedById" },
    questionBankItems: { model: "questionBank", type: "many", sourceField: "id", targetField: "createdBySuperAdminId" },
    createdSubjects: { model: "subject", type: "many", sourceField: "id", targetField: "createdBySuperAdminId" },
  },
  superAdminRefreshToken: {
    superAdmin: { model: "superAdmin", type: "one", sourceField: "superAdminId", targetField: "id" },
  },
  passwordResetToken: {},
  department: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    programmes: { model: "programme", type: "many", sourceField: "id", targetField: "departmentId" },
    sections: { model: "section", type: "many", sourceField: "id", targetField: "departmentId" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "departmentId" },
    batches: { model: "batch", type: "many", sourceField: "id", targetField: "departmentId" },
    admins: { model: "admin", type: "many", sourceField: "id", targetField: "departmentId" },
    students: { model: "student", type: "many", sourceField: "id", targetField: "departmentId" },
    tests: { model: "test", type: "many", sourceField: "id", targetField: "departmentId" },
  },
  degreeType: {
    programmes: { model: "programme", type: "many", sourceField: "id", targetField: "degreeTypeId" },
  },
  programme: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    degreeType: { model: "degreeType", type: "one", sourceField: "degreeTypeId", targetField: "id" },
    curriculumVersions: { model: "curriculumVersion", type: "many", sourceField: "id", targetField: "programmeId" },
    batches: { model: "batch", type: "many", sourceField: "id", targetField: "programmeId" },
    sections: { model: "section", type: "many", sourceField: "id", targetField: "programmeId" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "programmeId" },
    academicTerms: { model: "academicTerm", type: "many", sourceField: "id", targetField: "programmeId" },
  },
  curriculumVersion: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    programme: { model: "programme", type: "one", sourceField: "programmeId", targetField: "id" },
    batches: { model: "batch", type: "many", sourceField: "id", targetField: "curriculumVersionId" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "curriculumVersionId" },
  },
  academicYear: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    academicTerms: { model: "academicTerm", type: "many", sourceField: "id", targetField: "academicYearId" },
  },
  academicTerm: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    academicYear: { model: "academicYear", type: "one", sourceField: "academicYearId", targetField: "id" },
    programme: { model: "programme", type: "one", sourceField: "programmeId", targetField: "id" },
  },
  section: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    programme: { model: "programme", type: "one", sourceField: "programmeId", targetField: "id" },
    batch: { model: "batch", type: "one", sourceField: "batchId", targetField: "id" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "sectionId" },
  },
  enrollment: {
    student: { model: "student", type: "one", sourceField: "studentId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    programme: { model: "programme", type: "one", sourceField: "programmeId", targetField: "id" },
    curriculumVersion: { model: "curriculumVersion", type: "one", sourceField: "curriculumVersionId", targetField: "id" },
    batch: { model: "batch", type: "one", sourceField: "batchId", targetField: "id" },
    section: { model: "section", type: "one", sourceField: "sectionId", targetField: "id" },
    statusEvents: { model: "enrollmentStatusEvent", type: "many", sourceField: "id", targetField: "enrollmentId" },
  },
  enrollmentStatusEvent: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    enrollment: { model: "enrollment", type: "one", sourceField: "enrollmentId", targetField: "id" },
    student: { model: "student", type: "one", sourceField: "studentId", targetField: "id" },
  },
  subscription: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
  },
  roleAssignment: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
  },
  academicMigrationReview: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
  },
  batch: {
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    departments: { model: "department", type: "many", sourceField: "departmentIds", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    programme: { model: "programme", type: "one", sourceField: "programmeId", targetField: "id" },
    curriculumVersion: { model: "curriculumVersion", type: "one", sourceField: "curriculumVersionId", targetField: "id" },
    sections: { model: "section", type: "many", sourceField: "id", targetField: "batchId" },
    enrollments: { model: "enrollment", type: "many", sourceField: "id", targetField: "batchId" },
    students: { model: "student", type: "many", sourceField: "id", targetField: "batchIds" },
    tests: { model: "test", type: "many", sourceField: "id", targetField: "batchId" },
    testAssignments: { model: "testBatch", type: "many", sourceField: "id", targetField: "batchId" },
  },
  admin: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    createdTests: { model: "test", type: "many", sourceField: "id", targetField: "createdByAdminId" },
    questionBankItems: { model: "questionBank", type: "many", sourceField: "id", targetField: "createdByAdminId" },
    createdSubjects: { model: "subject", type: "many", sourceField: "id", targetField: "createdByAdminId" },
    events: { model: "event", type: "many", sourceField: "id", targetField: "createdByAdminId" },
    refreshTokens: { model: "adminRefreshToken", type: "many", sourceField: "id", targetField: "adminId" },
    reportJobs: { model: "reportJob", type: "many", sourceField: "id", targetField: "adminId" },
    auditLogs: { model: "auditLog", type: "many", sourceField: "id", targetField: "adminId" },
  },
  student: {
    batches: { model: "batch", type: "many", sourceField: "batchIds", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    submissions: { model: "submission", type: "many", sourceField: "id", targetField: "userId" },
    passoutCohort: { model: "studentPassoutCohort", type: "one", sourceField: "passoutCohortId", targetField: "id" },
    refreshTokens: { model: "studentRefreshToken", type: "many", sourceField: "id", targetField: "userId" },
    testSessions: { model: "testSession", type: "many", sourceField: "id", targetField: "userId" },
  },
  test: {
    createdByAdmin: { model: "admin", type: "one", sourceField: "createdByAdminId", targetField: "id" },
    batch: { model: "batch", type: "one", sourceField: "batchId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    batchAssignments: { model: "testBatch", type: "many", sourceField: "id", targetField: "testId" },
    questions: { model: "question", type: "many", sourceField: "id", targetField: "testId" },
    submissions: { model: "submission", type: "many", sourceField: "id", targetField: "testId" },
    testSessions: { model: "testSession", type: "many", sourceField: "id", targetField: "testId" },
    auditLogs: { model: "auditLog", type: "many", sourceField: "id", targetField: "testId" },
  },
  question: {
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
    answers: { model: "answer", type: "many", sourceField: "id", targetField: "questionId" },
  },
  questionBank: {
    createdByAdmin: { model: "admin", type: "one", sourceField: "createdByAdminId", targetField: "id" },
    createdBySuperAdmin: { model: "superAdmin", type: "one", sourceField: "createdBySuperAdminId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    subjectRef: { model: "subject", type: "one", sourceField: "subjectId", targetField: "id" },
  },
  subject: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    createdByAdmin: { model: "admin", type: "one", sourceField: "createdByAdminId", targetField: "id" },
    createdBySuperAdmin: { model: "superAdmin", type: "one", sourceField: "createdBySuperAdminId", targetField: "id" },
    resources: { model: "resource", type: "many", sourceField: "id", targetField: "subjectId" },
  },
  resource: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    subjectRef: { model: "subject", type: "one", sourceField: "subjectId", targetField: "id" },
    views: { model: "resourceView", type: "many", sourceField: "id", targetField: "resourceId" },
    downloads: { model: "resourceDownload", type: "many", sourceField: "id", targetField: "resourceId" },
  },
  resourceView: {
    resource: { model: "resource", type: "one", sourceField: "resourceId", targetField: "id" },
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
  },
  resourceDownload: {
    resource: { model: "resource", type: "one", sourceField: "resourceId", targetField: "id" },
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
  },
  submission: {
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    passoutCohort: { model: "studentPassoutCohort", type: "one", sourceField: "passoutCohortId", targetField: "id" },
    answers: { model: "answer", type: "many", sourceField: "id", targetField: "submissionId" },
    violations: { model: "violation", type: "many", sourceField: "id", targetField: "submissionId" },
  },
  attempt: {
    student: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
    department: { model: "department", type: "one", sourceField: "departmentId", targetField: "id" },
  },
  answer: {
    submission: { model: "submission", type: "one", sourceField: "submissionId", targetField: "id" },
    question: { model: "question", type: "one", sourceField: "questionId", targetField: "id" },
  },
  violation: {
    submission: { model: "submission", type: "one", sourceField: "submissionId", targetField: "id" },
  },
  event: {
    createdByAdmin: { model: "admin", type: "one", sourceField: "createdByAdminId", targetField: "id" },
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
  },
  studentRefreshToken: {
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
  },
  adminRefreshToken: {
    admin: { model: "admin", type: "one", sourceField: "adminId", targetField: "id" },
  },
  testSession: {
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
  },
  testInstructionAgreement: {
    user: { model: "student", type: "one", sourceField: "userId", targetField: "id" },
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
  },
  testBatch: {
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
    batch: { model: "batch", type: "one", sourceField: "batchId", targetField: "id" },
  },
  studentPassoutCohort: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    students: { model: "student", type: "many", sourceField: "id", targetField: "passoutCohortId" },
    submissions: { model: "submission", type: "many", sourceField: "id", targetField: "passoutCohortId" },
  },
  studentStatusEvent: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    changedByAdmin: { model: "admin", type: "one", sourceField: "changedByAdminId", targetField: "id" },
    changedBySuperAdmin: { model: "superAdmin", type: "one", sourceField: "changedBySuperAdminId", targetField: "id" },
  },
  reportJob: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    admin: { model: "admin", type: "one", sourceField: "adminId", targetField: "id" },
  },
  superReportJob: {
    initiatedBy: { model: "superAdmin", type: "one", sourceField: "initiatedById", targetField: "id" },
  },
  platformSetting: {
    updatedBy: { model: "superAdmin", type: "one", sourceField: "updatedById", targetField: "id" },
  },
  auditLog: {
    college: { model: "college", type: "one", sourceField: "collegeId", targetField: "id" },
    admin: { model: "admin", type: "one", sourceField: "adminId", targetField: "id" },
    superAdmin: { model: "superAdmin", type: "one", sourceField: "superAdminId", targetField: "id" },
    test: { model: "test", type: "one", sourceField: "testId", targetField: "id" },
  },
};

const DEFAULTS = {
  college: {
    isActive: true,
    status: "ACTIVE",
    institutionType: null,
    affiliatedUniversity: null,
    officialEmail: null,
    officialPhone: null,
    website: null,
    logoUrl: null,
    address: null,
    timezone: "Asia/Kolkata",
    academicCalendarConfig: null,
    maxStudentCapacity: null,
    featurePermissions: {},
    subscriptionId: null,
  },
  superAdmin: { role: "SUPER_ADMIN", isActive: true },
  department: {
    code: null,
    category: null,
    description: null,
    hodName: null,
    maxStudentCapacity: null,
    status: "ACTIVE",
    accessStartAt: null,
    accessEndAt: null,
    isActive: true,
  },
  degreeType: {
    level: "UG",
    defaultDurationMonths: 48,
    defaultTermSystem: "SEMESTER",
    defaultTotalTerms: 8,
    isSystem: false,
    isActive: true,
  },
  programme: {
    specialization: null,
    academicLevel: "UG",
    termSystem: "SEMESTER",
    intakeCapacity: null,
    lateralEntryAllowed: false,
    status: "ACTIVE",
    admissionOpen: true,
  },
  curriculumVersion: { status: "ACTIVE", regulationYear: null, totalTerms: null, durationMonths: null, effectiveFrom: null, effectiveTo: null },
  academicYear: { startDate: null, endDate: null, isCurrent: false, status: "ACTIVE" },
  academicTerm: { programmeId: null, startDate: null, endDate: null, examStartDate: null, examEndDate: null, status: "PLANNED" },
  section: { capacity: null, status: "ACTIVE" },
  enrollment: {
    programmeId: null,
    curriculumVersionId: null,
    batchId: null,
    sectionId: null,
    admissionType: "REGULAR",
    admissionDate: null,
    currentTermNumber: 1,
    currentAcademicYearId: null,
    expectedGraduationDate: null,
    actualGraduationDate: null,
    status: "ACTIVE",
    isCurrent: true,
    migrationMeta: null,
  },
  enrollmentStatusEvent: { fromStatus: null, fromTermNumber: null, toTermNumber: null, reason: null, actorId: null, actorType: null, metadata: null },
  subscription: { departmentId: null, planName: null, graceUntil: null, maxStudents: null, features: {}, status: "ACTIVE", renewedFromId: null, notes: null, createdBy: null },
  roleAssignment: { departmentId: null, permissions: [], status: "ACTIVE", startsAt: null, endsAt: null },
  academicMigrationReview: { collegeId: null, entityId: null, payload: null, status: "PENDING", resolvedBy: null, resolvedAt: null },
  batch: { status: "ACTIVE", isArchived: false, isActive: true, programmeId: null, curriculumVersionId: null, admissionYear: null, expectedGraduationYear: null, startDate: null, expectedEndDate: null, maxStudents: null },
  admin: { role: "ADMIN", isActive: true },
  student: {
    role: "STUDENT",
    isActive: true,
    studentStatus: "ACTIVE",
    expectedPassoutMonth: 3,
    expectedPassoutYear: null,
    archivedAt: null,
    archivedBy: null,
    lifecycleStatus: "ACTIVE",
    disabledReason: null,
    disabledAt: null,
    passoutYear: null,
    passoutAt: null,
    passoutReason: null,
    lastPassoutYear: null,
    lastPassoutAt: null,
    passoutCohortId: null,
  },
  test: {
    status: "DRAFT",
    attemptsAllowed: 1,
    evaluationRule: "BEST_ATTEMPT",
    negativeMarkingEnabled: false,
    negativeMarks: 0,
    shuffleQuestions: false,
    shuffleAnswers: false,
    isPublished: false,
    testType: SYSTEM_DEFAULT_TEST_SETTINGS.testType,
    proctoringPreset: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringPreset,
    proctoringEnabled: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.enabled,
    restrictTabSwitch: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.tabSwitch === "monitored",
    restrictCopyPaste: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.copyPaste === "monitored",
    restrictRightClick: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.rightClickDisabled,
    requireFullscreen: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.fullscreenRequired,
    violationLimit: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.violationThreshold,
    monitorWindowBlur: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.windowBlur,
    detectScreenshot: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.screenshotDetection,
    detectDevtools: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.devtoolsDetection,
    autoNextSingle: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.autoNextSingle,
    paragraphWordLimit: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig.paragraphWordLimit,
    proctoringConfig: SYSTEM_DEFAULT_TEST_SETTINGS.proctoringConfig,
    isGlobal: false,
    assignedTo: [],
    instructions: null,
    assessmentFormat: "OPEN_TEST",
    modules: [],
  },
  question: { options: [], marks: 1, category: null },
  questionBank: { options: [], marks: 1, difficulty: "MEDIUM", category: null },
  subject: {},
  resource: {
    departmentIds: [],
    batchIds: [],
    studentIds: [],
    downloadCount: 0,
    viewCount: 0,
    tags: [],
    isActive: true,
  },
  resourceView: { viewedAt: () => new Date(), batchIds: [] },
  resourceDownload: { downloadedAt: () => new Date(), batchIds: [] },
  submission: {
    attemptNumber: 1,
    score: 0,
    accuracy: 0,
    status: "IN_PROGRESS",
    startedAt: () => new Date(),
    timeSpentSeconds: 0,
    violationCount: 0,
    agreedToInstructions: false,
    agreedAt: null,
  },
  attempt: {
    status: "IN_PROGRESS",
    connectionStatus: "ONLINE",
    answers: [],
    violationCount: 0,
  },
  answer: { markedForReview: false },
  event: { isGlobal: false },
  studentRefreshToken: {},
  adminRefreshToken: {},
  superAdminRefreshToken: {},
  passwordResetToken: {},
  testSession: { startedAt: () => new Date() },
  testInstructionAgreement: { agreedAt: () => new Date() },
  testBatch: {},
  studentPassoutCohort: { status: "PROCESSING", studentIds: [], departmentStats: [], batchStats: [] },
  passoutJob: {
    status: "QUEUED",
    scopeType: "INDIVIDUAL",
    selectedStudentIds: [],
    selectedBatchIds: [],
    successStudentIds: [],
    skippedStudentIds: [],
    failedStudentIds: [],
    failures: [],
    skips: [],
    progress: { processed: 0, total: 0, percent: 0 },
    policy: { inProgressAttemptPolicy: "SKIP", automatic: false },
  },
  studentStatusEvent: {},
  violation: { metadata: null },
  reportJob: { status: "QUEUED" },
  superReportJob: { status: "QUEUED" },
  platformSetting: {},
  auditLog: {},
};

const OBJECT_ID_FIELDS = new Set([
  "_id",
  "id",
  "collegeId",
  "departmentId",
  "departmentIds",
  "headId",
  "batchId",
  "batchIds",
  "assignedTo",
  "createdByAdminId",
  "createdBySuperAdminId",
  "subjectId",
  "resourceId",
  "uploadedBy",
  "studentIds",
  "sourceTestId",
  "clonedTestId",
  "targetCollegeId",
  "targetDepartmentId",
  "userId",
  "testId",
  "questionId",
  "submissionId",
  "adminId",
  "superAdminId",
  "principalId",
  "initiatedById",
  "updatedById",
  "promotedById",
  "passoutCohortId",
  "changedByAdminId",
  "changedBySuperAdminId",
  "archivedByAdminId",
  "archivedBySuperAdminId",
  "archivedBy",
  "degreeTypeId",
  "programmeId",
  "curriculumVersionId",
  "academicYearId",
  "sectionId",
  "enrollmentId",
  "subscriptionId",
  "currentAcademicYearId",
  "defaultCurriculumVersionId",
  "actorId",
  "resolvedBy",
  "renewedFromId",
  "createdBy",
  "hodUserId",
]);

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId);

const isObjectIdString = (value) => typeof value === "string" && mongoose.Types.ObjectId.isValid(value.trim());

const toObjectId = (value) => {
  if (value instanceof mongoose.Types.ObjectId) {
    return value;
  }

  if (isObjectIdString(value)) {
    return new mongoose.Types.ObjectId(String(value).trim());
  }

  return value;
};

const isObjectIdField = (field) => OBJECT_ID_FIELDS.has(field);

const normalizeStoredValue = (field, value) => {
  if (value === null || typeof value === "undefined") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeStoredValue(field, item));
  }

  if (isPlainObject(value)) {
    const out = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      out[key] = normalizeStoredValue(key, nestedValue);
    }
    return out;
  }

  if (isObjectIdField(field)) {
    const normalized = toObjectId(value);
    if (normalized instanceof mongoose.Types.ObjectId) {
      return normalized;
    }
  }

  return value;
};

const normalizeDocumentForWrite = (input) => {
  if (!isPlainObject(input)) {
    return input;
  }

  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "id") {
      const normalizedId = toObjectId(value);
      if (normalizedId instanceof mongoose.Types.ObjectId) {
        out._id = normalizedId;
      }
      continue;
    }

    out[key] = normalizeStoredValue(key, value);
  }

  return out;
};

const serializeValueForApi = (value) => {
  if (value instanceof mongoose.Types.ObjectId) {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => serializeValueForApi(item));
  }

  if (isPlainObject(value)) {
    const out = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      if (key === "_id") {
        out.id = serializeValueForApi(nestedValue);
        continue;
      }

      out[key] = serializeValueForApi(nestedValue);
    }

    if (!Object.prototype.hasOwnProperty.call(out, "id") && Object.prototype.hasOwnProperty.call(value, "id")) {
      out.id = serializeValueForApi(value.id);
    }

    return out;
  }

  return value;
};

const normalizeLookupValue = (field, value) => normalizeStoredValue(field, value);
const toDocumentFieldName = (field) => (field === "id" ? "_id" : field);

const buildRelationLookupFilter = (relation, doc) => {
  const lookupValue = normalizeLookupValue(relation.sourceField, doc[relation.sourceField]);
  const targetField = toDocumentFieldName(relation.targetField);

  if (Array.isArray(lookupValue)) {
    return { [targetField]: { $in: lookupValue } };
  }

  return { [targetField]: lookupValue };
};

// --- Unique compound key definitions for models that use compound findUnique ---
const COMPOUND_UNIQUE_KEYS = {
  testSession: { userId_testId: ["userId", "testId"] },
  testInstructionAgreement: { userId_testId: ["userId", "testId"] },
  answer: { submissionId_questionId: ["submissionId", "questionId"] },
  programme: { collegeId_code: ["collegeId", "code"] },
  curriculumVersion: { programmeId_code: ["programmeId", "code"] },
  academicYear: { collegeId_name: ["collegeId", "name"] },
  academicTerm: {
    collegeId_academicYearId_termNumber_programmeId: ["collegeId", "academicYearId", "termNumber", "programmeId"],
  },
  section: { batchId_name: ["batchId", "name"] },
};

function materializeDefaults(modelName) {
  const source = DEFAULTS[modelName] || {};
  const out = {};
  for (const [k, v] of Object.entries(source)) {
    out[k] = typeof v === "function" ? v() : v;
  }
  return out;
}

// Log driver connection transitions once per transition (the driver
// reconnects automatically; requests made while it is down fail fast with a
// 503 after serverSelectionTimeoutMS).
let connectionLoggingAttached = false;
let intentionalDisconnect = false;
function attachConnectionLogging() {
  if (connectionLoggingAttached) return;
  connectionLoggingAttached = true;
  const { logger } = require("../utils/logger");
  const conn = mongoose.connection;
  conn.on("disconnected", () => {
    // Deliberate disconnects (graceful shutdown, scripts) are not incidents.
    if (require("../utils/lifecycle").isShuttingDown() || intentionalDisconnect) return;
    logger.error("mongodb.disconnected", { impact: "API requests return 503 until reconnected" });
  });
  conn.on("reconnected", () => {
    // A deliberate disconnect (graceful shutdown/scripts) is a one-shot state;
    // after a genuine reconnect, subsequent disconnects are incidents again.
    intentionalDisconnect = false;
    logger.info("mongodb.reconnected");
  });
  conn.on("error", (error) => logger.error("mongodb.connection_error", { reason: error?.message, code: error?.code }));
}

async function ensureConnected() {
  const activeDb = mongoose.connection?.db || null;

  // Reuse an existing healthy connection.
  if (mongoose.connection.readyState === 1 && activeDb) {
    db = activeDb;
    return db;
  }

  // Avoid spawning parallel connect attempts under load.
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    try {
      if (mongoose.connection.readyState === 2) {
        await new Promise((resolve, reject) => {
          mongoose.connection.once("connected", resolve);
          mongoose.connection.once("error", reject);
        });
      } else {
        attachConnectionLogging();
        await mongoose.connect(uri, {
          dbName: env.mongoDbName || undefined,
          maxPoolSize: env.database.maxPoolSize,
          waitQueueTimeoutMS: 5000,
          maxIdleTimeMS: 60000,
          minPoolSize: Math.min(env.database.minPoolSize, env.database.maxPoolSize),
          serverSelectionTimeoutMS: env.database.serverSelectionTimeoutMs,
          retryWrites: true,
        });
      }

      const resolvedDb = mongoose.connection?.db || null;
      if (!resolvedDb) {
        throw new Error("MongoDB connected but database handle is unavailable");
      }

      db = resolvedDb;
      return db;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

// Position of the trailing `options` argument for each native driver method we
// use. The driver accepts `{ session }` there, which is what makes an operation
// actually participate in a transaction. Methods not listed are passed through
// untouched rather than guessed at.
const DRIVER_OPTIONS_ARG_INDEX = {
  find: 1,
  findOne: 1,
  aggregate: 1,
  distinct: 1,
  insertOne: 1,
  insertMany: 1,
  bulkWrite: 1,
  deleteOne: 1,
  deleteMany: 1,
  countDocuments: 1,
  updateOne: 2,
  updateMany: 2,
  replaceOne: 2,
  findOneAndUpdate: 2,
  findOneAndReplace: 2,
  findOneAndDelete: 2,
};

/**
 * Return a view of a collection whose read/write methods transparently join the
 * supplied session. Without this the model shim talks to the global connection,
 * so `session.withTransaction()` would commit an empty transaction while the
 * caller's writes applied individually and non-atomically.
 *
 * When `session` is falsy the original collection is returned unchanged, so the
 * non-transactional path behaves exactly as before.
 */
function withSessionCollection(collection, session) {
  if (!session || !collection) return collection;

  return new Proxy(collection, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;

      const optionsIndex = DRIVER_OPTIONS_ARG_INDEX[property];
      // Unknown methods (index helpers, cursor accessors) pass straight through.
      if (optionsIndex === undefined) return value.bind(target);

      return (...args) => {
        const next = args.slice();
        const existing = next[optionsIndex];
        // Merge into an existing options object rather than clobbering it, so
        // things like `projection` or `{ ordered: false }` survive.
        if (existing && typeof existing === "object" && !Array.isArray(existing)) {
          next[optionsIndex] = { ...existing, session };
        } else {
          while (next.length < optionsIndex) next.push(undefined);
          next[optionsIndex] = { session };
        }
        return value.apply(target, next);
      };
    },
  });
}

function getCollection(modelName, session = null) {
  const collectionName = MODEL_TO_COLLECTION[modelName] || modelName;
  const activeDb = db || mongoose.connection?.db;
  if (!activeDb) {
    throw new Error(`MongoDB is not connected. Unable to access collection ${collectionName}`);
  }
  return withSessionCollection(activeDb.collection(collectionName), session);
}

// ---------------------------------------------------------------------------
// Convert ORM-style where clauses to a native MongoDB filter.
//
// This handles:
//   - scalar equality:   { field: value }
//   - operators:         { field: { in: [...], contains: "...", gt/gte/lt/lte, not, equals, mode } }
//   - logical:           { OR: [...], AND: [...], NOT: [...] }
//   - nested compound keys that controllers pass as { userId_testId: { userId, testId } }
//   - relation filters:  { batchAssignments: { some: { batchId: "..." } } }
// ---------------------------------------------------------------------------

function normalizeCompoundWhere(modelName, where) {
  if (!where || typeof where !== "object" || Array.isArray(where)) {
    return where;
  }

  const compounds = COMPOUND_UNIQUE_KEYS[modelName] || {};
  const out = {};

  for (const [key, value] of Object.entries(where)) {
    if (compounds[key] && value && typeof value === "object" && !Array.isArray(value)) {
      // Expand compound key: { userId_testId: { userId, testId } } → { userId, testId }
      Object.assign(out, value);
      continue;
    }

    // Also handle the legacy inline-relation flattening where key contains "_" and
    // value is a plain object that is NOT an operator.
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      key.includes("_") &&
      !isOperatorObject(value) &&
      !["OR", "AND", "NOT"].includes(key)
    ) {
      Object.assign(out, value);
      continue;
    }

    out[key] = value;
  }

  return out;
}

function isOperatorObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.some((k) => ["in", "contains", "mode", "gt", "gte", "lt", "lte", "not", "equals"].includes(k));
}

// Defense-in-depth against NoSQL operator injection. The ORM `where` contract
// never uses raw Mongo operators ($in/$ne/$gt/$regex/$where/...) — those are
// constructed internally by toMongoFilter from ORM words (in/not/gt/...) and
// OR/AND/NOT. So any $-prefixed key in an incoming `where` can only come from
// untrusted input that reached a query un-coerced (e.g. a JSON body or a
// `?field[$ne]=` query param). Strip them here so a value like { "$ne": null }
// degrades to an (empty) equality match instead of a live operator, closing the
// class even on a route that forgot to validate. Legitimate values (scalars,
// Dates, ObjectIds, arrays, nested plain objects) pass through unchanged.
function stripDollarKeys(value) {
  if (Array.isArray(value)) {
    return value.map(stripDollarKeys);
  }
  if (
    value &&
    typeof value === "object" &&
    !(value instanceof Date) &&
    !(value instanceof mongoose.Types.ObjectId)
  ) {
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      if (typeof key === "string" && key.startsWith("$")) {
        continue;
      }
      out[key] = stripDollarKeys(nested);
    }
    return out;
  }
  return value;
}

function toMongoFilter(modelName, where) {
  if (!where || typeof where !== "object") {
    return {};
  }

  const normalized = normalizeCompoundWhere(modelName, stripDollarKeys(where));
  const filter = {};

  for (const [key, value] of Object.entries(normalized)) {
    const dbField = toDocumentFieldName(key);

    if (key === "OR") {
      const conditions = Array.isArray(value) ? value : [];
      if (conditions.length > 0) {
        filter.$or = conditions.map((c) => toMongoFilter(modelName, c));
      }
      continue;
    }

    if (key === "AND") {
      const conditions = Array.isArray(value) ? value : [];
      if (conditions.length > 0) {
        filter.$and = conditions.map((c) => toMongoFilter(modelName, c));
      }
      continue;
    }

    if (key === "NOT") {
      const conditions = Array.isArray(value) ? value : [value];
      for (const condition of conditions) {
        const sub = toMongoFilter(modelName, condition);
        for (const [sk, sv] of Object.entries(sub)) {
          filter[sk] = { $not: sv && typeof sv === "object" ? sv : { $eq: sv } };
        }
      }
      continue;
    }

    // Check if this key refers to a relation (for some/none/every filters)
    const relation = RELATIONS[modelName] && RELATIONS[modelName][key];
    if (relation && value && typeof value === "object" && !Array.isArray(value)) {
      // Relation filters like { batchAssignments: { some: { batchId: "..." } } }
      // These need to be resolved at query time via separate queries
      // We mark them for post-processing by the caller
      filter[`__rel__${key}`] = value;
      continue;
    }

    if (value === null || value === undefined) {
      filter[dbField] = null;
      continue;
    }

    if (typeof value !== "object" || value instanceof Date) {
      filter[dbField] = normalizeStoredValue(key, value);
      continue;
    }

    if (Array.isArray(value)) {
      filter[dbField] = normalizeStoredValue(key, value);
      continue;
    }

    // Operator object
    if (isOperatorObject(value)) {
      const mongoCondition = {};

      if (Object.prototype.hasOwnProperty.call(value, "equals")) {
        filter[dbField] = normalizeStoredValue(key, value.equals);
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(value, "in")) {
        mongoCondition.$in = normalizeStoredValue(key, value.in);
      }

      if (Object.prototype.hasOwnProperty.call(value, "not")) {
        if (value.not && typeof value.not === "object" && value.not.in) {
          mongoCondition.$nin = normalizeStoredValue(key, value.not.in);
        } else {
          mongoCondition.$ne = normalizeStoredValue(key, value.not);
        }
      }

      if (Object.prototype.hasOwnProperty.call(value, "contains")) {
        const escapedNeedle = String(value.contains).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const flags = value.mode === "insensitive" ? "i" : "";
        mongoCondition.$regex = escapedNeedle;
        if (flags) {
          mongoCondition.$options = flags;
        }
      }

      if (Object.prototype.hasOwnProperty.call(value, "gt")) {
        mongoCondition.$gt = normalizeStoredValue(key, value.gt);
      }
      if (Object.prototype.hasOwnProperty.call(value, "gte")) {
        mongoCondition.$gte = normalizeStoredValue(key, value.gte);
      }
      if (Object.prototype.hasOwnProperty.call(value, "lt")) {
        mongoCondition.$lt = normalizeStoredValue(key, value.lt);
      }
      if (Object.prototype.hasOwnProperty.call(value, "lte")) {
        mongoCondition.$lte = normalizeStoredValue(key, value.lte);
      }

      filter[dbField] = Object.keys(mongoCondition).length > 0 ? mongoCondition : normalizeStoredValue(key, value);
      continue;
    }

    // Plain object value (likely a simple equality or nested object)
    filter[dbField] = normalizeStoredValue(key, value);
  }

  return filter;
}

/**
 * Extract relation filter keys from the mongo filter (prefixed with __rel__)
 * and return them separately so the caller can resolve them.
 */
function extractRelationFilters(filter) {
  const relations = {};
  const cleanFilter = {};

  for (const [key, value] of Object.entries(filter)) {
    if (key.startsWith("__rel__")) {
      relations[key.slice(7)] = value;
    } else {
      cleanFilter[key] = value;
    }
  }

  return { cleanFilter, relations };
}

const hasFilterKeys = (filter) => filter && typeof filter === "object" && Object.keys(filter).length > 0;

const andFilters = (filters) => {
  const present = filters.filter(hasFilterKeys);
  if (present.length === 0) {
    return {};
  }
  if (present.length === 1) {
    return present[0];
  }
  return { $and: present };
};

async function relationSpecToParentFilter(modelName, relationName, filterSpec, session = null) {
  const relation = RELATIONS[modelName] && RELATIONS[modelName][relationName];
  if (!relation || !filterSpec || typeof filterSpec !== "object" || Array.isArray(filterSpec)) {
    return {};
  }

  const relCollection = getCollection(relation.model, session);
  const sourceField = toDocumentFieldName(relation.sourceField);
  const targetField = toDocumentFieldName(relation.targetField);
  const conditions = [];

  const matchingParentValues = async (where) => {
    const subFilter = await resolveRelationFilters(relation.model, toMongoFilter(relation.model, where || {}), session);
    return relCollection.distinct(targetField, subFilter);
  };

  if (Object.prototype.hasOwnProperty.call(filterSpec, "some")) {
    const parentValues = await matchingParentValues(filterSpec.some);
    conditions.push({ [sourceField]: { $in: normalizeLookupValue(relation.sourceField, parentValues) } });
  }

  if (Object.prototype.hasOwnProperty.call(filterSpec, "none")) {
    const parentValues = await matchingParentValues(filterSpec.none);
    if (parentValues.length > 0) {
      conditions.push({ [sourceField]: { $nin: normalizeLookupValue(relation.sourceField, parentValues) } });
    }
  }

  if (Object.prototype.hasOwnProperty.call(filterSpec, "every")) {
    const matchingFilter = await resolveRelationFilters(relation.model, toMongoFilter(relation.model, filterSpec.every || {}), session);
    const violatingFilter = hasFilterKeys(matchingFilter) ? { $nor: [matchingFilter] } : { $expr: { $eq: [1, 0] } };
    const violatingParentValues = await relCollection.distinct(targetField, violatingFilter);
    if (violatingParentValues.length > 0) {
      conditions.push({ [sourceField]: { $nin: normalizeLookupValue(relation.sourceField, violatingParentValues) } });
    }
  }

  if (
    relation.type === "one" &&
    !Object.prototype.hasOwnProperty.call(filterSpec, "some") &&
    !Object.prototype.hasOwnProperty.call(filterSpec, "none") &&
    !Object.prototype.hasOwnProperty.call(filterSpec, "every")
  ) {
    const parentValues = await matchingParentValues(filterSpec);
    conditions.push({ [sourceField]: { $in: normalizeLookupValue(relation.sourceField, parentValues) } });
  }

  return andFilters(conditions);
}

async function resolveRelationFilters(modelName, filter, session = null) {
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) {
    return filter || {};
  }

  const cleanFilter = {};
  const relationFilters = [];

  for (const [key, value] of Object.entries(filter)) {
    if (key.startsWith("__rel__")) {
      relationFilters.push(await relationSpecToParentFilter(modelName, key.slice(7), value, session));
      continue;
    }

    if (["$and", "$or", "$nor"].includes(key) && Array.isArray(value)) {
      cleanFilter[key] = await Promise.all(value.map((item) => resolveRelationFilters(modelName, item, session)));
      continue;
    }

    if (key === "$not" && value && typeof value === "object") {
      cleanFilter[key] = await resolveRelationFilters(modelName, value, session);
      continue;
    }

    cleanFilter[key] = value;
  }

  return andFilters([cleanFilter, ...relationFilters]);
}

function toMongoSort(orderBy) {
  if (!orderBy) {
    return undefined;
  }

  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  const sort = {};

  for (const clause of clauses) {
    for (const [field, direction] of Object.entries(clause)) {
      // Stored documents keep `_id`; the API exposes it as `id` (see cleanDoc /
      // write-path normalization). Sorting on the literal `id` field would be a
      // silent no-op — every row ties and pagination order becomes unstable.
      const dbField = field === "id" ? "_id" : field;
      sort[dbField] = direction === "desc" ? -1 : 1;
    }
  }

  return Object.keys(sort).length > 0 ? sort : undefined;
}

function cleanDoc(doc) {
  if (!doc) {
    return null;
  }
  const cloned = serializeValueForApi(doc);
  delete cloned._id;
  return cloned;
}

// ---------------------------------------------------------------------------
// Resolve `include` and `select` by performing targeted lookups instead of
// loading entire collections.
// ---------------------------------------------------------------------------

async function resolveInclude(modelName, doc, include, session = null) {
  if (!include || !doc) {
    return doc;
  }

  const output = { ...doc };

  for (const [field, spec] of Object.entries(include)) {
    if (field === "_count") {
      output._count = await resolveCount(modelName, doc, spec, session);
      continue;
    }

    // Prisma semantics: `include: { rel: false }` means do not include it.
    if (spec === false) {
      continue;
    }

    const relation = RELATIONS[modelName] && RELATIONS[modelName][field];
    if (!relation) {
      continue;
    }

    const relCollection = getCollection(relation.model, session);
    const relationFilter = buildRelationLookupFilter(relation, doc);

    if (relation.type === "one") {
      const related = await relCollection.findOne(relationFilter);
      const cleanRelated = cleanDoc(related);
      output[field] = spec && typeof spec === "object" && spec !== true
        ? await resolveSelectAndInclude(relation.model, cleanRelated, spec, session)
        : cleanRelated;
    } else {
      // "many" relation
      let relFilter = relationFilter;
      let relSort = undefined;
      let relSkip = 0;
      let relLimit = 0;

      if (spec && typeof spec === "object" && spec !== true) {
        if (spec.where) {
          // Resolve relation filters (`some`/`none`/`every`) too — the previous
          // extractRelationFilters() call silently DROPPED them, so a nested
          // `include: { rel: { where: { relField: {...} } } }` constraint was
          // ignored and unfiltered children were returned.
          const additionalFilter = await resolveRelationFilters(
            relation.model,
            toMongoFilter(relation.model, spec.where),
            session
          );
          relFilter = { ...relFilter, ...additionalFilter };
        }
        relSort = toMongoSort(spec.orderBy);
        relSkip = typeof spec.skip === "number" ? spec.skip : 0;
        relLimit = typeof spec.take === "number" ? spec.take : 0;
      }

      let cursor = relCollection.find(relFilter);
      if (relSort) {
        cursor = cursor.sort(relSort);
      }
      if (relSkip > 0) {
        cursor = cursor.skip(relSkip);
      }
      if (relLimit > 0) {
        cursor = cursor.limit(relLimit);
      }

      const rawDocs = await cursor.toArray();
      const cleanDocs = rawDocs.map(cleanDoc);

      if (spec && typeof spec === "object" && spec !== true) {
        const mapped = [];
        for (const relDoc of cleanDocs) {
          mapped.push(await resolveSelectAndInclude(relation.model, relDoc, spec, session));
        }
        output[field] = mapped;
      } else {
        output[field] = cleanDocs;
      }
    }
  }

  return output;
}

async function resolveSelect(modelName, doc, select, session = null) {
  if (!select || !doc) {
    return doc;
  }

  const output = {};

  for (const [field, spec] of Object.entries(select)) {
    if (field === "_count") {
      output._count = await resolveCount(modelName, doc, spec, session);
      continue;
    }

    const relation = RELATIONS[modelName] && RELATIONS[modelName][field];
    if (!relation) {
      if (spec) {
        output[field] = doc[field];
      }
      continue;
    }

    // Handle relation in select
    const relCollection = getCollection(relation.model, session);
    const relationFilter = buildRelationLookupFilter(relation, doc);

    if (relation.type === "one") {
      const related = await relCollection.findOne(relationFilter);
      const cleanRelated = cleanDoc(related);
      output[field] = spec === true ? cleanRelated : await resolveSelectAndInclude(relation.model, cleanRelated, spec || {}, session);
    } else {
      const rawDocs = await relCollection.find(relationFilter).toArray();
      const cleanDocs = rawDocs.map(cleanDoc);
      const mapped = [];
      for (const relDoc of cleanDocs) {
        mapped.push(spec === true ? relDoc : await resolveSelectAndInclude(relation.model, relDoc, spec || {}, session));
      }
      output[field] = mapped;
    }
  }

  return output;
}

async function resolveCount(modelName, doc, countSpec, session = null) {
  if (!countSpec || typeof countSpec !== "object") {
    return {};
  }

  const selected = countSpec.select || {};
  const out = {};

  for (const [relationName, spec] of Object.entries(selected)) {
    const relation = RELATIONS[modelName] && RELATIONS[modelName][relationName];
    if (!relation) {
      out[relationName] = 0;
      continue;
    }

    const relCollection = getCollection(relation.model, session);
    let countFilter = buildRelationLookupFilter(relation, doc);

    if (spec && typeof spec === "object" && spec.where) {
      // Resolve relation filters instead of discarding them (see resolveInclude).
      const additionalFilter = await resolveRelationFilters(
        relation.model,
        toMongoFilter(relation.model, spec.where),
        session
      );
      countFilter = { ...countFilter, ...additionalFilter };
    }

    out[relationName] = await relCollection.countDocuments(countFilter);
  }

  return out;
}

async function resolveSelectAndInclude(modelName, doc, args = {}, session = null) {
  if (!doc) {
    return null;
  }

  let output = doc;

  if (args.select) {
    output = await resolveSelect(modelName, doc, args.select, session);
  }

  if (args.include) {
    output = await resolveInclude(modelName, output, args.include, session);
  }

  return output;
}

// ---------------------------------------------------------------------------
// Resolve relation-based where filters (some/none/every).
//
// These require looking up related documents. We do targeted queries
// instead of loading entire collections.
// ---------------------------------------------------------------------------

async function filterByRelations(modelName, docs, relationFilters, session = null) {
  if (Object.keys(relationFilters).length === 0) {
    return docs;
  }

  const filtered = [];

  for (const doc of docs) {
    let matches = true;

    for (const [relationName, filterSpec] of Object.entries(relationFilters)) {
      const relation = RELATIONS[modelName] && RELATIONS[modelName][relationName];
      if (!relation) {
        continue;
      }

      const relCollection = getCollection(relation.model, session);
      const relationFilter = buildRelationLookupFilter(relation, doc);

      if (filterSpec && typeof filterSpec === "object") {
        if (Object.prototype.hasOwnProperty.call(filterSpec, "some")) {
          const subFilter = toMongoFilter(relation.model, filterSpec.some);
          const { cleanFilter } = extractRelationFilters(subFilter);
          const exists = await relCollection.findOne({
            ...relationFilter,
            ...cleanFilter,
          });
          if (!exists) {
            matches = false;
            break;
          }
        } else if (Object.prototype.hasOwnProperty.call(filterSpec, "none")) {
          const subFilter = toMongoFilter(relation.model, filterSpec.none);
          const { cleanFilter } = extractRelationFilters(subFilter);
          const exists = await relCollection.findOne({
            ...relationFilter,
            ...cleanFilter,
          });
          if (exists) {
            matches = false;
            break;
          }
        } else if (Object.prototype.hasOwnProperty.call(filterSpec, "every")) {
          const totalCount = await relCollection.countDocuments({
            ...relationFilter,
          });
          if (totalCount === 0) {
            continue;
          }
          const subFilter = toMongoFilter(relation.model, filterSpec.every);
          const { cleanFilter } = extractRelationFilters(subFilter);
          const matchingCount = await relCollection.countDocuments({
            ...relationFilter,
            ...cleanFilter,
          });
          if (matchingCount !== totalCount) {
            matches = false;
            break;
          }
        } else if (relation.type === "one") {
          // Direct filter on a one-relation: { college: { isActive: true } }
          const subFilter = toMongoFilter(relation.model, filterSpec);
          const { cleanFilter } = extractRelationFilters(subFilter);
          const exists = await relCollection.findOne({
            ...relationFilter,
            ...cleanFilter,
          });
          if (!exists) {
            matches = false;
            break;
          }
        }
      }
    }

    if (matches) {
      filtered.push(doc);
    }
  }

  return filtered;
}

const getRelationFilterMaxCandidates = () => Math.max(1, Number(env.database?.relationFilterMaxCandidates || 5000));

const getRelationFilterBatchSize = () =>
  Math.max(1, Math.min(Number(env.database?.relationFilterBatchSize || 500), getRelationFilterMaxCandidates()));

const createRelationFilterLimitError = (modelName, maxCandidates) => {
  const error = new Error("Relation-filtered query is too broad. Add more filters or raise DB_RELATION_FILTER_MAX_CANDIDATES.");
  error.statusCode = 422;
  error.code = "RELATION_FILTER_QUERY_TOO_BROAD";
  error.details = { model: modelName, maxCandidates };
  return error;
};

async function collectRelationFilteredDocuments({
  modelName,
  collection,
  cleanFilter,
  relations,
  sort,
  skip = 0,
  take = null,
  session = null,
}) {
  const maxCandidates = getRelationFilterMaxCandidates();
  const batchSize = getRelationFilterBatchSize();
  const normalizedSkip = Number.isFinite(Number(skip)) && Number(skip) > 0 ? Math.floor(Number(skip)) : 0;
  const normalizedTake = Number.isFinite(Number(take)) && Number(take) >= 0 ? Math.floor(Number(take)) : null;

  if (normalizedTake === 0) {
    return [];
  }

  let cursor = collection.find(cleanFilter).batchSize(batchSize).limit(maxCandidates + 1);
  if (sort) {
    cursor = cursor.sort(sort);
  }

  let seenCandidates = 0;
  let skippedMatches = 0;
  const filtered = [];

  for await (const rawDoc of cursor) {
    seenCandidates += 1;
    if (seenCandidates > maxCandidates) {
      throw createRelationFilterLimitError(modelName, maxCandidates);
    }

    const doc = cleanDoc(rawDoc);
    const matches = await filterByRelations(modelName, [doc], relations, session);
    if (matches.length === 0) {
      continue;
    }

    if (skippedMatches < normalizedSkip) {
      skippedMatches += 1;
      continue;
    }

    filtered.push(doc);
    if (normalizedTake !== null && filtered.length >= normalizedTake) {
      break;
    }
  }

  return filtered;
}

// ---------------------------------------------------------------------------
// modelClient — Drop-in replacement for the previous ORM, using native
// MongoDB queries with proper indexed filters and $lookup for relations.
// ---------------------------------------------------------------------------

// A `select` made only of scalar fields becomes a native projection, so Mongo
// sends just those fields. Selects with relations or _count return null: their
// resolvers need source fields (e.g. departmentId) that may not be selected.
function buildScalarProjection(modelName, select) {
  if (!select || typeof select !== "object") return null;
  const projection = { _id: 1 };
  for (const [field, spec] of Object.entries(select)) {
    if (!spec) continue;
    if (field === "_count" || (RELATIONS[modelName] && RELATIONS[modelName][field])) return null;
    if (spec) projection[toDocumentFieldName(field)] = 1;
  }
  return projection;
}

// A single-document `update`/`delete` with an empty filter would silently
// mutate/remove the FIRST document in the collection (Prisma throws P2017).
// Guard against that footgun.
function assertNonEmptyWhere(modelName, operation, where) {
  if (!where || typeof where !== "object" || Array.isArray(where) || Object.keys(where).length === 0) {
    const error = new Error(
      `An invalid value was provided for an argument on \`${modelName}.${operation}\`. ` +
        "The operation requires a non-empty where filter."
    );
    error.code = "P2017";
    error.statusCode = 400;
    error.details = { model: modelName, operation };
    throw error;
  }
}

function modelClient(modelName, options = {}) {
  // When a session is supplied every collection handle used below joins that
  // session, so the operation genuinely participates in the transaction.
  const session = options.session || null;
  return {
    // Compatibility helper: some controllers expect a Mongoose-like
    // `findOne(...).lean()` chain. Provide a minimal shim so existing
    // controller code works while we migrate to the service/dbClient API.
    findOne(query) {
      const self = this;
      return {
        lean: async () => {
          return await self.findFirst({ where: query });
        },
      };
    },
    async findMany(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const mongoFilter = toMongoFilter(modelName, args.where);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter, relations } = extractRelationFilters(resolvedFilter);
      const sort = toMongoSort(args.orderBy);

      // If no relation filters, use native MongoDB pagination
      if (Object.keys(relations).length === 0) {
        const projection = args.include ? null : buildScalarProjection(modelName, args.select);
        let cursor = collection.find(cleanFilter, projection ? { projection } : undefined);
        if (sort) {
          cursor = cursor.sort(sort);
        }
        if (typeof args.skip === "number" && args.skip > 0) {
          cursor = cursor.skip(args.skip);
        }
        if (typeof args.take === "number") {
          // Mongo treats limit(0) as "no limit" — a take of 0 must return
          // nothing (matching the relation path), and negative take is invalid.
          if (args.take <= 0) {
            return [];
          }
          cursor = cursor.limit(args.take);
        }

        const rawDocs = await cursor.toArray();
        const docs = rawDocs.map(cleanDoc);
        const out = [];
        for (const doc of docs) {
          out.push(await resolveSelectAndInclude(modelName, doc, args, session));
        }
        return out;
      }

      // Has relation filters — fetch candidates then filter
      const filtered = await collectRelationFilteredDocuments({
        modelName,
        collection,
        cleanFilter,
        relations,
        sort,
        skip: args.skip,
        take: args.take,
        session,
      });

      const out = [];
      for (const doc of filtered) {
        out.push(await resolveSelectAndInclude(modelName, doc, args, session));
      }
      return out;
    },

    async findFirst(args = {}) {
      const items = await this.findMany({ ...args, take: 1 });
      return items[0] || null;
    },

    async findUnique(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const normalizedWhere = normalizeCompoundWhere(modelName, args.where || {});
      const mongoFilter = toMongoFilter(modelName, normalizedWhere);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter } = extractRelationFilters(resolvedFilter);

      const rawDoc = await collection.findOne(cleanFilter);
      const doc = cleanDoc(rawDoc);
      if (!doc) {
        return null;
      }
      return resolveSelectAndInclude(modelName, doc, args, session);
    },

    async create(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const now = new Date();
      const data = normalizeDocumentForWrite(args.data || {});
      const doc = {
        ...materializeDefaults(modelName),
        ...data,
      };

      if (!Object.prototype.hasOwnProperty.call(doc, "_id")) {
        doc._id = new mongoose.Types.ObjectId();
      }

      delete doc.id;

      if (!Object.prototype.hasOwnProperty.call(doc, "createdAt")) {
        doc.createdAt = now;
      }
      doc.updatedAt = now;

      await collection.insertOne(doc);
      const clean = cleanDoc(doc);
      return resolveSelectAndInclude(modelName, clean, args, session);
    },

    async createMany(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const rows = Array.isArray(args.data) ? args.data : [];
      if (rows.length === 0) {
        return { count: 0 };
      }

      const now = new Date();
      const docs = rows.map((row) => {
        const normalizedRow = normalizeDocumentForWrite(row);
        const doc = {
          ...materializeDefaults(modelName),
          ...normalizedRow,
        };
        if (!Object.prototype.hasOwnProperty.call(doc, "_id")) {
          doc._id = new mongoose.Types.ObjectId();
        }
        delete doc.id;
        if (!Object.prototype.hasOwnProperty.call(doc, "createdAt")) {
          doc.createdAt = now;
        }
        doc.updatedAt = now;
        return doc;
      });

      try {
        await collection.insertMany(docs, { ordered: false });
      } catch (error) {
        // If skipDuplicates was intended, swallow duplicate-key errors
        if (args.skipDuplicates && error.code === 11000) {
          return { count: docs.length - (error.writeErrors?.length || 0) };
        }
        throw error;
      }
      return { count: docs.length };
    },

    async update(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const normalizedWhere = normalizeCompoundWhere(modelName, args.where || {});
      assertNonEmptyWhere(modelName, "update", normalizedWhere);
      const mongoFilter = toMongoFilter(modelName, normalizedWhere);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter } = extractRelationFilters(resolvedFilter);

      const updateData = {
        ...normalizeDocumentForWrite(args.data || {}),
        updatedAt: new Date(),
      };

      const result = await collection.findOneAndUpdate(
        cleanFilter,
        { $set: updateData },
        { returnDocument: "after" }
      );

      // MongoDB driver versions differ here:
      // some return the updated document directly, others wrap it in { value }.
      const updatedDoc = result && typeof result === "object" && "value" in result
        ? result.value
        : result;
      if (!updatedDoc) {
        return null;
      }

      const clean = cleanDoc(updatedDoc);
      return resolveSelectAndInclude(modelName, clean, args, session);
    },

    async updateMany(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const mongoFilter = toMongoFilter(modelName, args.where);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter, relations } = extractRelationFilters(resolvedFilter);

      if (Object.keys(relations).length > 0) {
        // Relations in updateMany where — need to resolve IDs first
        const filtered = await collectRelationFilteredDocuments({
          modelName,
          collection,
          cleanFilter,
          relations,
          session,
        });
        const ids = filtered.map((d) => d.id);
        if (ids.length === 0) {
          return { count: 0 };
        }
        const result = await collection.updateMany(
          { _id: { $in: normalizeLookupValue("id", ids) } },
          { $set: { ...normalizeDocumentForWrite(args.data || {}), updatedAt: new Date() } }
        );
        return { count: result.matchedCount ?? result.modifiedCount ?? 0 };
      }

      const result = await collection.updateMany(
        cleanFilter,
        { $set: { ...normalizeDocumentForWrite(args.data || {}), updatedAt: new Date() } }
      );
      return { count: result.matchedCount ?? result.modifiedCount ?? 0 };
    },

    async delete(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const normalizedWhere = normalizeCompoundWhere(modelName, args.where || {});
      assertNonEmptyWhere(modelName, "delete", normalizedWhere);
      const mongoFilter = toMongoFilter(modelName, normalizedWhere);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter } = extractRelationFilters(resolvedFilter);

      const existing = await collection.findOne(cleanFilter);
      if (!existing) {
        return null;
      }

      await collection.deleteOne({ _id: existing._id });
      return cleanDoc(existing);
    },

    async deleteMany(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const mongoFilter = toMongoFilter(modelName, args.where);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter, relations } = extractRelationFilters(resolvedFilter);

      if (Object.keys(relations).length > 0) {
        const filtered = await collectRelationFilteredDocuments({
          modelName,
          collection,
          cleanFilter,
          relations,
          session,
        });
        const ids = filtered.map((d) => d.id);
        if (ids.length === 0) {
          return { count: 0 };
        }
        const result = await collection.deleteMany({ _id: { $in: normalizeLookupValue("id", ids) } });
        return { count: result.deletedCount || 0 };
      }

      const result = await collection.deleteMany(cleanFilter);
      return { count: result.deletedCount || 0 };
    },

    async upsert(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const normalizedWhere = normalizeCompoundWhere(modelName, args.where || {});

      const mongoFilter = toMongoFilter(modelName, normalizedWhere);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter, relations } = extractRelationFilters(resolvedFilter);

      if (Object.keys(relations).length > 0) {
        const existing = await this.findFirst({ where: normalizedWhere });
        if (existing) {
          return this.update({ where: { id: existing.id }, data: args.update || {}, select: args.select, include: args.include });
        }
        return this.create({ data: args.create || {}, select: args.select, include: args.include });
      }

      const now = new Date();
      const createData = normalizeDocumentForWrite(args.create || {});
      const updateData = normalizeDocumentForWrite(args.update || {});

      const insertDoc = {
        ...materializeDefaults(modelName),
        ...createData,
      };

      if (!Object.prototype.hasOwnProperty.call(insertDoc, "_id")) {
        insertDoc._id = new mongoose.Types.ObjectId();
      }
      delete insertDoc.id;

      if (!Object.prototype.hasOwnProperty.call(insertDoc, "createdAt")) {
        insertDoc.createdAt = now;
      }

      const setData = {
        ...updateData,
        updatedAt: now,
      };

      const setOnInsertData = Object.fromEntries(
        Object.entries(insertDoc).filter(([key]) => !Object.prototype.hasOwnProperty.call(setData, key))
      );

      try {
        const result = await collection.findOneAndUpdate(
          cleanFilter,
          {
            $set: setData,
            $setOnInsert: setOnInsertData,
          },
          {
            upsert: true,
            returnDocument: "after",
          }
        );

        const updatedDoc = result && typeof result === "object" && "value" in result
          ? result.value
          : result;

        return resolveSelectAndInclude(modelName, cleanDoc(updatedDoc), args, session);
      } catch (error) {
        if (error?.code !== 11000) {
          throw error;
        }

        const existing = await collection.findOne(cleanFilter);
        if (!existing) {
          throw error;
        }

        const updated = await collection.findOneAndUpdate(
          { _id: existing._id },
          { $set: setData },
          { returnDocument: "after" }
        );
        const updatedDoc = updated && typeof updated === "object" && "value" in updated
          ? updated.value
          : updated;
        return resolveSelectAndInclude(modelName, cleanDoc(updatedDoc), args, session);
      }
    },

    async count(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const mongoFilter = toMongoFilter(modelName, args.where);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter, relations } = extractRelationFilters(resolvedFilter);

      if (Object.keys(relations).length > 0) {
        const filtered = await collectRelationFilteredDocuments({
          modelName,
          collection,
          cleanFilter,
          relations,
          session,
        });
        return filtered.length;
      }

      return collection.countDocuments(cleanFilter);
    },

    async groupBy(args = {}) {
      await ensureConnected();
      const collection = getCollection(modelName, session);
      const mongoFilter = toMongoFilter(modelName, args.where);
      const resolvedFilter = await resolveRelationFilters(modelName, mongoFilter, session);
      const { cleanFilter } = extractRelationFilters(resolvedFilter);
      const by = Array.isArray(args.by) ? args.by : [];

      // Build MongoDB aggregation pipeline for groupBy
      const groupId = {};
      for (const field of by) {
        const dbField = field === "id" ? "_id" : field;
        groupId[dbField] = `$${dbField}`;
      }

      const groupStage = { _id: groupId };

      if (args._count === true) {
        groupStage._all_count = { $sum: 1 };
      } else if (args._count && typeof args._count === "object") {
        for (const countField of Object.keys(args._count)) {
          groupStage[`_count_${countField}`] = { $sum: 1 };
        }
      }

      const pipeline = [
        { $match: cleanFilter },
        { $group: groupStage },
      ];

      const results = await collection.aggregate(pipeline).toArray();

      return results.map((row) => {
        const out = {};
        for (const field of by) {
          const dbField = field === "id" ? "_id" : field;
          if (dbField === "_id" && by.length === 1) {
            out[field] = serializeValueForApi(row._id);
            continue;
          }

          out[field] = serializeValueForApi(row._id?.[dbField]);
        }
        out._count = {};
        if (args._count === true) {
          out._count._all = row._all_count || 0;
        } else if (args._count && typeof args._count === "object") {
          for (const countField of Object.keys(args._count)) {
            out._count[countField] = row[`_count_${countField}`] || 0;
          }
        }
        return out;
      });
    },
  };
}

const MODEL_NAMES = Object.keys(MODEL_TO_COLLECTION);
const dbClient = {};

for (const modelName of MODEL_NAMES) {
  dbClient[modelName] = modelClient(modelName);
}

dbClient.$disconnect = async () => {
  if (!db) {
    return;
  }
  intentionalDisconnect = true;
  await mongoose.disconnect();
  db = null;
};

// Standalone mongod cannot start a transaction. Remember that after the first
// failure so dev environments stop paying for a doomed session + error on every
// $transaction call.
let transactionsSupported = true;

/**
 * Build a client whose model operations all run inside `session`. Each call
 * gets its own isolated client, so concurrent transactions cannot share session
 * state (which a single module-level "current session" variable would do).
 */
const SESSION_BOUND_MODEL_NAMES = new Set(MODEL_NAMES);

const createSessionBoundClient = (session) => {
  const boundModels = new Map();

  return new Proxy(dbClient, {
    get(target, property, receiver) {
      if (property === "$transaction" || property === "$disconnect") {
        return Reflect.get(target, property, receiver);
      }
      if (!SESSION_BOUND_MODEL_NAMES.has(property)) {
        return Reflect.get(target, property, receiver);
      }
      if (!boundModels.has(property)) {
        boundModels.set(property, modelClient(property, { session }));
      }
      return boundModels.get(property);
    },
  });
};

dbClient.$transaction = async (payload) => {
  if (typeof payload === "function") {
    // Transactions require a replica set. On a standalone mongod (dev/CI) run
    // the callback directly rather than opening a session that is guaranteed to
    // fail.
    if (!transactionsSupported) {
      if (env.nodeEnv === "production") throw new Error("Database transactions required");
      return payload(dbClient);
    }

    const session = await mongoose.connection.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        // Pass a client bound to THIS session. Handing the unbound dbClient
        // would run every read/write outside the transaction.
        result = await payload(createSessionBoundClient(session));
      });
      return result;
    } catch (error) {
      const unsupported =
        error.codeName === "IllegalOperation" ||
        error.message?.includes("does not support retryable writes") ||
        error.message?.includes("Transaction numbers") ||
        error.message?.includes("replica set") ||
        error.code === 20;

      // Transactions are unsupported on standalone mongod. That is fine for dev
      // and CI; in production it must fail loudly rather than silently degrade.
      if (unsupported) {
        if (env.nodeEnv === "production") throw error;
        transactionsSupported = false;
        return payload(dbClient);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }
  if (Array.isArray(payload)) {
    return Promise.all(payload);
  }
  return payload;
};

module.exports = dbClient;
