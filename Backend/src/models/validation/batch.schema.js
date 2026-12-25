const mongoose = require("mongoose");
const { referenceValidator, optionalReferenceValidator } = require("./shared");

const BatchValidationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2 },
    collegeId: { type: String, required: true, validate: referenceValidator, index: true },
    departmentId: { type: String, required: true, validate: referenceValidator, index: true },
    capacity: { type: Number, min: 1, default: 100 },
    academicYear: { type: String, default: null, trim: true },
    section: { type: String, default: null, trim: true },
    programmeId: { type: String, default: null, validate: optionalReferenceValidator, index: true },
    curriculumVersionId: { type: String, default: null, validate: optionalReferenceValidator, index: true },
    admissionYear: { type: Number, default: null, min: 2000, max: 2100 },
    expectedGraduationYear: { type: Number, default: null, min: 2000, max: 2150 },
    startDate: { type: Date, default: null },
    expectedEndDate: { type: Date, default: null },
    maxStudents: { type: Number, min: 1, default: null },
    isActive: { type: Boolean, default: true },
    isArchived: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["ACTIVE", "COMPLETED", "ARCHIVED"],
      default: "ACTIVE",
    },
    archivedAt: { type: Date, default: null },
    archivedReason: { type: String, default: null },
    archivedByAdminId: { type: String, default: null, validate: referenceValidator },
    archivedBySuperAdminId: { type: String, default: null, validate: referenceValidator },
  },
  {
    _id: false,
    minimize: false,
    strict: false,
  }
);

// Compound unique index for batch name per college+department
BatchValidationSchema.index({ collegeId: 1, departmentId: 1, name: 1 }, { unique: false });

module.exports = mongoose.models.BatchValidation || mongoose.model("BatchValidation", BatchValidationSchema);
