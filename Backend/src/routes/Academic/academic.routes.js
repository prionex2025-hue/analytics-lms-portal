const express = require("express");
const validate = require("../../middleware/validate");
const {
  authenticateAdmin,
  authenticateCollegeAdmin,
  authenticateSuperAdmin,
} = require("../../middleware/auth");
const schema = require("../../schemas/Academic/academic.schema");
const controller = require("../../controllers/Academic/academic-hierarchy.controller");
const subscriptionController = require("../../controllers/Academic/subscription.controller");
const migrationController = require("../../controllers/Academic/migration.controller");
const { enforceAcademicAccess, ACTIONS } = require("../../services/tenant-access.service");

const param = (name) => validate(schema.envelope(schema.z.object({}), schema.z.object({ [name]: schema.id }), schema.z.object({}).default({})));

/**
 * Mounts the configurable academic hierarchy endpoints with role-appropriate
 * authentication, Zod validation and tenant/subscription access enforcement.
 *
 * Scope:
 *  - super-admin: platform degree types, subscriptions, migration reviews,
 *    and cross-college read/manage of all academic entities.
 *  - college-admin: college-scoped programmes, curriculum versions, academic
 *    years/terms, sections, enrollments and read-only subscription status.
 *  - admin: department-scoped reads of the same college hierarchy plus
 *    department-scoped enrollment management.
 */
const createAcademicRouter = ({ scope = "super-admin" } = {}) => {
  const router = express.Router();
  const isSuperAdmin = scope === "super-admin";
  const auth = isSuperAdmin
    ? authenticateSuperAdmin
    : scope === "college-admin" ? authenticateCollegeAdmin : authenticateAdmin;
  const guardRead = enforceAcademicAccess({ action: ACTIONS.READ, allowReadOnly: true });
  const guardWrite = enforceAcademicAccess({ action: ACTIONS.WRITE });
  const guardSubscriptionRead = enforceAcademicAccess({ action: ACTIONS.SUBSCRIPTION_MANAGE, allowReadOnly: true });

  router.use(auth);

  // Status endpoint (available to all authenticated roles on this router)
  router.get("/access-status", guardRead, subscriptionController.getAccessStatus);

  // Degree types (platform catalog; only super admins manage)
  router.get("/degree-types", guardRead, validate(schema.envelope(schema.z.object({}).optional(), schema.z.object({}).default({}), schema.pageQuery.extend({ level: schema.z.string().optional() }))), controller.listDegreeTypes);
  if (isSuperAdmin) {
    router.post("/degree-types", guardWrite, validate(schema.createDegreeType), controller.createDegreeType);
    router.patch("/degree-types/:degreeTypeId", guardWrite, validate(schema.updateDegreeType), controller.updateDegreeType);
  }

  // Programmes
  router.get("/programmes", guardRead, validate(schema.envelope(schema.z.object({}).optional(), schema.z.object({}).default({}), schema.pageQuery)), controller.listProgrammes);
  router.get("/programmes/:programmeId", guardRead, param("programmeId"), controller.getProgramme);
  router.post("/programmes", guardWrite, validate(schema.createProgramme), controller.createProgramme);
  router.patch("/programmes/:programmeId", guardWrite, validate(schema.updateProgramme), controller.updateProgramme);

  // Curriculum versions
  router.get("/curriculum-versions", guardRead, validate(schema.envelope()), controller.listCurriculumVersions);
  router.post("/curriculum-versions", guardWrite, validate(schema.createCurriculumVersion), controller.createCurriculumVersion);
  router.patch("/curriculum-versions/:curriculumVersionId", guardWrite, validate(schema.updateCurriculumVersion), controller.updateCurriculumVersion);

  // Academic years / terms
  router.get("/academic-years", guardRead, validate(schema.envelope()), controller.listAcademicYears);
  router.post("/academic-years", guardWrite, validate(schema.createAcademicYear), controller.createAcademicYear);
  router.patch("/academic-years/:academicYearId", guardWrite, validate(schema.updateAcademicYear), controller.updateAcademicYear);

  router.get("/academic-terms", guardRead, validate(schema.envelope()), controller.listAcademicTerms);
  router.post("/academic-terms", guardWrite, validate(schema.createAcademicTerm), controller.createAcademicTerm);
  router.patch("/academic-terms/:academicTermId", guardWrite, validate(schema.updateAcademicTerm), controller.updateAcademicTerm);

  // Sections
  router.get("/sections", guardRead, validate(schema.envelope()), controller.listSections);
  router.post("/sections", guardWrite, validate(schema.createSection), controller.createSection);
  router.patch("/sections/:sectionId", guardWrite, validate(schema.updateSection), controller.updateSection);

  // Enrollments + lifecycle history
  router.get("/enrollments", guardRead, validate(schema.envelope()), controller.listEnrollments);
  router.get("/enrollments/:enrollmentId", guardRead, param("enrollmentId"), controller.getEnrollment);
  router.post("/enrollments", guardWrite, validate(schema.createEnrollment), controller.createEnrollment);
  router.patch("/enrollments/:enrollmentId/transition", guardWrite, validate(schema.transitionEnrollment), controller.transitionEnrollment);
  router.post("/enrollments/:enrollmentId/promote-term", guardWrite, validate(schema.promoteEnrollment), controller.promoteEnrollmentTerm);
  router.post("/enrollments/:enrollmentId/graduate", guardWrite, validate(schema.promoteEnrollment), controller.graduateEnrollment);
  router.get("/enrollment-status-events", guardRead, validate(schema.envelope()), controller.listEnrollmentStatusEvents);

  // Subscriptions: super-admin manages; college/department admins read status only.
  router.get("/subscriptions", guardSubscriptionRead, validate(schema.envelope()), subscriptionController.listSubscriptions);
  router.get("/subscriptions/:subscriptionId", guardSubscriptionRead, param("subscriptionId"), subscriptionController.getSubscription);
  if (isSuperAdmin) {
    router.post("/subscriptions", guardWrite, validate(schema.createSubscription), subscriptionController.createSubscription);
    router.patch("/subscriptions/:subscriptionId", guardWrite, validate(schema.updateSubscription), subscriptionController.updateSubscription);
  }

  if (isSuperAdmin) {
    router.get("/migration/reviews", validate(schema.envelope()), migrationController.listMigrationReviews);
    router.patch("/migration/reviews/:reviewId", validate(schema.resolveMigrationReview), migrationController.resolveMigrationReview);
    router.get("/migration/preview", validate(schema.envelope()), migrationController.previewMigration);
    router.post("/migration/apply", validate(schema.envelope(schema.z.object({ confirmationText: schema.z.string(), collegeId: schema.optionalId }))), migrationController.applyMigration);
  }

  return router;
};

module.exports = { createAcademicRouter };
