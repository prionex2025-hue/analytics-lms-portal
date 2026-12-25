const mongoose = require("mongoose");
const { referenceValidator } = require("./shared");

const CurriculumVersionValidationSchema = new mongoose.Schema(
  {
    collegeId: { type: String, required: true, validate: referenceValidator },
    programmeId: { type: String, required: true, validate: referenceValidator },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: { type: String, required: true, trim: true, uppercase: true, minlength: 1, maxlength: 48 },
    regulationYear: { type: Number, min: 1990, max: 2100, default: null },
    totalTerms: { type: Number, min: 1, max: 24, default: null },
    durationMonths: { type: Number, min: 1, max: 144, default: null },
    status: { type: String, enum: ["DRAFT", "ACTIVE", "ARCHIVED"], default: "ACTIVE" },
    effectiveFrom: { type: Date, default: null },
    effectiveTo: { type: Date, default: null },
  },
  { _id: false, minimize: false, strict: false }
);

CurriculumVersionValidationSchema.index({ programmeId: 1, code: 1 }, { unique: true });
CurriculumVersionValidationSchema.index({ collegeId: 1, programmeId: 1, status: 1 });

module.exports =
  mongoose.models.CurriculumVersionValidation || mongoose.model("CurriculumVersionValidation", CurriculumVersionValidationSchema);
