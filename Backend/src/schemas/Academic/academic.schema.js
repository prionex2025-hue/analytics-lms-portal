const { z } = require("zod");

const id = z.string().trim().min(1).max(64).refine(
  (value) => z.string().cuid().safeParse(value).success ||
    z.string().uuid().safeParse(value).success ||
    /^[a-fA-F0-9]{24}$/.test(value) ||
    /^[A-Za-z0-9_-]{2,64}$/.test(value),
  "Invalid identifier"
);
const optionalId = z.preprocess((v) => (v === "" ? null : v), id.nullable().optional());
const dateish = z.union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.date()]);
const optionalDate = z.preprocess((v) => (v === "" ? null : v), dateish.nullable().optional());
const upper = (v) => (typeof v === "string" ? v.trim().toUpperCase() : v);

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().trim().optional(),
  collegeId: id.optional(),
  departmentId: id.optional(),
  programmeId: id.optional(),
  batchId: id.optional(),
  status: z.string().trim().optional(),
});

const envelope = (body = z.object({}).default({}), params = z.object({}).default({}), query = pageQuery.default({})) =>
  z.object({ body, params, query });

// Degree types (platform catalog)
const createDegreeType = envelope(z.object({
  code: z.string().trim().min(2).max(32).transform(upper),
  name: z.string().trim().min(2).max(160),
  level: z.preprocess(upper, z.enum(["UG", "PG", "DIPLOMA", "DOCTORAL", "OTHER"]).default("UG")),
  defaultDurationMonths: z.coerce.number().int().min(1).max(144).default(48),
  defaultTermSystem: z.preprocess(upper, z.enum(["ANNUAL", "SEMESTER", "TRIMESTER", "QUARTER", "CUSTOM"]).default("SEMESTER")),
  defaultTotalTerms: z.coerce.number().int().min(1).max(24).default(8),
  isActive: z.boolean().default(true),
}));
const updateDegreeType = envelope(
  createDegreeType.shape.body.partial(),
  z.object({ degreeTypeId: id })
);

// Programmes
const createProgramme = envelope(z.object({
  collegeId: id.optional(),
  departmentId: id,
  degreeTypeId: id,
  code: z.string().trim().min(2).max(32).transform(upper),
  name: z.string().trim().min(2).max(200),
  specialization: z.string().trim().max(160).nullable().optional(),
  academicLevel: z.preprocess(upper, z.enum(["UG", "PG", "DIPLOMA", "DOCTORAL", "OTHER"]).optional()),
  durationMonths: z.coerce.number().int().min(1).max(144).optional(),
  termSystem: z.preprocess(upper, z.enum(["ANNUAL", "SEMESTER", "TRIMESTER", "QUARTER", "CUSTOM"]).optional()),
  totalTerms: z.coerce.number().int().min(1).max(24).optional(),
  intakeCapacity: z.coerce.number().int().min(0).nullable().optional(),
  lateralEntryAllowed: z.boolean().default(false),
  status: z.preprocess(upper, z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE")),
  admissionOpen: z.boolean().default(true),
}));
const updateProgramme = envelope(createProgramme.shape.body.partial(), z.object({ programmeId: id }));

// Curriculum versions
const createCurriculumVersion = envelope(z.object({
  collegeId: id.optional(),
  programmeId: id,
  code: z.string().trim().min(1).max(32).transform(upper),
  name: z.string().trim().min(2).max(200),
  regulationYear: z.coerce.number().int().min(1990).max(2100).nullable().optional(),
  totalTerms: z.coerce.number().int().min(1).max(24).optional(),
  durationMonths: z.coerce.number().int().min(1).max(144).optional(),
  effectiveFrom: optionalDate,
  effectiveTo: optionalDate,
  status: z.preprocess(upper, z.enum(["ACTIVE", "INACTIVE", "ARCHIVED", "DRAFT"]).default("ACTIVE")),
}));
const updateCurriculumVersion = envelope(
  createCurriculumVersion.shape.body.partial(),
  z.object({ curriculumVersionId: id })
);

// Academic years / terms
const createAcademicYear = envelope(z.object({
  collegeId: id.optional(),
  name: z.string().trim().min(4).max(32),
  startDate: optionalDate,
  endDate: optionalDate,
  isCurrent: z.boolean().default(false),
  status: z.preprocess(upper, z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE")),
}));
const updateAcademicYear = envelope(createAcademicYear.shape.body.partial(), z.object({ academicYearId: id }));

const createAcademicTerm = envelope(z.object({
  collegeId: id.optional(),
  academicYearId: id,
  programmeId: optionalId,
  name: z.string().trim().min(1).max(120),
  termNumber: z.coerce.number().int().min(1).max(24),
  startDate: optionalDate,
  endDate: optionalDate,
  examStartDate: optionalDate,
  examEndDate: optionalDate,
  status: z.preprocess(upper, z.enum(["PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"]).default("PLANNED")),
}));
const updateAcademicTerm = envelope(createAcademicTerm.shape.body.partial(), z.object({ academicTermId: id }));

// Sections
const createSection = envelope(z.object({
  collegeId: id.optional(),
  departmentId: id.optional(),
  programmeId: id,
  batchId: id,
  name: z.string().trim().min(1).max(32).transform(upper),
  capacity: z.coerce.number().int().min(1).max(2000).nullable().optional(),
  status: z.preprocess(upper, z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE")),
}));
const updateSection = envelope(createSection.shape.body.partial(), z.object({ sectionId: id }));

// Enrollments
const createEnrollment = envelope(z.object({
  collegeId: id.optional(),
  studentId: id,
  departmentId: id,
  programmeId: optionalId,
  curriculumVersionId: optionalId,
  batchId: optionalId,
  sectionId: optionalId,
  admissionType: z.preprocess(upper, z.enum(["REGULAR", "LATERAL_ENTRY", "TRANSFER", "READMISSION"]).default("REGULAR")),
  admissionDate: optionalDate,
  currentTermNumber: z.coerce.number().int().min(1).max(24).default(1),
  currentAcademicYearId: optionalId,
  expectedGraduationDate: optionalDate,
  actualGraduationDate: optionalDate,
  status: z.preprocess(upper, z.enum([
    "ACTIVE", "ON_BREAK", "DETAINED", "DISCONTINUED", "TRANSFERRED", "GRADUATED", "ALUMNI", "READMITTED",
  ]).default("ACTIVE")),
  reason: z.string().trim().max(500).optional(),
}));

const transitionEnrollment = envelope(z.object({
  toStatus: z.preprocess(upper, z.enum([
    "ACTIVE", "ON_BREAK", "DETAINED", "DISCONTINUED", "TRANSFERRED", "GRADUATED", "ALUMNI", "READMITTED",
  ]).optional()),
  toTermNumber: z.coerce.number().int().min(1).max(24).optional(),
  sectionId: optionalId,
  departmentId: id.optional(),
  batchId: optionalId,
  expectedGraduationDate: optionalDate,
  actualGraduationDate: optionalDate,
  reason: z.string().trim().min(2).max(500),
}), z.object({ enrollmentId: id }));

const promoteEnrollment = envelope(
  z.object({ reason: z.string().trim().min(2).max(500).optional() }).default({}),
  z.object({ enrollmentId: id })
);

// Subscriptions
const subscriptionBase = z.object({
  collegeId: id.optional(),
  departmentId: optionalId,
  planCode: z.string().trim().min(2).max(64),
  planName: z.string().trim().max(120).nullable().optional(),
  startAt: dateish,
  endAt: dateish,
  graceUntil: optionalDate,
  maxStudents: z.coerce.number().int().min(0).nullable().optional(),
  features: z.record(z.string(), z.boolean()).default({}),
  status: z.preprocess(upper, z.enum(["TRIAL", "ACTIVE", "GRACE", "EXPIRED", "SUSPENDED", "CANCELLED"]).default("ACTIVE")),
  notes: z.string().trim().max(1000).nullable().optional(),
  renewedFromId: optionalId,
});
const createSubscription = envelope(subscriptionBase.refine(
  (v) => new Date(v.endAt).getTime() > new Date(v.startAt).getTime(),
  { message: "endAt must be after startAt", path: ["endAt"] }
));
const updateSubscription = envelope(subscriptionBase.partial(), z.object({ subscriptionId: id }));

// Migration review
const resolveMigrationReview = envelope(z.object({
  status: z.enum(["RESOLVED", "IGNORED"]),
  resolutionNotes: z.string().trim().max(1000).nullable().optional(),
}), z.object({ reviewId: id }));

module.exports = {
  z,
  id,
  optionalId,
  pageQuery,
  envelope,
  createDegreeType,
  updateDegreeType,
  createProgramme,
  updateProgramme,
  createCurriculumVersion,
  updateCurriculumVersion,
  createAcademicYear,
  updateAcademicYear,
  createAcademicTerm,
  updateAcademicTerm,
  createSection,
  updateSection,
  createEnrollment,
  transitionEnrollment,
  promoteEnrollment,
  createSubscription,
  updateSubscription,
  resolveMigrationReview,
};
