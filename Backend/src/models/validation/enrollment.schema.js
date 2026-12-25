const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const EnrollmentValidationSchema = new mongoose.Schema(
  {
    studentId: { type: String, required: true, validate: referenceValidator },
    collegeId: { type: String, required: true, validate: referenceValidator },
    departmentId: { type: String, required: true, validate: referenceValidator },
    programmeId: { type: String, default: null, validate: optionalReferenceValidator },
    curriculumVersionId: { type: String, default: null, validate: optionalReferenceValidator },
    batchId: { type: String, default: null, validate: optionalReferenceValidator },
    sectionId: { type: String, default: null, validate: optionalReferenceValidator },
    admissionType: {
      type: String,
      enum: ["REGULAR", "LATERAL_ENTRY", "TRANSFER", "READMISSION"],
      default: "REGULAR",
    },
    admissionDate: { type: Date, default: null },
    currentTermNumber: { type: Number, min: 1, max: 24, default: 1 },
    currentAcademicYearId: { type: String, default: null, validate: optionalReferenceValidator },
    expectedGraduationDate: { type: Date, default: null },
    actualGraduationDate: { type: Date, default: null },
    status: {
      type: String,
      enum: ["ACTIVE", "ON_BREAK", "DETAINED", "DISCONTINUED", "TRANSFERRED", "GRADUATED", "ALUMNI", "READMITTED"],
      default: "ACTIVE",
    },
    isCurrent: { type: Boolean, default: true },
    migrationMeta: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false, minimize: false, strict: false }
);

EnrollmentValidationSchema.index({ collegeId: 1, studentId: 1, isCurrent: 1 });
EnrollmentValidationSchema.index({ collegeId: 1, batchId: 1, status: 1 });
EnrollmentValidationSchema.index({ collegeId: 1, programmeId: 1, status: 1 });

module.exports = mongoose.models.EnrollmentValidation || mongoose.model("EnrollmentValidation", EnrollmentValidationSchema);
