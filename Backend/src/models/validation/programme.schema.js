const mongoose = require("mongoose");
const { referenceValidator } = require("./shared");

const ProgrammeValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    departmentId: { type: String, required: true, validate: referenceValidator },
    degreeTypeId: { type: String, required: true, validate: referenceValidator },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
    code: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 48 },
    specialization: { type: String, default: null, trim: true, maxlength: 200 },
    academicLevel: {
      type: String,
      enum: ["UG", "PG", "DIPLOMA", "DOCTORAL", "OTHER"],
      default: "UG",
    },
    durationMonths: { type: Number, required: true, min: 1, max: 144 },
    termSystem: {
      type: String,
      enum: ["ANNUAL", "SEMESTER", "TRIMESTER", "QUARTER", "CUSTOM"],
      default: "SEMESTER",
    },
    totalTerms: { type: Number, required: true, min: 1, max: 24 },
    intakeCapacity: { type: Number, min: 0, default: null },
    lateralEntryAllowed: { type: Boolean, default: false },
    status: { type: String, enum: ["ACTIVE", "INACTIVE", "ARCHIVED"], default: "ACTIVE" },
    admissionOpen: { type: Boolean, default: true },
  },
  { _id: false, minimize: false, strict: false }
);

ProgrammeValidationSchema.index({ collegeId: 1, code: 1 }, { unique: true });
ProgrammeValidationSchema.index({ collegeId: 1, departmentId: 1, status: 1 });

module.exports =
  mongoose.models.ProgrammeValidation || mongoose.model("ProgrammeValidation", ProgrammeValidationSchema);
