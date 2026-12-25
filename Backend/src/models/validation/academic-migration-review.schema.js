const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const AcademicMigrationReviewValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, default: null, validate: optionalReferenceValidator, index: true },
    entityType: {
      type: String,
      required: true,
      enum: ["STUDENT", "BATCH", "DEPARTMENT", "TEST", "SUBMISSION"],
      uppercase: true,
    },
    entityId: { type: String, required: true, validate: referenceValidator },
    issueCode: { type: String, required: true, trim: true, maxlength: 80 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    payload: { type: mongoose.Schema.Types.Mixed, default: null },
    status: {
      type: String,
      enum: ["PENDING", "RESOLVED", "IGNORED"],
      default: "PENDING",
    },
    resolvedBy: { type: String, default: null, validate: optionalReferenceValidator },
    resolvedAt: { type: Date, default: null },
    resolutionNotes: { type: String, default: null, trim: true, maxlength: 1000 },
  },
  { _id: false, minimize: false, strict: false }
);

AcademicMigrationReviewValidationSchema.index({ collegeId: 1, status: 1, issueCode: 1 });
AcademicMigrationReviewValidationSchema.index({ collegeId: 1, entityType: 1, entityId: 1 });

module.exports =
  mongoose.models.AcademicMigrationReviewValidation ||
  mongoose.model("AcademicMigrationReviewValidation", AcademicMigrationReviewValidationSchema);
